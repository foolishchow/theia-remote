/**
 * acquire.ts — FETCH A FRONTEND THIS HOST DOES NOT SHIP.
 *
 * The host ships ONE ui (the bundled pair). A server may still be pair-able
 * with this shell — its `deps`/`servercore` agree — while its `code` is a
 * different artifact. Wide pairing (theia/brand.ts) decides that this is a
 * FETCH, not an incompatibility; this module is the fetch.
 *
 * WHERE (Q-3/Q-5, owner call 2026-12-21): the source is DERIVED, never written
 * down — `https://github.com/<owner>/<repo>/releases/download`, with
 * `<owner>/<repo>` taken from this app's own `package.json` `repository`. A fork
 * that changes that field ships a host that fetches from the fork; there is no
 * second URL literal anywhere. `THEIA_REMOTE_PAIR_SOURCE` overrides the base as
 * an ADVANCED/TEST surface (a `file://` path or directory works) — the release
 * face is not configurable, because the shipped host has exactly one
 * configuration face and `backends.json` is frozen.
 *
 * The asset layout is the release layout, so no GitHub API, no token, no rate
 * limit:  <base>/<code>/manifest.json  +  <base>/<code>/<ui.tar>
 *
 * WHAT IT DOES NOT DO:
 *  - it does not trust the source's name: the manifest it downloads must carry
 *    the SAME code it asked for (a source that renames artifacts is a source
 *    that hands you a different build under the name you grepped for);
 *  - it does not land anything half-way: download + verify + assemble happen in
 *    `<cache>/incoming/<code>/`, and only a fully assembled slot appears under
 *    `<cache>/frontends/<code>/`. A failure deletes the incoming dir, so there
 *    is no third state to explain later;
 *  - it does not ask. Consent is a USER act (the form's Test), recorded in
 *    `<userData>/cache/acquire-state.json`; a boot or a switch never prompts and
 *    never downloads 37.6 MB behind the operator's back (Q-2).
 */
import { createWriteStream } from 'fs';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { fileURLToPath, pathToFileURL } from 'url';
import { net } from 'electron';
import { assembleDist, AssemblyRejected, sha256File } from './assembly';
import type { FrontendEntry } from './brand';
import { log } from '../shared/log';

/** The derived source. `origin` says WHY the base is what it is — a host whose
 *  `repository` field went missing must be able to say so instead of silently
 *  refusing to fetch. */
export interface SourceInfo {
    base: string | null;
    origin: 'env' | 'repository' | null;
    why: string;
}

/** `https://github.com/<owner>/<repo>` (any GitHub URL form, `.git` optional) →
 *  `<owner>/<repo>`; anything else → null (a self-hosted forge keeps working
 *  through THEIA_REMOTE_PAIR_SOURCE, and the derivation stays honest instead of
 *  guessing a release path). */
export function repoSlug(url: string | undefined): string | null {
    if (!url) {
        return null;
    }
    const m = /^(?:https?:\/\/|git@|ssh:\/\/git@)?(?:www\.)?github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
    return m ? `${m[1]}/${m[2]}` : null;
}

/** A base that can be joined with a code. A bare path becomes a `file://` URL so
 *  there is ONE join rule for the three schemes that matter (file/http/https). */
export function normalizeBase(raw: string): string {
    const v = raw.trim().replace(/\/+$/, '');
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
        return v;
    }
    return pathToFileURL(path.resolve(v)).href.replace(/\/+$/, '');
}

export function resolveSource(appRoot: string, env: NodeJS.ProcessEnv = process.env): SourceInfo {
    const override = (env.THEIA_REMOTE_PAIR_SOURCE ?? '').trim();
    if (override) {
        return { base: normalizeBase(override), origin: 'env', why: '' };
    }
    let repo: string | undefined;
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8')) as { repository?: string | { url?: string } };
        repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    } catch {
        return { base: null, origin: null, why: 'this app\'s package.json is unreadable — no source can be derived (set THEIA_REMOTE_PAIR_SOURCE)' };
    }
    const slug = repoSlug(repo);
    if (!slug) {
        return { base: null, origin: null, why: `package.json has no GitHub \`repository\` (${repo ? `"${repo}"` : 'field missing'}) — no source can be derived (set THEIA_REMOTE_PAIR_SOURCE)` };
    }
    return { base: `https://github.com/${slug}/releases/download`, origin: 'repository', why: '' };
}

/** `<base>/<code>/<name>`. */
export function assetUrl(base: string, code: string, name: string): string {
    if (base.startsWith('file://')) {
        return pathToFileURL(path.join(fileURLToPath(base), code, name)).href;
    }
    return `${base}/${code}/${name}`;
}

/** R-6.3: the fetch can be turned off (an air-gapped fleet, a demo, a probe). */
export const acquireEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => (env.THEIA_REMOTE_ACQUIRE ?? '').toLowerCase() !== 'off';

export interface AcquireState {
    version: 1;
    /** base → what the user said about fetching FROM that source */
    sources: Record<string, { acceptedAt: string; declined: boolean }>;
}

export function readState(file: string): AcquireState {
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as AcquireState;
        if (raw && typeof raw === 'object' && raw.sources && typeof raw.sources === 'object') {
            return { version: 1, sources: raw.sources };
        }
    } catch { /* absent or unreadable = nothing was ever accepted */ }
    return { version: 1, sources: {} };
}

/** Consent is PER SOURCE: accepting fetches from the public release face says
 *  nothing about an internal mirror somebody points the env var at. */
export function consentOf(file: string, base: string): 'accepted' | 'declined' | 'unasked' {
    const entry = readState(file).sources[base];
    if (!entry) {
        return 'unasked';
    }
    return entry.declined ? 'declined' : 'accepted';
}

/** Atomic (tmp + rename): a half-written consent file would read as "never
 *  asked" on the next boot, which is the one answer the user already gave. */
export function recordConsent(file: string, base: string, accepted: boolean): void {
    const state = readState(file);
    state.sources[base] = { acceptedAt: new Date().toISOString(), declined: !accepted };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
    fs.renameSync(tmp, file);
}

export interface AcquireContext {
    cacheRoot: string;
    appRoot: string;
    stateFile: string;
    env?: NodeJS.ProcessEnv;
}

export type AcquireOutcome =
    | { ok: true; entry: FrontendEntry; dir: string; bytes: number; base: string }
    | { ok: false; kind: 'off' | 'no-source' | 'no-consent' | 'unreachable' | 'manifest' | 'integrity'; detail: string };

/** One GET into a file. `file://` is a copy (offline / internal / probe);
 *  http(s) goes through Chromium's stack, so the system proxy and the system
 *  trust store apply without this module knowing about either. */
async function fetchTo(url: string, dest: string): Promise<void> {
    if (url.startsWith('file://')) {
        await fs.promises.copyFile(fileURLToPath(url), dest);
        return;
    }
    const res = await net.fetch(url);
    if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} for ${url}`);
    }
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(dest));
}

/** Fetch, verify, assemble. Returns the slot the inventory should register. */
export async function acquireFrontend(code: string, ctx: AcquireContext): Promise<AcquireOutcome> {
    const env = ctx.env ?? process.env;
    if (!acquireEnabled(env)) {
        return { ok: false, kind: 'off', detail: 'fetching is switched off (THEIA_REMOTE_ACQUIRE=off)' };
    }
    const source = resolveSource(ctx.appRoot, env);
    if (!source.base) {
        return { ok: false, kind: 'no-source', detail: source.why };
    }
    const base = source.base;
    const consent = consentOf(ctx.stateFile, base);
    if (consent === 'declined') {
        return { ok: false, kind: 'no-consent', detail: `fetching from ${base} was declined — the host will not ask again for this source` };
    }
    if (consent === 'unasked') {
        return { ok: false, kind: 'no-consent', detail: `fetching ${code} from ${base} needs a one-time approval (the Servers window's Test asks; nothing is downloaded before that)` };
    }
    const incoming = path.join(ctx.cacheRoot, 'incoming', code);
    const cleanup = (): void => {
        try { fs.rmSync(incoming, { recursive: true, force: true }); } catch { /* nothing to clean */ }
    };
    fs.rmSync(incoming, { recursive: true, force: true });
    fs.mkdirSync(incoming, { recursive: true });
    try {
        log(`[acquire] fetch ${code} from ${base} (${source.origin})`);
        const manifestPath = path.join(incoming, 'manifest.json');
        await fetchTo(assetUrl(base, code, 'manifest.json'), manifestPath);
        let manifest: { identity?: Record<string, unknown>; frontend?: { tar?: unknown; sha256?: unknown } };
        try {
            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        } catch (e) {
            cleanup();
            return { ok: false, kind: 'manifest', detail: `manifest.json is not JSON (${e instanceof Error ? e.message : String(e)})` };
        }
        const stamp = manifest.identity;
        if (!stamp || typeof stamp.code !== 'string' || stamp.code !== code) {
            // The source must hand back the artifact it NAMED. A rename here is
            // how "I fetched b1-abc" silently becomes a different build.
            cleanup();
            return { ok: false, kind: 'manifest', detail: `the source's manifest.json carries code ${String(stamp?.code)} but ${code} was requested` };
        }
        const tarName = typeof manifest.frontend?.tar === 'string' ? manifest.frontend.tar : '';
        const wantSha = typeof manifest.frontend?.sha256 === 'string' ? manifest.frontend.sha256 : '';
        if (!tarName || !wantSha) {
            cleanup();
            return { ok: false, kind: 'manifest', detail: 'manifest.json carries no frontend.tar / frontend.sha256' };
        }
        const tarPath = path.join(incoming, tarName);
        await fetchTo(assetUrl(base, code, tarName), tarPath);
        const bytes = fs.statSync(tarPath).size;
        const got = await sha256File(tarPath);
        const bare = wantSha.replace(/^sha256:/, '');
        if (got.replace(/^sha256:/, '') !== bare) {
            cleanup();
            return { ok: false, kind: 'integrity', detail: `frontend sha256 mismatch (manifest ${bare.slice(0, 16)}…, file ${got.slice(7, 23)}…)` };
        }
        // assembleDist re-verifies the same bytes — ONE verifier for a fetched
        // slot and a bundled one, which is what makes the source a parameter
        // instead of a second implementation.
        const assembly = await assembleDist(incoming, ctx.cacheRoot);
        if (assembly.identity.code !== code) {
            cleanup();
            return { ok: false, kind: 'manifest', detail: `assembled code ${assembly.identity.code} ≠ requested ${code}` };
        }
        // Keep the archive in the slot (R-4.1): re-acquiring costs 37.6 MB of
        // network, re-unpacking costs 213 MB of disk. Best effort — a slot that
        // serves without its archive is still a working slot.
        try { fs.renameSync(tarPath, path.join(assembly.slotDir, tarName)); } catch { /* keep serving */ }
        cleanup();
        log(`[acquire] ok ${code} (sha256 ok, ${bytes} B) — slot ${assembly.slotDir}`);
        return { ok: true, entry: assembly.identity, dir: assembly.frontendDir, bytes, base };
    } catch (e) {
        cleanup();
        if (e instanceof AssemblyRejected) {
            return { ok: false, kind: e.reason === 'integrity' ? 'integrity' : 'manifest', detail: e.message };
        }
        return { ok: false, kind: 'unreachable', detail: `${base}: ${e instanceof Error ? e.message : String(e)}` };
    }
}
