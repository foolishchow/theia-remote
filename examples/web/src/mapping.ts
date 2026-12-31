/**
 * mapping.ts — the web's DECLARATIVE prefix→server routing table
 * (§6a-2 process-topology form, 2026-12-09): the ui server is a
 * PURE ROUTER; the machines are INDEPENDENTLY-started processes
 * (examples/backend/src/host.mjs — `npm start` there) — this host
 * never spawns, monitors, or restarts anything.
 *
 * ONE route form (P-018 §9 裁定 1, 2026-12-14): **every route is a server
 * server**. A machine IS an installable server (packages/launcher): it binds
 * the TCP port and spawns its runtime privately on an internal UDS, so a
 * bare-TCP runtime has no legal form and the router has no second road to a
 * runtime. The former `runtime` route form was retired with that ruling.
 *
 * What the server form adds on top of route-and-forward (both duties are
 * composed in host.ts, mechanics in relay.ts):
 *  - TOKEN INJECTION — the shell holds the server credential and injects
 *    `Authorization: Bearer …` on BOTH planes (the declared-mutation mirror of
 *    the server's consume-and-strip);
 *  - BRAND CHECK — the server is reconciled against this shell's own manifest.json
 *    at boot (GET /brand vs the host's own three keys, §1a at runtime), and a
 *    mismatched server is refused (502 both planes), not silently routed.
 *
 * WHERE THE TABLE COMES FROM : the DEMO MANIFEST,
 * `examples/backends.json` — the one file that explains how the demo plays.
 * The SAME file is read by the operator (it starts one server per machine) and by
 * all three shells (this router, the electron session menu, the gpui sidebar);
 * nothing writes it back. Each entry is a machine = one server = one user session
 * with its OWN token (§9 裁定 2), which is why there is no global secret to
 * hardcode: one server = one session = one credential.
 *
 * A production form swaps THIS FILE for a config source / DB / registration
 * API without touching the routing mechanics — the config SOURCE is business,
 * the route-and-forward mechanics is what this demo shows.
 *
 * Missing manifest is NOT fatal here (a pure router with no sessions still
 * answers its root index; boot-order mistakes must not masquerade as an assembly
 * rejection) — host.ts logs it loudly instead. Per-entry token-less routes are
 * reported too: that server runs auth-off, which on a loopback demo port is fine
 * and network-facing it is an open IDE (the server warns at ITS end).
 */
import * as fs from 'fs';
import * as path from 'path';

export interface EdgeRoute {
    host: string;
    port: number;
    /** The server's mount path at the upstream ('' = direct) — part of the
     *  ADDRESS (= identity). Validated by the same shared-schema rules
     *  (Action electron-config-line Part A §1.1); invalid = loud skip. */
    pathname: string;
    /** The server's Bearer secret, declared in the manifest and written by the
     *  operator into that machine's `config/server.yaml` (never argv — the same
     *  carrier discipline the server itself applies: config face only).
     *  '' = that server runs auth off. */
    token: string;
}

export type RouteTarget = { kind: 'edge'; edge: EdgeRoute };

/** Where the demo manifest lives: `examples/backends.json`, resolved by
 *  CONVENTION from this host's own location (both are demos in one repo;
 *  `THEIA_REMOTE_BACKENDS_FILE` overrides for any other layout — probes use
 *  it to run against their own throwaway manifest). */
const MANIFEST_FILE = process.env.THEIA_REMOTE_BACKENDS_FILE
    ?? path.resolve(__dirname, '..', '..', 'backends.json');

interface ManifestEntry {
    /** the machine's LABEL = this router's route key. Canonical field is
     *  `name`; `prefix` is a legacy alias (the frozen demo file still uses
     *  it), read as `entry.name ?? entry.prefix` — both present with
     *  different values = loud skip, never a guess. */
    name?: string;
    prefix?: string;
    host?: string;
    port?: number;
    pathname?: string;
    token?: string;
}

/** pathname shape: '/a/b' — leading '/', no trailing '/', segments of
 *  [A-Za-z0-9._~-]. The router never silently normalizes an address. */
const PATH_SEGMENT_RE = /^[A-Za-z0-9._~-]+$/;

function validPathname(p: string): boolean {
    return p.startsWith('/') && !p.endsWith('/') && p.slice(1).split('/').every(seg => PATH_SEGMENT_RE.test(seg));
}

function loadMapping(): { mapping: Record<string, RouteTarget>; error: string | null } {
    let raw: string;
    try {
        raw = fs.readFileSync(MANIFEST_FILE, 'utf8');
    } catch {
        return { mapping: {}, error: `no demo manifest at ${MANIFEST_FILE} (examples/backends.json is the demo's topology; THEIA_REMOTE_BACKENDS_FILE overrides)` };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        return { mapping: {}, error: `demo manifest unparseable (${MANIFEST_FILE}): ${(e as Error).message}` };
    }
    const list = Array.isArray(parsed) ? parsed : (parsed as { machines?: unknown } | null)?.machines;
    if (!Array.isArray(list)) {
        return { mapping: {}, error: `demo manifest ${MANIFEST_FILE} must carry a "machines" array` };
    }
    const mapping: Record<string, RouteTarget> = {};
    const skipped: string[] = [];
    for (const entry of list as ManifestEntry[]) {
        const name = entry?.name ?? entry?.prefix;
        if (entry?.name !== undefined && entry?.prefix !== undefined && entry.name !== entry.prefix) {
            skipped.push(`${String(entry.name)} (name ≠ legacy prefix ${JSON.stringify(entry.prefix)} — pick one)`);
            continue;
        }
        if (typeof name !== 'string' || !name) {
            skipped.push('entry without name');
            continue;
        }
        const pathname = entry?.pathname === undefined ? '' : entry.pathname;
        if (typeof pathname !== 'string' || (pathname !== '' && !validPathname(pathname))) {
            skipped.push(`${name} (invalid pathname ${JSON.stringify(pathname)} — expect '/segs' of [A-Za-z0-9._~-], no trailing '/')`);
            continue;
        }
        if (typeof entry.port !== 'number') {
            skipped.push(`${name} (no port)`);
            continue;
        }
        mapping[name] = {
            kind: 'edge',
            edge: {
                host: entry.host ?? '127.0.0.1',
                port: entry.port,
                pathname,
                token: entry.token ?? '',
            },
        };
    }
    return { mapping, error: skipped.length ? `manifest entries skipped: ${skipped.join(', ')}` : null };
}

const loaded = loadMapping();

export const mapping: Record<string, RouteTarget> = loaded.mapping;
/** null = the manifest was read; otherwise a boot-time warning to log. */
export const registrationError: string | null = loaded.error;
export const registrationFile: string = MANIFEST_FILE;
