/**
 * serve-static.ts — generic static-file serving (the `serve-static` role):
 * answer a request from a root directory, or hand off to a `fallback` when
 * the path is not a servable file.
 *
 * Deliberately GENERIC — it knows nothing about Theia, backends, or routing:
 * it maps a URL path to a file under `options.root` and streams it (with
 * optional gzip negotiation). "What to do on a miss" is NOT this module's
 * business — that is the `fallback(req, res)` the host composes in (e.g. a
 * reverse-proxy to a backend). That inversion is what keeps the static
 * channel a pure mechanism and the miss-policy a host decision (§6a-2).
 *
 * Self-contained BY DESIGN: node stdlib only, copyable as a standalone shell.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import type { Stats } from 'fs';
import type * as http from 'http';

const MIME: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.map': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.wasm': 'application/wasm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};
const INDEX_FILE = 'index.html';
const URL_BASE = 'http://localhost'; // only used to parse req.url into a URL

// B1 follow-up: the frontend delivery dropped its pre-compressed `.gz` (the
// tar is gzip'd whole now), so serving needs runtime gzip negotiation to win
// on the wire. Type allowlist: compress text (js/css/map/html/json/svg/txt);
// skip already-compressed / low-yield (png/ico/woff/wasm) — gzip on those is
// wasted CPU. Gated by `options.gzip` (the host wires THEIA_REMOTE_GW_GZIP).
const GZIP_TYPES = new Set([
    'text/javascript', 'text/css', 'application/json', 'text/html',
    'image/svg+xml', 'text/plain',
]);

export interface ServeStaticOptions {
    /** root directory to serve files from (the unpacked frontend dir). */
    root: string;
    /** negotiate gzip when the client accepts it and the type is compressible. */
    gzip?: boolean;
}

/** A static miss: the host's next hop (typically a reverse-proxy to a
 *  backend). Receives the untouched req/res — the URL was never rewritten. */
export type StaticFallback = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** Serve `req` from `options.root`; on a static miss call `fallback`.
 *
 *  A path is a static HIT when it maps (path-traversal-guarded) to an
 *  existing file: it is answered here — 200 + content (gzip'd when negotiated,
 *  HEAD included), or 304 on a matching If-None-Match (ETag = mtime+size,
 *  `Cache-Control: no-cache` — revalidate every use, never a stale recast).
 *  Anything else (malformed %-sequence, traversal, missing
 *  file, directory) is a MISS and falls through to `fallback` — the host's
 *  next hop, never a backend reached from this module. */
export function serveStatic(
    options: ServeStaticOptions,
): (req: http.IncomingMessage, res: http.ServerResponse, fallback: StaticFallback) => void {
    return (req, res, fallback) => {
        const url = new URL(req.url ?? '/', URL_BASE);
        let relPath: string;
        try {
            relPath = url.pathname === '/' ? INDEX_FILE : decodeURIComponent(url.pathname.slice(1));
        } catch {
            return fallback(req, res); // malformed %-sequence: not a static hit
        }
        const file = path.normalize(path.join(options.root, relPath));
        if (!file.startsWith(options.root + path.sep)) {
            return fallback(req, res); // path-traversal guard
        }
        let stat: Stats | undefined;
        try { stat = fs.statSync(file); } catch { stat = undefined; }
        if (!stat?.isFile()) {
            return fallback(req, res); // missing / not a file: static miss
        }
        const contentType = MIME[path.extname(file)] ?? 'application/octet-stream';
        // Revalidation caching (all three hosts carry the same rule): ETag =
        // mtime+size (a recast re-unpacks → mtime moves → old etags miss),
        // `Cache-Control: no-cache` = "cache, but revalidate every use" — a
        // recast can never serve stale bytes, yet every reload after the
        // first is a conditional request → 304 → the ~30MB bundle transfer
        // drops out of every page reload (web: prefix switches; gpui:
        // backend switches — the WebContent memory curve's dominant churn).
        const etag = `"${Math.round(stat.mtimeMs).toString(16)}-${stat.size.toString(16)}"`;
        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, { etag, 'cache-control': 'no-cache' });
            res.end();
            return;
        }
        // gzip negotiation: switch on + client accepts + type compressible.
        // Non-HEAD hits go chunked (no content-length — compressed size unknown).
        const acceptsGzip = options.gzip === true
            && (req.headers['accept-encoding'] ?? '').includes('gzip')
            && GZIP_TYPES.has(contentType);
        if (acceptsGzip && req.method !== 'HEAD') {
            res.writeHead(200, {
                'content-type': contentType,
                'content-encoding': 'gzip',
                'etag': etag,
                'cache-control': 'no-cache',
                'vary': 'Accept-Encoding',
            });
            const fileStream = fs.createReadStream(file);
            fileStream.on('error', () => res.destroy());
            fileStream.pipe(zlib.createGzip()).pipe(res);
            return;
        }
        res.writeHead(200, {
            'content-type': contentType,
            'content-length': stat.size,
            'etag': etag,
            'cache-control': 'no-cache',
            ...(acceptsGzip ? { 'vary': 'Accept-Encoding' } : {}),
        });
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        const fileStream = fs.createReadStream(file);
        // A read-stream 'error' (e.g. the file vanished between statSync and
        // open) is NOT forwarded by pipe() — unhandled it crashes the process.
        fileStream.on('error', () => res.destroy());
        fileStream.pipe(res);
    };
}
