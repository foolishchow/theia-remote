/**
 * assembly.ts — THE THEIA FRONTEND ARTIFACT for the electron host: load the
 * shell's consumption face of the delivery set (verify → unpack) into a
 * servable ui dir.
 *
 * (Named `frontend.ts` / "theia-frontend.ts" in its header until the layout
 * pass: it now holds ASSEMBLY ONLY. The static channel that serves the
 * unpacked dir moved to `theia/static.ts`, which is the one copy — the
 * node-http twin that used to live here died with the TCP listener in P-020.)
 *
 * The shell's consumption face of the delivery set is SLIM (§9 裁定 1: a shell
 * never runs a runtime, so it never consumes the runtime half): dist =
 * manifest.json + ui.tgz, and that is all this host reads. The runtime tar /
 * the server install tar stay in the ARTIFACT SOURCE (packages/theia/dist) —
 * they belong to the DEPLOYER's face (examples/backend, the probes' operator
 * role), not to a shell.
 *
 * THE BACKEND HALF IS NOT VERIFIED HERE — a shell cannot vouch for bytes it
 * never executes. The runtime pairing mechanism is the brand check (server
 * `GET /brand` vs the pair's stamp, see theia/brand.ts).
 *
 * SOURCE vs TARGET (owner call 2026-12-18): the dist is the SOURCE and it is
 * READ-ONLY — in a packaged app it lives inside `Contents/Resources`, and an
 * asar/app bundle is not writable at all. So the unpack TARGET is the app's own
 * cache: `<userData>/cache/frontend-<code>/`. Two reasons, one of them
 * structural: ① a shipped app must not write into its own install directory;
 * ② the code-keyed target is the seam that lets the SOURCE later become a
 * priority chain (bundled > user directory) without touching verification —
 * sha256 + schemaVersion are the same check for any source. Stale
 * `ui-*` siblings are pruned on a successful assembly (a rebuild mints a
 * new key, so the old unpack would otherwise sit there forever: ~36 MB each).
 *
 * Self-contained BY DESIGN (§6a-2): the validator lives in the consuming shell
 * — NOT in packages/protocol. node stdlib + artifact dist only. Each example
 * evolves its own inline; NOT shared packages.
 */
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import * as fs from 'fs';
import * as path from 'path';
import * as tar from 'tar';
import { identityOf, type PairIdentity } from './brand';

/**
 * The runtime half's delivery entries. A shell does NOT read them: the tar/sha/
 * entry fields describe the DEPLOYER's face (§9 裁定 1: shells never run
 * backends), and the identity is pair-level now — there is no per-platform
 * brand stamp to compare against. They stay in the type because the manifest
 * carries them.
 */
export interface PairBackendEntry {
    platform: string;
    arch: string;
    sha256: string;
    tar: string;
    entry: string;
}

export interface PairLauncherHalf {
    /** P-018 / protocol §1a schemaVersion 3: the server form's shell-side
     *  assembly face (present = this delivery set is edge-assemblable;
     *  absent = pair body only, which §9 declares non-compliant).
     *
     *  CONSUMPTION, NOT SPAWNING — this host is a pure relay too ("connect,
     *  never spawn": edges are started by `examples/backend`). Its duty over
     *  this block: point upstream at the server it names, inject Bearer,
     *  brand-check at boot (§9 余量 ②, landed 2026-12-14 — gates E1-E5).
     *  `server.sha256` is NOT verified here: the verifier is the SPAWNER
     *  (§1a step 5) = the operator, because under §9 裁定 1 no shell spawns. */
    entry: string;
    sha256: string;
    runtime: { node: string };
    launch: unknown;
    envRequired: string[];
}

/** The unpacked tree's directory inside a slot — read from the manifest's
 *  declared entry (protocol §1a: the entry is relative to the tarball root; a
 *  host does not derive it). Falls back to the current name so an unreadable
 *  manifest cannot crash a prune. */
const uiRootOf = (manifest: PairManifest | null | undefined): string => {
    const entry = manifest?.ui?.entry;
    return typeof entry === 'string' && entry.includes('/') ? path.dirname(entry) : 'ui';
};

export interface PairManifest {
    schemaVersion: number;
    identity: PairIdentity;
    ui: { tar: string; sha256: string; entry: string };
    server?: PairLauncherHalf;
    servers?: PairBackendEntry[];
}

/** The manifest schema this host can PARSE. Separate from the pairing keys on
 *  purpose: "I cannot parse this" and "I cannot judge this pair" are two
 *  answers with two prescriptions (identity-keys R-2.8). */
const KNOWN_SCHEMAS = [7];

export interface AssemblyOk {
    /** This pair's identity — the reference side of every brand check (boot,
     *  per-switch, the onboarding Test). Absent keys are a refusal, never a
     *  default. */
    identity: PairIdentity;
    /** `<cache>/frontends/<code>/ui` — the servable tree */
    frontendDir: string;
    /** `<cache>/frontends/<code>` — the SLOT: the tree + the manifest it came
     *  from, so a slot is self-describing (re-assemblable, and recognisable
     *  without asking the source). */
    slotDir: string;
}

/** Where a code's slot lives. The layout is `<cache>/frontends/<code>/` and it
 *  is the SEAM the fetch path plugs into: a fetched archive lands in the same
 *  slot shape as a bundled one, so nothing downstream asks where a tree came
 *  from. */
export const slotDirOf = (cacheRoot: string, code: string): string => path.join(cacheRoot, 'frontends', code);

/** Re-assemble a slot's unpacked tree from the ARCHIVE IT KEEPT.
 *
 *  This is the whole reason the cache has two layers: `ui.tgz` (37.6 MB of
 *  network) stays, `frontend/` (213 MB of disk) is disposable, and re-creating
 *  the tree costs a local extract instead of a download. Returns null when the
 *  slot cannot be rebuilt (no archive, archive not the artifact its manifest
 *  describes) — the caller then has no servable ui, which is a refusal,
 *  never a half-served page. */
export async function unpackSlot(cacheRoot: string, code: string): Promise<AssemblyOk | null> {
    const slotDir = slotDirOf(cacheRoot, code);
    try {
        const manifest = JSON.parse(fs.readFileSync(path.join(slotDir, 'manifest.json'), 'utf8')) as PairManifest;
        const identity = identityOf(manifest.identity);
        const tarPath = path.join(slotDir, manifest.ui.tar);
        if (!identity || identity.code !== code || !fs.existsSync(tarPath)) {
            return null;
        }
        const want = String(manifest.ui.sha256).replace(/^sha256:/, '');
        const got = (await sha256File(tarPath)).replace(/^sha256:/, '');
        if (want !== got) {
            return null;
        }
        const frontendDir = path.join(slotDir, uiRootOf(manifest));
        fs.rmSync(frontendDir, { recursive: true, force: true });
        await tar.x({ file: tarPath, cwd: slotDir });
        if (!fs.existsSync(frontendDir)) {
            return null;
        }
        return { identity, frontendDir, slotDir };
    } catch {
        return null;
    }
}

export interface PruneResult {
    /** slots whose whole directory was removed (code no longer reachable) */
    dropped: string[];
    /** slots that kept their archive but lost the unpacked tree */
    unloaded: string[];
}

/** THE TWO-LAYER PRUNE. `keep` = codes that must remain available at all (the
 *  bundled one, the codes the configured machines report, the last switch);
 *  `unpack` = codes that need their TREE right now (a window is on it, or it is
 *  the bundled fallback). Anything kept but not unpacked loses `frontend/` and
 *  keeps `manifest.json` + `ui.tgz` — 213 MB of disk traded for a local extract.
 *
 *  Both sets come from the caller because neither is derivable here: "in use" is
 *  a fact about the config and the open windows, not about the cache. Also drops
 *  the pre-inventory flat `ui-<code>` dirs (one-way migration). */
export function pruneSlots(cacheRoot: string, keep: Iterable<string>, unpack: Iterable<string>): PruneResult {
    const kept = new Set(keep);
    const loaded = new Set(unpack);
    const out: PruneResult = { dropped: [], unloaded: [] };
    const fronts = path.join(cacheRoot, 'frontends');
    let entries: string[] = [];
    try { entries = fs.readdirSync(fronts); } catch { /* no cache yet */ }
    for (const code of entries) {
        const slotDir = path.join(fronts, code);
        if (!kept.has(code)) {
            try {
                fs.rmSync(slotDir, { recursive: true, force: true });
                out.dropped.push(code);
            } catch { /* locked or not ours */ }
            continue;
        }
        if (loaded.has(code)) {
            continue;
        }
        let pruneManifest: PairManifest | null = null;
        try { pruneManifest = JSON.parse(fs.readFileSync(path.join(slotDir, 'manifest.json'), 'utf8')) as PairManifest; } catch { /* not a slot */ }
        const pruneDir = path.join(slotDir, uiRootOf(pruneManifest));
        if (fs.existsSync(pruneDir)) {
            try {
                fs.rmSync(pruneDir, { recursive: true, force: true });
                out.unloaded.push(code);
            } catch { /* locked or not ours */ }
        }
    }
    let legacy: string[] = [];
    try { legacy = fs.readdirSync(cacheRoot).filter(n => n.startsWith('frontend-')); } catch { /* none */ }
    for (const name of legacy) {
        try { fs.rmSync(path.join(cacheRoot, name), { recursive: true, force: true }); } catch { /* locked or not ours */ }
    }
    return out;
}

export class AssemblyRejected extends Error {
    constructor(public readonly reason: 'manifest' | 'pairing' | 'integrity', message: string) {
        super(`${reason}: ${message}`);
    }
}

/** `sha256:<hex>` of a file. Exported because the fetch path verifies the same
 *  way the assembly does — one verifier, or the two drift and the weaker one
 *  becomes the contract. */
export async function sha256File(file: string): Promise<string> {
    const h = createHash('sha256');
    await new Promise<void>((resolve, reject) => {
        createReadStream(file).on('data', d => h.update(d)).on('end', () => resolve()).on('error', reject);
    });
    return 'sha256:' + h.digest('hex');
}

export interface DiscoveredSlot {
    identity: PairIdentity;
    frontendDir: string;
    slotDir: string;
    /** whether the tree is still on disk; an archive-only slot is a REAL slot
     *  (the two-layer prune leaves exactly that), it just has to be unpacked
     *  again before it serves. */
    unpacked: boolean;
}

/** Slots a PREVIOUS run left in the cache — the half of the inventory that
 *  cannot be rebuilt from the dist.
 *
 *  WHY THIS MUST EXIST NEXT TO PRUNING: the inventory decides what survives on
 *  disk, so an inventory that cannot see what is already there prunes its own
 *  fetched frontends on the next boot — "fetching works until the next restart".
 *
 *  A slot is accepted only if it is still the artifact its own manifest
 *  describes: `ui.tgz` present and hashing to `pair.ui.sha256`. The
 *  unpacked tree is NOT required — the two-layer prune leaves archive-only slots
 *  on purpose, and requiring the tree here would make a pruned slot invisible and
 *  therefore "missing", which is the fetch path being used for a local extract.
 *  A slot without its archive (a bundled one) is not discovered — the bundled
 *  ui comes from the dist, verified every boot. Best effort: a slot that
 *  fails the check is skipped, and the caller prunes it. */
export async function discoverSlots(cacheRoot: string): Promise<DiscoveredSlot[]> {
    const fronts = path.join(cacheRoot, 'frontends');
    let names: string[] = [];
    try { names = fs.readdirSync(fronts); } catch { return []; }
    const out: DiscoveredSlot[] = [];
    for (const code of names.sort()) {
        const slotDir = slotDirOf(cacheRoot, code);
        try {
            const manifest = JSON.parse(fs.readFileSync(path.join(slotDir, 'manifest.json'), 'utf8')) as PairManifest;
            const frontendDir = path.join(slotDir, uiRootOf(manifest));
            const identity = identityOf(manifest.identity);
            if (!identity || identity.code !== code) {
                continue;
            }
            const tarPath = path.join(slotDir, manifest.ui.tar);
            if (!fs.existsSync(tarPath)) {
                continue;
            }
            const want = String(manifest.ui.sha256).replace(/^sha256:/, '');
            const got = (await sha256File(tarPath)).replace(/^sha256:/, '');
            if (want !== got) {
                continue; // the archive is not the artifact this slot claims
            }
            out.push({ identity, frontendDir, slotDir, unpacked: fs.existsSync(path.join(frontendDir, 'index.html')) });
        } catch { /* not a slot — prune will take it */ }
    }
    return out;
}

/** Load + verify + unpack the dist delivery set (mirrors the gateway
 *  assembly's rejection surface: manifest / integrity).
 *
 *  `distRoot` is read-only (it may be inside the app bundle); everything this
 *  function WRITES goes under `cacheRoot` (the app's own userData). */
export async function assembleDist(distRoot: string, cacheRoot: string): Promise<AssemblyOk> {
    const manifestPath = path.join(distRoot, 'manifest.json');
    let manifest: PairManifest;
    try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
        throw new AssemblyRejected('manifest', `manifest.json unreadable at ${manifestPath} (${e instanceof Error ? e.message : String(e)})`);
    }
    // ① Can this host parse the manifest? A whitelist is allowed here and only
    // here: an unknown schema is fail-closed (this host does not know the shape).
    if (!KNOWN_SCHEMAS.includes(manifest.schemaVersion)) {
        throw new AssemblyRejected('manifest', `unsupported schemaVersion ${String(manifest.schemaVersion)} (supported: ${KNOWN_SCHEMAS.join(', ')})`);
    }
    // ② Can this pair be judged? Presence of the keys — never a version
    // comparison, and never a default (a missing key is not "probably fine").
    const identity = identityOf(manifest.identity);
    if (!identity) {
        throw new AssemblyRejected('pairing', 'manifest.json carries no deps/servercore/code — an old delivery set: '
            + 'the pairing cannot be judged. Repack with a b2- release (identity is derived from source now).');
    }
    // integrity: the half this host SERVES. The runtime half is not verified
    // here — the operator's face (and the deployer-side probe) owns it; a
    // shell cannot vouch for bytes it never executes.
    const tarPath = path.join(distRoot, manifest.ui.tar);
    if (!fs.existsSync(tarPath)) {
        throw new AssemblyRejected('integrity', `frontend tar missing: ${manifest.ui.tar}`);
    }
    const actual = await sha256File(tarPath);
    if (actual !== manifest.ui.sha256) {
        throw new AssemblyRejected('integrity', `frontend tar sha256 mismatch (manifest ${manifest.ui.sha256.slice(0, 19)}…, file ${actual.slice(0, 19)}…)`);
    }
    // unpack: wipe + re-extract the ui half only (ui.tgz
    // self-carries its `frontend/` root — no cwd scaffolding needed).
    // The target is `code`-keyed: a NEW implementation never lands on a live
    // dir, and verification (sha256) is re-run every boot whatever the target
    // holds. Two codes may pair (wide pairing), but their unpacked trees must
    // never be confused with each other.
    const slotDir = slotDirOf(cacheRoot, identity.code);
    fs.rmSync(slotDir, { recursive: true, force: true });
    fs.mkdirSync(slotDir, { recursive: true }); // tar's cwd must exist (frontend/ self-carries from ui.tgz)
    await tar.x({ file: tarPath, cwd: slotDir });
    const frontendDir = path.join(slotDir, uiRootOf(manifest));
    if (!fs.existsSync(frontendDir)) {
        throw new AssemblyRejected('manifest', `unpacked ui dir missing (${frontendDir})`);
    }
    // The slot carries its manifest: a fetched slot and a bundled slot are then
    // the SAME shape, so nothing downstream asks where a tree came from.
    fs.copyFileSync(manifestPath, path.join(slotDir, 'manifest.json'));
    return { identity, frontendDir, slotDir };
}
