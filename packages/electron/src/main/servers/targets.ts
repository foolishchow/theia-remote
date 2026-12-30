/**
 * targets.ts — the desktop host's TARGET LIST, read from the demo manifest.
 *
 * WHY A LIST AND NOT ONE PORT+TOKEN: this host exists to run a LOCAL frontend
 * against REMOTE backends. A desktop app that can only ever dial one fixed
 * localhost edge is indistinguishable from the stock Theia Electron form
 * (frontend and backend co-located in one app) — the process boundary alone is
 * not a product. So the shell's upstream is a LIST of remote sessions and the
 * user picks one; switching is serial-exclusive (desktop semantics, stated the
 * same way by `examples/gpui-webview`'s native sidebar).
 *
 * SOURCE = THIS APP'S OWN FILE, `userData/backends.json` (servers/config.ts is
 * the ONLY place that decides where). The deployer SEEDS it — copies the fleet
 * they run into it once (`scripts/seed-fleet.mjs`, or their own install step) —
 * or the user types machines into the form; from then on the app owns it. The
 * repo's demo manifest `examples/backends.json` is NOT read here: a shipped
 * host must not depend on a file it does not own (AGENTS 裁定 3) — it is an
 * input to the SEEDING step, and that is the whole relationship. Shape:
 *
 *     { "machines": [ { name, host, port, pathname?, token, workspace? }, … ] }
 *
 * The canonical label field is `name` (a pure LABEL — menu row, switch
 * handle, log tag; web additionally derives its route segment from it).
 * `prefix` is a LEGACY ALIAS kept alive by the frozen demo file, so every
 * read is `entry.name ?? entry.prefix` — an entry carrying both with
 * DIFFERENT values is skipped loudly (never guessed). The write side (the
 * onboarding form) only ever writes `name`.
 *
 * FIELD SEMANTICS (the shared schema, Action electron-config-line Part A):
 *   name                      pure label (identity is NOT the name)
 *   host:port + pathname      the ADDRESS = the identity ('' pathname = direct)
 *   id = slug(host)-port[-slug(pathname)]  rule-generated, consumed ONLY by
 *                             the deployer for its home directory — the shell
 *                             derives it solely to CHECK for collisions
 *                             (two addresses sharing one home is a silent
 *                             cross-machine data race; slug is lossy, so the
 *                             check is its own rule, not address uniqueness).
 *   uid                       the ORIGIN HANDLE (owner call 2026-12-17) — see
 *                             shared/target.ts, which owns the shape. Read-side
 *                             default `uid ?? idOf(address)` is DETERMINISTIC: a
 *                             legacy entry without one keeps a stable origin
 *                             with zero migration (servers/machine.ts back-fills
 *                             it on the next user write, so a later address edit
 *                             cannot orphan origin-scoped state).
 *
 * `host` is LOAD-BEARING here — a target IS a remote address. (It is also the
 * field the other two hosts dropped: web's mapping honours it, electron and
 * gpui used to hardcode `127.0.0.1`, which quietly made "remote" untested.)
 *
 * TLS: this host speaks PLAINTEXT to `host:port` and injects a Bearer. That is
 * fine on loopback and is a KNOWN SIMPLIFICATION for a remote target — put the
 * edge behind your own TLS terminator or VPN. An entry that declares a non-http
 * scheme is refused loudly rather than silently downgraded (see `readTargets`).
 */
import * as fs from 'fs';
import * as crypto from 'node:crypto';
import type { EdgeTarget } from '../shared/target';

export interface ReadResult {
    targets: EdgeTarget[];
    /** which file was read (the [paths] audit line names it as the config source). */
    file: string;
    /** UNTRUSTED source (missing / bad JSON / bad shape) — a REFUSAL face:
     *  zero window, zero socket, nonzero exit, the path AND reason named
     *  (R-B02: never degrade into an "empty topology"). */
    fatal?: string;
    /** per-entry skips — a WARNING face: one bad line never takes the fleet
     *  down (see the uniqueness block below). */
    error?: string;
}

/** pathname shape: '/a/b' — leading '/', no trailing '/', segments of
 *  [A-Za-z0-9._~-] (the URL-segment-safe set). Invalid = loud skip: this
 *  host never silently normalizes an address. */
const PATH_SEGMENT_RE = /^[A-Za-z0-9._~-]+$/;

/** uid shape: a bare hostname-label ([A-Za-z0-9-]+, NO dots — the `.localhost`
 *  suffix must be strippable in both routing faces: the vhost handler and the
 *  WS dial's self-description). A declared uid outside this shape is a loud
 *  skip, never silently normalized (same register as the address rules). */const UID_RE = /^[A-Za-z0-9-]+$/;

function validPathname(p: string): boolean {
    return p.startsWith('/') && !p.endsWith('/') && p.slice(1).split('/').every(seg => PATH_SEGMENT_RE.test(seg));
}

/** The deployer's directory key, from the ADDRESS (never the name). The
 *  3-line rule is reproducible as a literal — the probes carry their own
 *  copy. slug is LOSSY, which is exactly why `id` gets its own collision
 *  check below: different addresses can collapse to one id (a.b:80 /c-d vs
 *  /c/d), and two homes for one id is a silent data race. */
export const slug = (s: string): string =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const idOf = (t: { host: string; port: number; pathname: string }): string =>
    slug(t.host) + '-' + t.port + (t.pathname ? '-' + slug(t.pathname) : '');

/** Read + validate the machine list. Never throws: a bad SOURCE is a fatal
 *  deployment state (see ReadResult.fatal); a bad ENTRY is a loud skip (see
 *  ReadResult.error) — the caller decides what each face means at boot.
 *  The SOURCE is never assumed: config.configFilePath() decides and the caller
 *  passes that one path in. A read-side default here would be a second,
 *  silently divergent resolution. */
export function readTargets(file: string): ReadResult {
    let raw: string;
    try {
        raw = fs.readFileSync(file, 'utf8');
    } catch {
        return { targets: [], file, fatal: `no config at ${file} (userData/backends.json)` };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        return { targets: [], file, fatal: `config ${file} is not JSON: ${String((e as Error).message).slice(0, 120)}` };
    }
    const list = Array.isArray(parsed) ? parsed : (parsed as { machines?: unknown } | null)?.machines;
    if (!Array.isArray(list)) {
        return { targets: [], file, fatal: `config ${file} must carry a "machines" array` };
    }
    const targets: EdgeTarget[] = [];
    const skipped: string[] = [];
    // Uniqueness: two declared keys (name folded, address) + one derived key
    // (id). All three = keep the FIRST entry + loud skip, never a whole-file
    // rejection (one bad line must not take the fleet down).
    const seenName = new Map<string, string>(); // folded -> first display name
    const seenAddress = new Map<string, string>(); // host|port|pathname -> first name
    const seenId = new Map<string, string>(); // id -> first name
    const seenUid = new Map<string, string>(); // uid -> first name
    for (const value of list as Array<Record<string, unknown> | null>) {
        const e = value;
        if (!e || typeof e !== 'object') { skipped.push('(not an object)'); continue; }
        const name = e.name ?? e.prefix;
        if (e.name !== undefined && e.prefix !== undefined && e.name !== e.prefix) {
            skipped.push(`${String(e.name)} (name ${JSON.stringify(e.name)} ≠ legacy prefix ${JSON.stringify(e.prefix)} — pick one)`);
            continue;
        }
        if (typeof name !== 'string' || !name.trim()) { skipped.push('(entry without name)'); continue; }
        const trimmed = name.trim(); // ANY characters (owner call 2026-12-16): a label, not a handle — uniqueness (folded lowercase) is the only rule
        const host = e.host;
        const port = e.port;
        // Scheme refusal: this host speaks plaintext only (see header). Refusing an
        // https entry loudly beats silently speaking HTTP to a TLS port.
        const scheme = e.scheme ?? e.url;
        if (scheme !== undefined && scheme !== 'http') {
            skipped.push(`${trimmed} (scheme ${JSON.stringify(scheme)} — this host speaks plaintext only; TLS belongs to your terminator)`);
            continue;
        }
        if (typeof host !== 'string' || host.length === 0) { skipped.push(`${trimmed} (missing host)`); continue; }
        const pathname = e.pathname === undefined ? '' : e.pathname;
        if (typeof pathname !== 'string') { skipped.push(`${trimmed} (pathname must be a string)`); continue; }
        if (pathname !== '' && !validPathname(pathname)) {
            skipped.push(`${trimmed} (invalid pathname ${JSON.stringify(pathname)} — expect '/segs' of [A-Za-z0-9._~-], no trailing '/')`);
            continue;
        }
        const hostSlug = slug(host);
        if (!hostSlug) { skipped.push(`${trimmed} (host ${JSON.stringify(host)} has no [a-z0-9] characters — id would be empty-headed)`); continue; }
        if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) {
            skipped.push(`${trimmed} (bad port ${JSON.stringify(port)})`);
            continue;
        }
        const folded = trimmed.toLowerCase();
        if (seenName.has(folded)) { skipped.push(`${trimmed} (duplicate name — keeping ${seenName.get(folded)})`); continue; }
        const address = `${host}|${port}|${pathname}`;
        if (seenAddress.has(address)) { skipped.push(`${trimmed} (duplicate address ${host}:${port}${pathname || ''} — keeping ${seenAddress.get(address)})`); continue; }
        const id = idOf({ host, port, pathname });
        if (seenId.has(id)) { skipped.push(`${trimmed} (id collision ${id} vs ${seenId.get(id)})`); continue; }
        seenName.set(folded, trimmed);
        seenAddress.set(address, trimmed);
        seenId.set(id, trimmed);
        // uid: declared (validated label) or the DETERMINISTIC read-side
        // default idOf(address) — a legacy entry without one keeps a
        // stable origin with zero migration. Two entries on one uid = two
        // machines sharing one origin (a silent cross-machine state race
        // behind the scenes) — keep first + loud skip, same as the other keys.
        const uid = typeof e.uid === 'string' ? e.uid : idOf({ host, port, pathname });
        if (e.uid !== undefined && (typeof e.uid !== 'string' || !UID_RE.test(e.uid))) {
            skipped.push(`${trimmed} (invalid uid ${JSON.stringify(e.uid)} — expect a bare label of [A-Za-z0-9-], no dots)`);
            continue;
        }
        if (seenUid.has(uid)) { skipped.push(`${trimmed} (duplicate uid ${uid} — keeping ${seenUid.get(uid)})`); continue; }
        seenUid.set(uid, trimmed);
        targets.push({
            name: trimmed,
            host,
            port,
            pathname,
            token: typeof e.token === 'string' ? e.token : '',
            uid,
        });
    }
    // Manifest order IS presentation order (the session menu lists it as written),
    // so the list is deliberately NOT re-sorted here.
    return { targets, file, error: skipped.length ? `skipped target(s): ${skipped.join(', ')}` : undefined };
}

/** The FORM's inline validation face (R-B10). SAME predicates as the
 *  file-reading loop above (name shape / host slug / port range / pathname
 *  shape / the three uniqueness keys) — the DELIVERY is deliberately
 *  different: the file face SKIPS a bad entry loudly and keeps the fleet
 *  (the deployer isn't standing there); the form face BLOCKS the add and
 *  explains, because the user IS standing there. Same rules, different
 *  conversational register — keep both in sync when a rule changes.
 *
 *  `uid` is assigned HERE (the single place a machine entry is BORN): add =
 *  a fresh `crypto.randomUUID()`, stamped once and frozen; edit = the
 *  caller passes the existing uid (an address edit must never re-derive
 *  it — that would orphan the machine's origin-scoped state). It is NEVER
 *  form input — a field the user cannot see cannot be mistyped.
 *
 *  `workspace` is NOT accepted here by design: the shell never consumes it
 *  (the deployer's seed business, R-A06) — a field the host cannot honor
 *  must not appear in a form that promises to persist what it shows. */
export function validateMachineEntry(raw: unknown, existing: EdgeTarget[], frozenUid?: string): { machine: EdgeTarget } | { error: string } {
    const e = raw as Record<string, unknown>;
    const name = typeof e?.name === 'string' ? e.name.trim() : '';
    if (!name) { return { error: 'name is required' }; } // ANY characters (owner call 2026-12-16): a label, not a handle
    const host = typeof e.host === 'string' ? e.host : '';
    if (!host) { return { error: 'host is required' }; }
    if (!slug(host)) { return { error: `host "${host}" has no [a-z0-9] characters` }; }
    const port = e.port;
    if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) {
        return { error: `port ${JSON.stringify(port)} must be an integer 1-65535` };
    }
    const pathname = e.pathname === undefined || e.pathname === '' ? '' : e.pathname;
    if (typeof pathname !== 'string') { return { error: 'pathname must be a string' }; }
    if (pathname !== '' && !validPathname(pathname)) {
        return { error: `pathname ${JSON.stringify(pathname)} must be '/segs' of [A-Za-z0-9._~-], no trailing '/'` };
    }
    const token = typeof e.token === 'string' ? e.token : '';
    // The three uniqueness keys, against the LIVE fleet (same folds as the loop):
    const folded = name.toLowerCase();
    if (existing.some(t => t.name.toLowerCase() === folded)) {
        return { error: `name "${name}" is already in the list — names must be unique` };
    }
    if (existing.some(t => t.host === host && t.port === port && t.pathname === pathname)) {
        return { error: `address ${host}:${port}${pathname || ''} is already in the list — one machine, one entry` };
    }
    const id = idOf({ host, port, pathname });
    const idOwner = existing.find(t => idOf(t) === id);
    if (idOwner) { return { error: `id ${id} would collide with ${idOwner.name} (same host:port base + pathname slug)` }; }
    const uid = frozenUid ?? crypto.randomUUID();
    if (existing.some(t => t.uid === uid)) {
        return { error: `uid collision (unlucky random draw — retry the add)` };
    }
    return { machine: { name, host, port, pathname, token, uid } };
}

/** Initial target: `THEIA_REMOTE_EDGE=<name>` picks one explicitly; unset =
 *  the first entry. Unknown name = an explicit error (a typo must not
 *  silently land the user in a different machine's session). */
export function pickInitial(targets: EdgeTarget[], wanted = process.env.THEIA_REMOTE_EDGE): { target?: EdgeTarget; error?: string } {
    if (targets.length === 0) {
        return { error: 'no targets in the demo manifest' };
    }
    if (!wanted) {
        return { target: targets[0] };
    }
    const found = targets.find(t => t.name === wanted);
    return found
        ? { target: found }
        : { error: `THEIA_REMOTE_EDGE=${wanted} is not in the demo manifest (have: ${targets.map(t => t.name).join(', ')})` };
}

/** The `Authorization` value this shell injects for a target. '' → undefined
 *  (the edge runs auth off: the launcher says so at ITS end). */
export function authorizationOf(target: EdgeTarget): string | undefined {
    return target.token ? `Bearer ${target.token}` : undefined;
}
