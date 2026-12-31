/**
 * Gateway ui server — the PURE ROUTER form (§6a-2 process-topology
 * decision, 2026-12-09): "1 ui server + n runtime service" as a
 * PROCESS TOPOLOGY, not shell-internal structure.
 *
 *   server (×n, independently started, BEFORE the router — P-018 §9 裁定 1:
 *     a machine IS a server server, its runtime is that server's private child):
 *     demo batch:     examples/backend/src/host.mjs (npm start)
 *   ui server (×1, this file):
 *     node examples/web/lib/host.js [listenPort]
 *
 * This file is the DECISION + COMPOSITION root — it orchestrates the whole
 * request flow and wires the mechanics together; each mechanic lives in its
 * own module:
 *   - mapping.ts          the declarative prefix→EDGE table (BUSINESS — the
 *                         one file a deployment swaps; the demo's source is
 *                         the server starter's registration file). Read here
 *                         to resolve every request's upstream.
 *   - theia-frontend.ts   the THEIA FRONTEND ARTIFACT: assemble the v2 dist
 *                         (verify tar sha256 → unpack) → the frontendDir.
 *   - serve-static.ts     serveStatic(options, fallback) — generic static
 *                         file service. A hit is answered; a MISS falls
 *                         through to the fallback THIS host composes.
 *   - relay.ts            the byte pipes — reverse proxy (asset plane) and
 *                         WS wire relay (RPC plane) — dialed by THIS host.
 * CRUCIALLY, "reach the runtime" is a HOST composition, not a util's
 * business: the static channel's fallback IS the reverse proxy (relay), and
 * the WS upgrade dials the mapped runtime (relay) right here. The mechanics
 * never choose a runtime or know the mapping.
 *
 * Every ROUTING DECISION lives here: prefix resolution, mapping lookup,
 * runtime selection, static-vs-proxy composition, root index, B-5 tail-slash
 * 301, and refusal of unmapped/unsignalled upgrades.
 *
 * What this host deliberately is NOT: a process manager. It never spawns/
 * monitors/restarts a runtime — spawn timing is the DEPLOYER's business
 * (§6a-2 "lazy spawn / readonly etc. is the integrator's business"). An
 * unknown prefix is simply not in the mapping → 404/400.
 *
 * EVERY ROUTE IS AN EDGE (P-018 §9 裁定 1, 2026-12-14 — the bare-TCP
 * runtime form was retired with that ruling): a mapping entry targets an
 * installable server (packages/launcher), whose runtime is a child it
 * spawns privately. Two consumer duties are composed HERE, above the same
 * route-and-forward mechanics:
 *   - TOKEN INJECTION: when the server carries a token, the shell injects
 *     `Authorization: Bearer …` on BOTH planes (HTTP asset proxy + WS
 *     head replay) — relay.ts's one declared mutation, the mirror of the
 *     server's consume-and-strip.
 *   - BRAND CHECK (boot, before listen): GET /brand vs this shell's own
 *     identity — `deps` / `servercore` must be equal, `code` is not
 *     compared (§1a). Mismatch = the prefix is REFUSED (502, both planes,
 *     clear message): a wrong-machine / stale / mixed-fleet miswire becomes an
 *     explicit error instead of silent RPC weirdness. An unreachable server =
 *     check impossible → warn and KEEP the route (the router manages no
 *     runtime lifecycle; a down server is the operator's business). A server
 *     that answers without the keys = unjudgeable → refused, not assumed.
 *
 * Run:  node examples/web/lib/host.js [port]   (needs dist/ — see
 * package.json copy-dist; and mapping backends running — examples/backend/src/host.mjs)
 */
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import { assembleDist, AssemblyRejected, PAIR_KEYS, type PairIdentity } from './theia-frontend';
import { serveStatic } from './serve-static';
import { proxyHttpRequest, wireUpgradeRelay, fetchEdgeBrand, EdgeBrand } from './relay';
import { mapping, registrationError, registrationFile, RouteTarget } from './mapping';

// tsc emits src/ -> lib/, so __dirname at runtime is examples/web/lib.
// The delivery set lives in this example's own dist/ (copy-dist step —
// §2.6 deployment-unit: the shell is a self-contained deployable, no
// monorepo-layout knowledge).
const DIST_ROOT = path.resolve(__dirname, '..', 'dist');
const LISTEN_PORT = Number(process.argv[2] ?? 7779);
// B1 follow-up: the ui delivery dropped its pre-compressed .gz (the
// tar is gzip'd whole now), so the static plane negotiates gzip at runtime —
// OFF by default (a reference shell does not tax every operator's CPU);
// THEIA_REMOTE_GW_GZIP=1 turns on on-the-wire compression (see serve-static).
const GZIP_STATIC = process.env.THEIA_REMOTE_GW_GZIP === '1';

function log(line: string): void {
    const ts = new Date().toISOString().slice(11, 19);
    console.log(`${ts} [web-host] ${line}`);
}

// --- routing DECISIONS (the host's job; mechanics only move bytes) --------

/** Split a request PATH (no query) into {prefix, rest}: /machine-a/… →
 *  machine-a + /…; null when not a /<prefix>/… form (the bare root). */
function splitPrefix(pathname: string): { prefix: string; rest: string } | null {
    const m = /^\/([^/]+)(\/.*)?$/.exec(pathname);
    if (!m) {
        return null;
    }
    return { prefix: m[1], rest: m[2] ?? '/' };
}

/** The bare root is a session index built from the mapping — the router's
 *  only self-description (it has no session of its own). No credentials are
 *  rendered here: the operator's own login is the only way into a session
 *  (§9 裁定 2 — the shell plane is the login boundary, not a link). */
function serveRootIndex(res: http.ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<html><body style="font-family: sans-serif"><h3>theia-remote web</h3>'
        + '<p>open a session: ' + Object.keys(mapping)
            .map((p) => `<a href="/${p}/">/${p}/</a>`)
            .join(' · ')
        + '</p></body></html>');
}

/** Unknown-prefix semantics (pure router): the prefix is not in the
 *  mapping — nothing to route to (dynamic creation retired with lazy). */
function notMapped(res: http.ServerResponse, prefix: string): void {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`no such session prefix: /${prefix}/ (router mapping: ${Object.keys(mapping).map(p => `/${p}/`).join(' ')})\n`);
}

/** The dial target of a route (the server's host:port+pathname — its internal
 *  spawn is the server's business, not the router's). */
function routeTarget(route: RouteTarget): { host: string; port: number; pathname: string } {
    return route.edge;
}

/** The full Authorization header VALUE to inject on forwards to the server, if
 *  any (undefined = the server runs auth-off, verbatim replay). The server expects
 *  the COMPLETE header (`Bearer <secret>` — sha-256'd and timing-safe-compared
 *  whole); the registration carries the bare secret, the SHELL composes the
 *  scheme here. */
function edgeAuthorization(route: RouteTarget): string | undefined {
    return route.edge.token ? `Bearer ${route.edge.token}` : undefined;
}

/** Brand-mismatch refusal (HTTP plane). 502, not 404: the prefix IS
 *  mapped; the refusal is a deployment miswire, not an unknown route. */
function notBrandMatched(res: http.ServerResponse, prefix: string): void {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`session /${prefix}/ refused at boot: the edge is not pairable with this shell (deps / servercore differ, or the edge carries no keys — wrong machine / stale cache / mixed fleet)\n`);
}

// --- assembly FIRST (async, then listen): reject before listening
// (zero sockets). CommonJS has no top-level await — main() it is.
void (async (): Promise<void> => {
    let identity: PairIdentity;
    let frontendDir: string;
    try {
        ({ identity, frontendDir } = await assembleDist(DIST_ROOT));
    } catch (e) {
        if (e instanceof AssemblyRejected) {
            console.error(`[web-host] assembly rejected (${e.reason}) ${e.message}`);
            process.exit(1);
        }
        throw e;
    }
    // DECISION: brand-check every launcher-edge route BEFORE listen (the
    // consumer-side §1a enforcement — wire no session to a wrong-pair server).
    // DECISION: a missing/invalid registration is NOT an assembly rejection —
    // boot-order mistakes must not masquerade as one. Log it loudly; the
    // router then simply has no sessions to route (pure router, no dynamic
    // creation).
    if (registrationError) {
        log(`WARN ${registrationError}`);
    } else {
        log(`edges registered from ${registrationFile} — ${Object.keys(mapping).length} prefix(es)`);
    }
    const brandRejected = await checkEdgeBrands(identity);
    startRouter(identity.code, frontendDir, brandRejected);
})();

/** Boot-time brand reconciliation for every launcher-edge route (the
 *  consumer half of the server's pre-auth GET /brand). Outcomes:
 *  match → ok log; MISMATCH → prefix refused (returned; 502 both planes);
 *  unreachable / unstamped server / own dist unbranded → warn + KEEP the
 *  route — "check impossible" is never "mismatch" (an old server is not
 *  a miswire), and a down server is the operator's business (this
 *  router manages no runtime lifecycle). Boot-time only, by design: the
 *  check catches miswiring (stale cache / wrong machine / mixed fleet),
 *  not mid-flight swaps. */
async function checkEdgeBrands(own: PairIdentity | null): Promise<Set<string>> {
    const rejected = new Set<string>();
    for (const [prefix, route] of Object.entries(mapping)) {
        const edge = route.edge;
        const brand: EdgeBrand | null = await fetchEdgeBrand(edge);
        if (!brand) {
            log(`WARN /${prefix}/: edge ${edge.host}:${edge.port} unreachable at boot — brand unchecked, route kept (a down launcher is the deployer's business)`);
            continue;
        }
        // Presence decides pairability: a server without the keys is refused,
        // not assumed compatible (identity-keys R-2.5 / U-4).
        const missing = PAIR_KEYS.filter(k => typeof brand[k] !== 'string' || brand[k] === '');
        if (missing.length) {
            log(`REFUSED /${prefix}/: edge carries no ${missing.join('/')} (old install tar?) — pairing unjudgeable; reinstall the edge from a b2- release (prefix answers 502)`);
            rejected.add(prefix);
            continue;
        }
        if (!own) {
            log(`REFUSED /${prefix}/: this shell's dist carries no identity keys (old manifest.json) — pairing unjudgeable (prefix answers 502)`);
            rejected.add(prefix);
            continue;
        }
        const differs = PAIR_KEYS.filter(k => brand[k] !== own[k]);
        if (differs.length) {
            log(`REFUSED /${prefix}/: not pairable — ${differs.map(k => `${k} ${String(brand[k])} ≠ ${own[k]}`).join(', ')} (prefix answers 502)`);
            rejected.add(prefix);
            continue;
        }
        const wide = String(brand.code) !== own.code;
        log(wide
            ? `brand ok /${prefix}/ — edge code ${String(brand.code)} ≠ pair (wide pairing: deps/servercore match, ready ${brand.ready})`
            : `brand ok /${prefix}/ — edge code ${String(brand.code)} = pair (ready ${brand.ready})`);
    }
    return rejected;
}

/** Compose the router: build the static channel + bind the decision-bearing
 *  handlers onto an http.Server + listen. Each handler resolves the route
 *  (mapping lookup — a host decision) and COMPOSES the mechanics (static →
 *  fallback=proxy; upgrade → dial runtime + wire relay). All routing policy
 *  and runtime reach live here; the mechanics only move bytes. */
function startRouter(code: string, frontendDir: string, brandRejected: Set<string>): void {
    log(`assembly ok — pair ${code} · listening on :${LISTEN_PORT}`);
    log(`routes: ${Object.entries(mapping)
        .map(([p, r]) => `/${p}/ → ${routeTarget(r).host}:${routeTarget(r).port}`)
        .join('  ·  ')}`);

    const staticServe = serveStatic({ root: frontendDir, gzip: GZIP_STATIC })
    const server = http.createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://x');
        const { prefix, rest } = splitPrefix(u.pathname) ?? { prefix: '', rest: '/' };
        // DECISION: the bare root is the session index (no prefix to route).
        if (!prefix) {
            serveRootIndex(res);
            return;
        }
        // DECISION: B-5 tail-slash normalization — relative asset resolution
        // needs the trailing slash (query preserved).
        if (rest === '/' && !u.pathname.endsWith('/')) {
            res.writeHead(301, { location: `/${prefix}/${u.search}` });
            res.end();
            return;
        }
        // DECISION: resolve the prefix to its runtime (route table lookup).
        const route = mapping[prefix];
        // DECISION: an unknown prefix is not routed — 404 (pure router, no
        // dynamic creation). Checked before the static/proxy composition so a
        // bogus prefix never falls through to asset serving.
        if (!route) {
            notMapped(res, prefix);
            return;
        }
        // DECISION: a brand-refused prefix (server server whose /brand
        // mismatched this pair at boot) is refused BEFORE any byte reaches
        // the server — the consumer-side §1a enforcement.
        if (brandRejected.has(prefix)) {
            notBrandMatched(res, prefix);
            return;
        }
        // COMPOSITION: serve static; a MISS falls through to the reverse
        // proxy the host wired to THIS request's runtime. req.url is stripped
        // of the prefix first (B-1: query rides along — webview index.html?id=…).
        // Server routes also carry the token injection (declared mutation).
        req.url = rest + u.search;
        staticServe(req, res, () => {
            return proxyHttpRequest(req, res, routeTarget(route), edgeAuthorization(route))
        });
    });

    server.on('upgrade', (req, socket, head) => {
        const u = new URL(req.url ?? '/', 'http://x');
        // DECISION: P-014 — the WS route signal is __from__ (the page URL,
        // carried by the product prelude), the ONLY prefix authority on the
        // RPC plane. Resolve it to a mapped runtime or refuse.
        const refuse = (why: string, status = 400): void => {
            log(`upgrade refused (${why}) ${u.pathname}${u.search}`);
            socket.write(`HTTP/1.1 ${status} ${status === 502 ? 'Bad Gateway' : 'Bad Request'}\r\nConnection: close\r\n\r\n`);
            socket.destroy();
        };
        const from = u.searchParams.get('__from__');
        if (!from) {
            refuse('no __from__ signal');
            return;
        }
        let pageUrl: URL;
        try {
            pageUrl = new URL(from);
        } catch {
            refuse('malformed __from__ signal');
            return;
        }
        const { prefix } = splitPrefix(pageUrl.pathname) ?? { prefix: '', rest: '/' };
        if (!prefix) {
            refuse(`__from__ page not prefix-scoped: ${pageUrl.pathname}`);
            return;
        }
        const route = mapping[prefix];
        if (!route) {
            refuse(`no mapping for prefix /${prefix}/ (pure router — dynamic creation retired)`);
            return;
        }
        // DECISION: a brand-refused prefix is refused on the WS plane too —
        // no session is wired to a mismatched server (same §1a enforcement as
        // the HTTP plane; 502 mirrors notBrandMatched).
        if (brandRejected.has(prefix)) {
            refuse(`not pairable — refused at boot (deps / servercore differ, or no keys) — /${prefix}/`, 502);
            return;
        }
        // COMPOSITION: strip the signal-derived prefix (B-5), dial the mapped
        // runtime, wire the byte-transparent relay. The runtime reach is THIS
        // host's composition; relay only moves bytes. Server routes also carry
        // the token injection on the replayed head (declared mutation).
        const target = routeTarget(route);
        const stripBy = `/${prefix}`;
        const stripped = u.pathname.startsWith(stripBy) ? u.pathname.slice(stripBy.length) : u.pathname;
        // The upstream base = host:port + pathname ('' = direct): the joined
        // path goes through the SAME single point every other upstream path uses.
        req.url = target.pathname + (stripped || '/') + u.search;
        const upstream = net.connect(target.port, target.host);
        upstream.on('error', e => {
            log(`ws upstream connect failed (${e.message}) — is the backend for /${prefix}/ running?`);
            socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
            socket.destroy();
        });
        void wireUpgradeRelay(req, socket, upstream, head, {
            // The query carries `__from__` (a page URL) and nothing else — there is
            // no credential on this wire under §9, so the line logs verbatim.
            onOpen: () => log(`ws open ${u.pathname}${u.search} → ${target.host}:${target.port}`),
            onClosed: (why, up, down) => log(`ws closed (${why}) ↑${up} ↓${down}`),
        }, edgeAuthorization(route));
    });

    server.on('clientError', (_e, socket) => socket.destroy());

    server.listen(LISTEN_PORT, '0.0.0.0', () => {
        log(`web on http://127.0.0.1:${LISTEN_PORT}/ (root shows the mapping; edges are started separately — see examples/backend)`);
    });

    process.on('SIGINT', () => { server.close(); process.exit(0); });
    process.on('SIGTERM', () => { server.close(); process.exit(0); });
}
