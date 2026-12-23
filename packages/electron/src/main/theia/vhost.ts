/**
 * vhost.ts — the session's SERVING FACE: the per-machine vhost origin, served by
 * http interception instead of a TCP listener (owner call 2026-12-17, P-020).
 *
 * `protocol.handle('http')` on the default session intercepts requests before
 * the network stack; the pane's origin is `http://<uid>.localhost/` (Chromium
 * treats `*.localhost` as a secure context). There is NO listening socket on
 * this leg — the shell binds no TCP port at all since P-020 retired the
 * fixed-port listener.
 *
 * ROUTING (one rule per hostname shape; the namespace is ALL of *.localhost):
 *   `<uid>.localhost`                      static hit → served from the
 *                                          unpacked frontend dir (B-1: file
 *                                          hits are answered by the shell,
 *                                          never through the seam); miss →
 *                                          asset-plane reverse proxy to the
 *                                          uid's edge (REST/downloads).
 *   `<wuuid>.webview.<uid>.localhost`      webview: forwarded to the edge
 *                                          with the ARRIVED Host header
 *                                          (the backend's vhost matching
 *                                          `^.+\.webview\..+$` needs it);
 *                                          this shape is STOCK-BUILT — the
 *                                          artifact nests the webview under
 *                                          the page's host, it is not a
 *                                          routing scheme we designed.
 *   anything else (non-.localhost)        PASS-THROUGH — the interception
 *                                          owns the whole session's http, so
 *                                          an unknown host must reach the real
 *                                          network unchanged.
 *
 * `parseVhost` is EXPORTED and is the namespace's ONLY parser: the WS dial's
 * self-description (main.ts) resolves through this same function. Two parsers
 * for one contract is how the contract silently drifts.
 *
 * CREDENTIALS stay where §9 put them: the Bearer is injected HERE (main
 * process), the renderer never holds one — same discipline as ipc-transport.
 * Header hygiene (the retired TCP relay's, kept verbatim): Host/Origin as
 * arrived, hop-by-hop dropped, Authorization REPLACED, never forwarded. COOKIE
 * is the one header the shell cannot take "as arrived" — the page never has it
 * (see the jar below).
 */
import { net, session } from 'electron';
import * as http from 'http';
import { serveStatic } from './static';
import { upstreamPath, type EdgeTarget } from '../shared/target';
import { log } from '../shared/log';

export interface VhostOptions {
    /** uid → the frontend tree to serve for THAT machine (the inventory's
     *  answer for the code this session resolved to). A function, not a string:
     *  two windows may be served by two different codes at once (wide pairing),
     *  and a captured dir is exactly the assumption that breaks first.
     *  undefined = this machine has no servable tree: 503, never another
     *  machine's tree. */
    frontendDirOf: (uid: string) => string | undefined;
    /** uid → target. undefined = not our machine: ANSWERED (404), never
     *  dialed — a vhost-shaped host never leaks to the real network. */
    resolve: (uid: string) => EdgeTarget | undefined;
    /** the edge credential (§9: injected in main, the renderer never sees it) */
    authorizationOf: (t: EdgeTarget) => string | undefined;
}

/** The pane's origin for a machine — the ONE composition rule (owner call
 * 2026-12-17: the stored field is a bare `uid`; the hostname is derived). */
export function vhostOrigin(uid: string): string {
    return `http://${uid}.localhost/`;
}

/** Parse `<uid>.localhost` / `<wuuid>.webview.<uid>.localhost`; undefined =
 * not our namespace (pass-through). */
export function parseVhost(hostname: string): { uid: string; webviewUuid?: string } | undefined {
    const labels = hostname.split('.');
    if (labels.length === 2 && labels[1] === 'localhost') {
        return { uid: labels[0] };
    }
    if (labels.length === 4 && labels[1] === 'webview' && labels[3] === 'localhost') {
        return { uid: labels[2], webviewUuid: labels[0] };
    }
    return undefined;
}

/** Per-machine COOKIE JAR — the shell's own, and it has to be.
 *
 *  WHY (measured 2026-12-18 on the packaged build): the Theia backend guards its
 *  REST routes with `HttpConnectionValidator` — a `theia-connection-token`
 *  cookie (`SameSite=Strict; HttpOnly`) that `EarlyExpressMiddleware`
 *  bootstraps on an HTTP response. A browser gets it from the network stack for
 *  free. THIS host does not: `protocol.handle` answers BEFORE the network
 *  stack, so a `Set-Cookie` in a Response returned from the handler is never
 *  written into the session's cookie store (measured: `Network.getAllCookies`
 *  on the vhost origin → `[]`), and the renderer therefore never sends one
 *  either. Without this jar every REST route that opts in (`/files` download,
 *  `/file-upload`, plugin icons) is a permanent 403, and the WS plane does not
 *  reveal it (the artifact's stock WS validators are unbound by
 *  `packages/access`) — which is exactly how the hole survived 56 gates.
 *
 *  So the shell plays the browser's part for this ONE header: absorb
 *  `set-cookie` from every upstream response, keyed by machine (one edge = one
 *  token), and send it on the next request. The rejection IS the delivery, so a
 *  403 that taught us something new is retried ONCE — that is the difference
 *  between "download works" and "download works on the second click". Nothing
 *  secret of ours is in here: it is a value the page would have received anyway
 *  (the Bearer is a separate, shell-only plane).
 */
const cookieJar = new Map<string, Map<string, string>>();

function cookieHeaderOf(key: string): string | undefined {
    const jar = cookieJar.get(key);
    return jar && jar.size > 0 ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
}

/** Absorb `set-cookie` values; true when the jar CHANGED (the retry signal). */
function absorbCookies(key: string, setCookies: string[]): boolean {
    if (setCookies.length === 0) {
        return false;
    }
    let jar = cookieJar.get(key);
    if (!jar) {
        jar = new Map();
        cookieJar.set(key, jar);
    }
    let changed = false;
    for (const raw of setCookies) {
        const pair = raw.split(';')[0];
        const eq = pair.indexOf('=');
        if (eq <= 0) {
            continue;
        }
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (jar.get(name) !== value) {
            jar.set(name, value);
            changed = true;
        }
    }
    return changed;
}

interface UpstreamReply {
    status: number;
    /** header PAIRS: multi-value headers (set-cookie) must not collapse */
    headers: [string, string][];
    body: Buffer;
}

function upstreamOnce(target: EdgeTarget, req: globalThis.Request, headers: Record<string, string>, body: Buffer | undefined): Promise<UpstreamReply> {
    return new Promise(resolve => {
        const up = http.request({
            host: target.host,
            port: target.port,
            method: req.method,
            path: upstreamPath(target, new URL(req.url).pathname + new URL(req.url).search),
            headers,
        });
        up.on('response', r => {
            // KNOWN SIMPLIFICATION: buffered body (REST responses are small; the
            // download gates re-verify against the streaming shape when it lands).
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => {
                const headerPairs: [string, string][] = Object.entries(r.headers).flatMap(([k, v]) =>
                    Array.isArray(v) ? v.map(x => [k, x] as [string, string]) : [[k, v as string] as [string, string]]);
                resolve({ status: r.statusCode ?? 502, headers: headerPairs, body: Buffer.concat(chunks) });
            });
            r.on('error', () => resolve({ status: 502, headers: [], body: Buffer.from('upstream read error') }));
        });
        up.on('error', e => resolve({ status: 502, headers: [], body: Buffer.from(`upstream: ${e.message}`) }));
        up.end(body);
    });
}

/** Asset-plane reverse proxy: node http carries the headers (fetch would forbid
 *  the Host override — and the edge's webview vhost matching needs the ARRIVED
 *  Host, B-5 as-arrived). Authorization is REPLACED, never forwarded (§9 token
 *  plane); the Cookie is the jar's (see above). */
async function proxyFetch(
    url: URL,
    req: globalThis.Request,
    target: EdgeTarget,
    authorization: string | undefined,
): Promise<globalThis.Response> {
    const key = target.uid;
    const arrivedCookie = req.headers.get('cookie') ?? undefined;
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.from(await req.arrayBuffer());
    let reply: UpstreamReply = { status: 502, headers: [], body: Buffer.from('upstream: no attempt') };
    for (let attempt = 0; attempt < 2; attempt++) {
        const headers: Record<string, string> = {};
        req.headers.forEach((value, h) => {
            headers[h] = headers[h] !== undefined ? `${headers[h]}, ${value}` : value;
        });
        delete headers.connection;
        delete headers['keep-alive'];
        delete headers['transfer-encoding'];
        delete headers.cookie; // replaced by the jar (+ whatever the page sent)
        headers.host = url.host; // as-arrived (80 = bare hostname; the webview vhost matches on it)
        const cookie = [cookieHeaderOf(key), arrivedCookie].filter(Boolean).join('; ');
        if (cookie) {
            headers.cookie = cookie;
        }
        if (authorization) {
            headers.authorization = authorization;
        } else {
            delete headers.authorization;
        }
        reply = await upstreamOnce(target, req, headers, body);
        const learned = absorbCookies(key, reply.headers.filter(([k]) => k.toLowerCase() === 'set-cookie').map(([, v]) => v));
        if (reply.status === 403 && learned && attempt === 0) {
            continue; // the 403 carried the cookie: replay it once
        }
        break;
    }
    return new globalThis.Response(reply.body.length === 0 ? null : reply.body, {
        status: reply.status,
        headers: reply.headers,
    });
}

/** Register the http interception (default session — the pane's session).
 *  Call ONCE, after assembly (frontendDir exists), before any window. */
export function registerVhostInterception(opts: VhostOptions): void {
    session.defaultSession.protocol.handle('http', async req => {
        const url = new URL(req.url);
        const vhost = parseVhost(url.hostname);
        if (!vhost) {
            log(`[vhost] pass-through ${url.host}${url.pathname}`);   // per-request verbosity, kept for the probe
            return net.fetch(req, { bypassCustomProtocolHandlers: true });
        }
        const target = opts.resolve(vhost.uid);
        if (!target) {
            log(`[vhost] unknown uid ${vhost.uid} (${url.pathname}) → 404`);
            return new globalThis.Response(`unknown machine ${vhost.uid}`, { status: 404 });
        }
        if (vhost.webviewUuid) {
            log(`[vhost] webview ${vhost.webviewUuid} → ${target.name} ${target.host}:${target.port}`);
            return proxyFetch(url, req, target, opts.authorizationOf(target));
        }
        const frontendDir = opts.frontendDirOf(vhost.uid);
        if (!frontendDir) {
            log(`[vhost] no frontend for ${vhost.uid} (${url.pathname}) → 503`);
            return new globalThis.Response(`no frontend assembled for ${target.name}`, { status: 503 });
        }
        const staticResponse = serveStatic(frontendDir, url, req);
        if (staticResponse) {
            log(`[vhost] static ${url.pathname === '/' ? '(index)' : url.pathname}`);
            return staticResponse;
        }
        log(`[vhost] proxy ${req.method} ${url.pathname} → ${target.name} ${target.host}:${target.port}`);
        return proxyFetch(url, req, target, opts.authorizationOf(target));
    });
    log('[vhost] http interception registered on the default session (*.localhost namespace)');
}
