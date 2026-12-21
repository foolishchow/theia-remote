/**
 * proxy.ts — the launcher's TCP EDGE: binds the user-facing port and forwards
 * every byte to the spawned backend's internal listener.
 *
 * The wire discipline is the repo's gateway discipline, mirrored from
 * examples/web's relay.ts (the proven reference — inlined here because the
 * launcher is a self-contained bundle; the copy does NOT flow back):
 *   - WS upgrades: request head replayed BYTE-FOR-BYTE (rawHeaders verbatim,
 *     order preserved, Host keeps its arrival value — B-5 as-arrived) then a
 *     raw bidirectional splice with backpressure (T-2: the 101 +
 *     subprotocol negotiation belong to the backend, the edge never
 *     terminates WS);
 *   - plain HTTP: re-serialized minus hop-by-hop plumbing, 502 on upstream
 *     error — same as the gateway's asset proxy.
 *
 * The backend target is DELIVERED by IPC: the spawned backend reports its
 * actual bind (src-gen main.js process.send(addressInfo)) — a UDS/named-pipe
 * listener's address() is the PATH STRING (win32: named pipe —
 * net.connect/http.request take the same shapes either way). Requests
 * arriving while the backend is still booting park on that promise —
 * combined with binding the edge BEFORE the spawn, port conflicts fail fast
 * while boot rides through.
 *
 * AUTH (server.yaml auth.token → Bearer at the edge): every request — plain
 * HTTP AND WS upgrade — is checked against `Authorization: Bearer <token>`
 * BEFORE any dial; failure = 401 (www-authenticate: Bearer). The clients of
 * this edge are RELAY SHELLS (server-side processes that can set headers —
 * the browser never connects here; the browser-facing B-route carrying
 * system is the protocol §8 track, a different plane). A CONSUMED credential
 * is stripped from what is forwarded to the backend (defense in depth — the
 * edge owns the token, the backend never needs it).
 *
 * BRAND (GET /brand — the ONE pre-auth endpoint, answered by the edge
 * itself, never dialed): the install's stamped identity from server.yaml —
 * {product, platform, identityVersion, deps, ecore, edgecore, code, ready}
 * (the shape is declared in wire.ts, which is what `edgecore` hashes). The
 * four keys are the same values the consuming shell's own pair.json carries,
 * so a consumer refuses a wrong-machine / stale-cache / mixed-fleet miswire
 * BEFORE wiring a session. A missing key is served as null — "cannot judge",
 * never a match; a consumer that requires the key treats null as a refusal.
 * `ready` = the spawned backend has reported its bind at least once
 * (fleet pick-a-machine). Version disclosure is accepted by design: this is
 * a fleet-facing probe surface, NOT an auth mechanism — a hostile backend
 * can claim any brand.
 */
import * as http from 'node:http';
import {AUTH_CHALLENGE, AUTH_CHALLENGE_HEADER, AUTH_HEADER, AUTH_SCHEME, BRAND_PATH, CONTENT_TYPE, JSON_CONTENT_TYPE, TEXT_CONTENT_TYPE} from './wire';
import * as net from 'node:net';
import {createHash, timingSafeEqual} from 'node:crypto';
import type {Duplex} from 'node:stream';

/** Where the backend child is reachable: the UDS path (win32: named pipe). */
export type BackendTarget = {host: string; port: number} | {path: string};

/** The stamped identity GET /brand serves (see file header). Null fields =
 * unstamped install — a fact for the consumer, never synthesized here. */
export interface BrandInfo {
    product: string;
    platform: string | null;
    /** Rule generation — `code`'s prefix carries the same number. */
    identityVersion: number | null;
    deps: string | null;
    ecore: string | null;
    edgecore: string | null;
    code: string | null;
}

export interface EdgeOptions {
    hostname: string;
    port: number;
    /** Resolves when the spawned backend reports its bind (IPC addressInfo). */
    target: Promise<BackendTarget>;
    /** Bearer token ('' = auth off, open edge — pre-auth behavior). */
    authToken: string;
    /** Stamped identity for GET /brand (config.ts resolves it from server.yaml). */
    brand: BrandInfo;
}

/** Bind the TCP edge. Resolves when listening (call BEFORE spawning the
 * backend so EADDRINUSE fails in milliseconds, not after a boot). */
export function startEdge(opts: EdgeOptions): Promise<http.Server> {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        // Readiness for GET /brand: whether the backend has reported its bind
        // at least once. EVER-ready, not currently-alive — a backend that dies
        // later still reports ready (the launcher's own death signal is the
        // exit propagation; reconnect semantics belong to the consumer).
        let backendReady = false;
        opts.target.then(() => { backendReady = true; });
        server.on('request', (req, res) => {
            // /brand is the one pre-auth route: a consumer checks the brand
            // BEFORE wiring a session (and a fleet picker probes without
            // credentials). Everything else — including /brand over WS, which
            // is nonsense — takes the authed proxy path.
            if ((req.method === 'GET' || req.method === 'HEAD') && req.url === BRAND_PATH) {
                serveBrand(res, opts.brand, backendReady);
                return;
            }
            void proxyRequest(req, res, opts.target, opts.authToken);
        });
        server.on('upgrade', (req, socket, head) => {
            void relayUpgrade(req, socket, head, opts.target, opts.authToken);
        });
        server.once('error', reject);
        server.listen(opts.port, opts.hostname, () => resolve(server));
    });
}

function serveBrand(res: http.ServerResponse, brand: BrandInfo, ready: boolean): void {
    const body = JSON.stringify({...brand, ready}) + '\n';
    res.writeHead(200, {[CONTENT_TYPE]: JSON_CONTENT_TYPE, 'content-length': Buffer.byteLength(body)});
    res.end(body); // on HEAD, Node discards the body (headers-only) — still a cheap probe
}

// ---------------------------------------------------------------------------
// Auth — checked before ANY dial; 401 otherwise. sha-256 both sides → fixed
// length → timing-safe equal (no length leak either).
// ---------------------------------------------------------------------------

function isAuthorized(req: http.IncomingMessage, authToken: string): boolean {
    if (!authToken) return true;               // auth off — open edge
    const header = req.headers[AUTH_HEADER];
    if (header === undefined) return false;
    const got = createHash('sha256').update(header).digest();
    const want = createHash('sha256').update(`${AUTH_SCHEME}${authToken}`).digest();
    return timingSafeEqual(got, want);
}

function respond401(res: http.ServerResponse): void {
    res.writeHead(401, {[CONTENT_TYPE]: TEXT_CONTENT_TYPE, [AUTH_CHALLENGE_HEADER]: AUTH_CHALLENGE});
    res.end('unauthorized\n');
}

function respond401Raw(socket: Duplex): void {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    socket.destroy();
}

/** Dial the backend raw (no await on connect — the relay's connect handler
 * owns the first write; a failed dial surfaces on the socket's error event). */
function dialBackend(target: BackendTarget): net.Socket {
    return 'path' in target
        ? net.connect({path: target.path})
        : net.connect({host: target.host, port: target.port});
}

// ---------------------------------------------------------------------------
// Plain HTTP — re-serialize minus hop-by-hop, pipe both ways (gateway's
// asset-proxy shape; Host/Origin/Cookie kept verbatim, B-5).
// ---------------------------------------------------------------------------

async function proxyRequest(req: http.IncomingMessage, res: http.ServerResponse, targetPromise: Promise<BackendTarget>, authToken: string): Promise<void> {
    if (!isAuthorized(req, authToken)) {
        respond401(res);
        return;
    }
    let target: BackendTarget;
    try {
        target = await targetPromise;
    } catch (e) {
        respond502(res, e);
        return;
    }
    const headers = {...req.headers};
    delete headers.connection;
    delete headers['keep-alive'];
    delete headers['transfer-encoding'];
    delete headers.upgrade;
    if (authToken) delete headers[AUTH_HEADER];  // consumed at the edge
    const upstream = http.request('path' in target
        ? {socketPath: target.path, method: req.method, path: req.url, headers}
        : {host: target.host, port: target.port, method: req.method, path: req.url, headers});
    upstream.on('response', up => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
    });
    upstream.on('error', e => respond502(res, e));
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
}

function respond502(res: http.ServerResponse, e: unknown): void {
    if (!res.headersSent) {
        res.writeHead(502, {[CONTENT_TYPE]: TEXT_CONTENT_TYPE});
    }
    res.end(`upstream: ${(e as Error)?.message ?? e}`);
}

// ---------------------------------------------------------------------------
// WS upgrades — head replayed byte-for-byte, then a raw bidirectional splice
// with backpressure (gateway's wire-relay shape, byte accounting kept: the
// log line doubles as a smoke observable).
// ---------------------------------------------------------------------------

async function relayUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer | undefined, targetPromise: Promise<BackendTarget>, authToken: string): Promise<void> {
    if (!isAuthorized(req, authToken)) {
        respond401Raw(socket);
        return;
    }
    let target: BackendTarget;
    try {
        target = await targetPromise;
    } catch (e) {
        socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
    }
    relayWire(req, socket, head, dialBackend(target), Boolean(authToken));
}

/** Rebuild the raw HTTP/1.1 request head: rawHeaders verbatim, order
 * preserved, Host as-arrived (B-5). `stripAuthorization` drops the consumed
 * credential (auth on) — the only deliberate mutation of an otherwise
 * byte-for-byte replay. */
function reconstructRequestHead(req: http.IncomingMessage, stripAuthorization = false): string {
    let bytes = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (stripAuthorization && req.rawHeaders[i].toLowerCase() === AUTH_HEADER) continue;
        bytes += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    return bytes + '\r\n';
}

function relayWire(req: http.IncomingMessage, socket: Duplex, head: Buffer | undefined, upstream: net.Socket, stripAuthorization: boolean): void {
    let up = head?.length ?? 0;
    let down = 0;
    let done = false;
    const finish = (why: string): void => {
        if (done) return;
        done = true;
        socket.destroy();
        upstream.destroy();
        console.log(`[theia-remote-server] ws pipe end (${why}, c→b ${up}B / b→c ${down}B)`);
    };
    socket.on('error', e => finish(`client error ${e.message}`));
    upstream.on('error', e => finish(`upstream error ${e.message}`));
    socket.on('close', () => finish('client closed'));
    upstream.on('close', () => finish('backend closed'));

    // Client bytes that beat the connect are buffered, then flushed in order.
    const pending: Buffer[] = [];
    let connected = false;
    const upFrom = (c: Buffer): void => {
        up += c.length;
        if (!upstream.write(c)) socket.pause();
    };
    const downTo = (c: Buffer): void => {
        down += c.length;
        if (!socket.write(c)) upstream.pause();
    };
    upstream.on('connect', () => {
        const requestHead = reconstructRequestHead(req, stripAuthorization);
        up += requestHead.length;
        upstream.write(requestHead);
        if (head && head.length > 0) upstream.write(head);
        connected = true;
        for (const b of pending) upFrom(b);
    });
    socket.on('data', (c: Buffer) => {
        if (connected) upFrom(c);
        else pending.push(c);
    });
    upstream.on('data', (c: Buffer) => downTo(c));
    upstream.on('drain', () => socket.resume());
    socket.on('drain', () => upstream.resume());
}
