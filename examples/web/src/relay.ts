/**
 * relay.ts — self-contained wire/transport primitives for the pure-router
 * gateway (WS byte-transparent relay + asset-plane HTTP reverse proxy).
 *
 * Self-contained BY DESIGN (§6a-2 / coordinator-freeze): the gateway
 * example carries its own copy so it is copyable as a standalone shell
 * (node stdlib + artifact dist only). Inlined from coordinator's relay
 * (the frozen library keeps serving the relay-form shells; this copy is
 * the gateway's independent evolution — changes here do NOT flow back).
 *
 * Header semantics are protocol load-bearing and preserved verbatim:
 *  - the WS relay replays the request head byte-for-byte (Host keeps its
 *    arrival value — relay header hygiene, B-5's "as-arrived" rule; this
 *    used to be §3-C2 same-origin-pass load-bearing before the origin
 *    gate's retirement, and stays correct proxy behavior regardless);
 *  - the asset proxy keeps Host/Origin/Cookie verbatim, drops only
 *    hop-by-hop plumbing (B-5).
 *
 * TOKEN INJECTION (B-route consumer wiring, 2026-12-13): routes of the
 * launcher-edge form pass `injectAuthorization` — the ONE deliberately
 * injected header on an otherwise verbatim replay. It is the mirror of
 * the launcher edge's own consume-and-strip (the edge checks it, strips
 * it, and the backend never sees a token): the shell owns the credential
 * it uses to reach the edge, the edge owns what the backend sees. Any
 * authorization header that ARRIVED from the browser is replaced — the
 * browser is never a credential principal on this hop (it cannot set
 * headers; §8's browser-facing carrying system is a different plane).
 */
import * as http from 'http';
import * as net from 'net';
import type { Duplex } from 'stream';

/** Rebuild the raw HTTP/1.1 request head (fields verbatim from
 *  rawHeaders, order preserved). `injectAuthorization` (launcher edges):
 *  replace any arrived Authorization with the shell's edge credential —
 *  the only deliberate mutation of an otherwise byte-for-byte replay
 *  (see file header). */
/** THE UPSTREAM'S WIRE IDENTITY = host:port + pathname ('' = direct). Every
 *  upstream path is joined through ONE point — a path that forgot its
 *  `pathname` is a different machine (Action electron-config-line §1.2). */
export interface Upstream {
    host: string;
    port: number;
    pathname: string;
}
/** p must start with '/'; u.pathname '' = direct. */
export function upstreamPath(u: Upstream, p: string): string {
    return u.pathname + p;
}

export function reconstructRequestHead(req: http.IncomingMessage, injectAuthorization?: string, upstreamPrefix = ''): string {
    let bytes = `${req.method} ${upstreamPrefix}${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (injectAuthorization && req.rawHeaders[i].toLowerCase() === 'authorization') continue;
        bytes += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    if (injectAuthorization) {
        bytes += `Authorization: ${injectAuthorization}\r\n`;
    }
    return bytes + '\r\n';
}

export interface WireRelayHooks {
    onOpen: () => void;
    onClosed: (why: string, bytesUp: number, bytesDown: number) => void;
}

/** Byte-for-byte bidirectional upgrade relay with backpressure. The
 *  CALL SITE owns the lifecycle: it dialed the upstream (an
 *  independently-started backend, per the mapping) and its onClosed hook
 *  fires when the pair finishes. Returns once the request bytes are on
 *  the wire; the 101/400 keeps flowing on the path afterwards. */
export async function wireUpgradeRelay(
    req: http.IncomingMessage,
    socket: Duplex,
    upstream: net.Socket,
    head: Buffer | undefined,
    hooks: WireRelayHooks,
    injectAuthorization?: string,
    /** the upstream's pathname ('' = direct) — the replayed handshake path is
     *  joined through the same single point as every other upstream path. */
    upstreamPrefix = '',
): Promise<void> {
    let up = head?.length ?? 0;
    let down = 0;
    hooks.onOpen();
    let done = false;
    const finish = (why: string): void => {
        if (done) {
            return;
        }
        done = true;
        socket.destroy();
        upstream.destroy();
        hooks.onClosed(why, up, down);
    };
    socket.on('error', e => finish(`client error ${e.message}`));
    upstream.on('error', e => finish(`upstream error ${e.message}`));
    socket.on('close', () => finish('client closed'));
    upstream.on('close', () => finish('backend closed'));
    const pending: Buffer[] = [];
    let connected = false;
    const upFrom = (c: Buffer): void => {
        up += c.length;
        if (!upstream.write(c)) {
            socket.pause();
        }
    };
    const downTo = (c: Buffer): void => {
        down += c.length;
        if (!socket.write(c)) {
            upstream.pause();
        }
    };
    upstream.on('connect', () => {
        const requestHead = reconstructRequestHead(req, injectAuthorization, upstreamPrefix);
        up += requestHead.length;
        upstream.write(requestHead);
        if (head && head.length > 0) {
            upstream.write(head);
        }
        connected = true;
        for (const b of pending) {
            upFrom(b);
        }
    });
    socket.on('data', (c: Buffer) => {
        if (connected) {
            upFrom(c);
        } else {
            pending.push(c);
        }
    });
    upstream.on('data', (c: Buffer) => downTo(c));
    upstream.on('drain', () => socket.resume());
    socket.on('drain', () => upstream.resume());
    // the deferred/fired bookkeeping of the coordinator version is not
    // needed here: the router does not await relay completion (no session
    // lifecycle to drive)
}

/** HTTP reverse proxy — the ASSET-plane counterpart of wireUpgradeRelay
 *  (REST/webview endpoints/static misses; the RPC WS plane stays
 *  byte-transparent). The caller hands over a req whose `url` is ALREADY
 *  prefix-stripped. `injectAuthorization` (launcher edges): replaces any
 *  arrived authorization header — see file header. */
export function proxyHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    backend: Upstream,
    injectAuthorization?: string,
): void {
    const headers = { ...req.headers };
    delete headers.connection;
    delete headers['keep-alive'];
    delete headers['transfer-encoding'];
    delete headers.upgrade;
    if (injectAuthorization) {
        headers.authorization = injectAuthorization;
    }
    const upstream = http.request({
        host: backend.host,
        port: backend.port,
        method: req.method,
        path: upstreamPath(backend, req.url ?? '/'),
        headers,
    });
    upstream.on('response', up => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
    });
    upstream.on('error', e => {
        if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'text/plain' });
        }
        res.end(`upstream: ${e.message}`);
    });
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
}

/** The launcher edge's stamped identity, as GET /brand serves it
 *  (packages/launcher proxy.ts — the one pre-auth route). */
export interface EdgeBrand {
    product: string;
    version: string | null;
    identityVersion: number | null;
    deps: string | null;
    ecore: string | null;
    edgecore: string | null;
    code: string | null;
    platform: string | null;
    ready: boolean;
}

/** GET /brand from a launcher edge — the consumer-side brand check's data
 *  source (§1a enforced at runtime; the caller compares `deps` / `ecore` /
 *  `edgecore` against its own pair.json and ignores `code`). Resolves null when unreachable
 *  within the timeout or the answer is not usable — the CALLER decides
 *  what that means (this host: warn and keep the route; a down launcher
 *  is the deployer's business — the router manages no backend
 *  lifecycle). */
export function fetchEdgeBrand(edge: Upstream, timeoutMs = 3000): Promise<EdgeBrand | null> {
    return new Promise(resolve => {
        const req = http.request(
            { host: edge.host, port: edge.port, path: upstreamPath(edge, '/brand'), method: 'GET', timeout: timeoutMs },
            res => {
                if (res.statusCode !== 200) {
                    res.resume();
                    resolve(null);
                    return;
                }
                let body = '';
                res.setEncoding('utf8');
                res.on('data', (chunk: string) => { body += chunk; });
                res.on('end', () => {
                    try {
                        const brand = JSON.parse(body) as EdgeBrand;
                        resolve(typeof brand === 'object' && brand !== null ? brand : null);
                    } catch {
                        resolve(null);
                    }
                });
            },
        );
        req.on('timeout', () => { req.destroy(); resolve(null); });
        req.on('error', () => resolve(null));
        req.end();
    });
}
