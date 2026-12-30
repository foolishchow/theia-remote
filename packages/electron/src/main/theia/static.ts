/**
 * static.ts — the B-1 static channel over the unpacked frontend dir: a file hit
 * is answered HERE (never through the seam); a miss returns undefined and the
 * caller hands the request to the asset-plane reverse proxy.
 *
 * THE ONE COPY. Two used to exist — this fetch-style one and a node-http twin
 * (`tryServeStatic`) that only the retired TCP listener consumed. When P-020
 * removed that listener the twin became dead code, and the twin's comment
 * ("mirrors frontend.ts tryServeStatic's rules") pointed at a function nobody
 * called. Same rules, one implementation: index.html at `/`, path-traversal
 * guard, ETag/304 revalidation, `no-cache`.
 */
import * as fs from 'fs';
import * as path from 'path';

export const MIME: Record<string, string> = {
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

/** Serve a static file hit from `frontendDir`; undefined = miss (caller proxies).
 *
 *  Revalidation caching (all three hosts carry the same rule): ETag =
 *  mtime+size (a recast re-unpacks → mtime moves → old etags miss),
 *  `Cache-Control: no-cache` = "cache, but revalidate every use" — a recast can
 *  never serve stale bytes, yet every reload after the first is a conditional
 *  request → 304 (the ~30MB bundle transfer drops out of every page reload).
 *
 *  KNOWN SIMPLIFICATION: the hit is buffered whole (the bundle is ~30MB over
 *  loopback). Streaming is a product decision, not an oversight — see the
 *  Action record. */
export function serveStatic(frontendDir: string, url: URL, req: globalThis.Request): globalThis.Response | undefined {
    let relPath: string;
    try {
        relPath = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    } catch {
        return undefined; // malformed %-sequence: not a static hit, hand to the proxy
    }
    const file = path.normalize(path.join(frontendDir, relPath));
    if (!file.startsWith(frontendDir + path.sep)) {
        return undefined; // path-traversal guard
    }
    let stat: fs.Stats | undefined;
    try { stat = fs.statSync(file); } catch { stat = undefined; }
    if (!stat?.isFile()) {
        return undefined;
    }
    const etag = `"${Math.round(stat.mtimeMs).toString(16)}-${stat.size.toString(16)}"`;
    if (req.headers.get('if-none-match') === etag) {
        return new globalThis.Response(null, {
            status: 304,
            headers: { etag, 'cache-control': 'no-cache' },
        });
    }
    return new globalThis.Response(fs.readFileSync(file), {
        status: 200,
        headers: {
            'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
            etag,
            'cache-control': 'no-cache',
        },
    });
}
