/**
 * brand.ts — the consumer half of the launcher edge's pre-auth `GET /brand`
 * (§1a locked buildId at runtime). ONE brand story in ONE file: the wire shape,
 * the fetch, and the verdict.
 *
 * (It used to be split across two files with misleading names — the fetch lived
 * in `relay.ts`, which by then contained no relay code at all: the TCP relay
 * face retired with P-020. The `Upstream`/`upstreamPath` half moved to
 * shared/target.ts, next to the noun it joins.)
 *
 * A desktop host serves ONE session at a time, so a mismatch is a REFUSAL, not
 * a warning:
 *  - at boot the refusal is an exit (zero windows, zero sockets);
 *  - on switch the refusal keeps the current session (never a half-switch).
 * "Check impossible" (unreachable / unstamped / old dist) is never a mismatch —
 * warn and continue: a down edge is the deployer's business, and this host
 * manages no lifecycle.
 */
import * as http from 'http';
import { upstreamPath, type EdgeTarget, type Upstream } from '../shared/target';
import { log } from '../shared/log';

/** The launcher edge's stamped identity, as GET /brand serves it (packages/
 *  launcher proxy.ts — the one pre-auth route). */
export interface EdgeBrand {
    product: string;
    version: string | null;
    buildId: string | null;
    platform: string | null;
    ready: boolean;
}

/** GET /brand from the launcher edge — the brand check's data source (§1a
 *  locked-buildId enforced at runtime; the caller compares `buildId` against
 *  its own pair.json). Resolves null when unreachable within the timeout or the
 *  answer is not usable — the CALLER decides what that means. */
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
                        resolve(typeof brand.buildId === 'string' || brand.buildId === null ? brand : null);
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

/** The verdict, used at boot AND on every switch (one call site rule: this is
 *  the only place a brand is judged). */
export async function checkBrand(target: EdgeTarget, ownBuildId: string | undefined, where: string): Promise<'ok' | 'warn' | 'mismatch'> {
    const brand = await fetchEdgeBrand({ host: target.host, port: target.port, pathname: target.pathname });
    if (!brand) {
        log(`WARN [${where}] edge ${target.name} ${target.host}:${target.port} unreachable — brand unchecked (a down edge is the deployer's business)`);
        return 'warn';
    }
    if (brand.buildId === null || brand.buildId === undefined) {
        log(`WARN [${where}] edge brand unstamped (old install tar?) — check impossible: ${JSON.stringify(brand)}`);
        return 'warn';
    }
    if (ownBuildId === undefined) {
        log(`WARN [${where}] this host's dist has no backends[].buildId (old pair.json) — check impossible`);
        return 'warn';
    }
    if (brand.buildId !== ownBuildId) {
        console.error(`[electron-host] REFUSED [${where}]: edge ${target.name} buildId ${brand.buildId} ≠ pair ${ownBuildId} — `
            + 'wrong machine / stale cache / mixed fleet (the §1a locked-buildId doctrine).');
        return 'mismatch';
    }
    log(`[${where}] brand ok — edge ${target.name} buildId ${brand.buildId} = pair (ready ${brand.ready})`);
    return 'ok';
}
