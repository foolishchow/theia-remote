/**
 * brand.ts — the consumer half of the launcher edge's pre-auth `GET /brand`.
 * ONE brand story in ONE file: the wire shape, the fetch, and the verdict.
 *
 * IDENTITY, NOT BYTES. An edge reports four keys (`deps`, `ecore`, `edgecore`,
 * `code`) plus the rule generation. The host compares the three that decide
 * whether the pair can work at all:
 *
 *   deps      the box: Theia + plugins + node floor  (frontend ↔ backend)
 *   ecore     the shell's surface                   (shell ↔ frontend)
 *   edgecore  the edge's wire surface               (frontend ↔ edge)
 *
 * `code` is NOT compared here: two different codes may pair when those three
 * agree (wide pairing — the host fetches the matching frontend instead of
 * demanding an upgrade). The bytes are checked separately, by sha256.
 *
 * A desktop host serves ONE session at a time, so a refusal is a REFUSAL:
 *  - at boot the refusal is an exit (zero windows, zero sockets);
 *  - on switch the refusal keeps the current session (never a half-switch).
 *
 * TWO ANSWERS THAT MUST NOT BE CONFUSED (the installer draws the same line):
 *  - "cannot parse / cannot judge": unreachable, or a key the edge did not
 *    stamp. Unreachable = warn (a down edge is the deployer's business; this
 *    host manages no lifecycle). Missing keys = REFUSAL — the model's rule is
 *    "the presence of the keys decides", so an old (v3) edge is unsupported
 *    rather than assumed compatible.
 *  - "judged and incompatible": `deps` / `ecore` / `edgecore` differ = refusal
 *    with both sides printed.
 */
import * as http from 'http';
import { upstreamPath, type EdgeTarget, type Upstream } from '../shared/target';
import { log } from '../shared/log';

/** The keys a pair is judged on. `code` is the deployment identity (tag,
 *  asset name, cache key) and is deliberately absent: unequal codes are what
 *  wide pairing is for. */
export const PAIR_KEYS = ['deps', 'ecore', 'edgecore'] as const;

export interface PairIdentity {
    deps: string;
    ecore: string;
    edgecore: string;
    code: string;
}

/** The launcher edge's stamped identity, as GET /brand serves it
 *  (packages/launcher/src/wire.ts declares the shape). Null = unstamped. */
export interface EdgeBrand {
    product: string;
    platform: string | null;
    identityVersion: number | null;
    deps: string | null;
    ecore: string | null;
    edgecore: string | null;
    code: string | null;
    ready: boolean;
}

/** A manifest's `pair` object → PairIdentity, or null when a key is absent.
 *  Presence is the test on purpose: a missing key must not be defaulted. */
export function identityOf(pair: unknown): PairIdentity | null {
    const p = pair as Partial<Record<string, unknown>> | undefined;
    if (!p) return null;
    for (const key of [...PAIR_KEYS, 'code'] as const) {
        if (typeof p[key] !== 'string' || p[key] === '') return null;
    }
    return { deps: p.deps as string, ecore: p.ecore as string, edgecore: p.edgecore as string, code: p.code as string };
}

export type Verdict =
    | { ok: true }
    | { ok: false; kind: 'unsupported' | 'refused'; detail: string };

/** The verdict, shared by every call site (boot, switch, the onboarding Test). */
export function judgeIdentity(own: PairIdentity | null, brand: EdgeBrand | null): Verdict {
    if (!brand) {
        return { ok: false, kind: 'unsupported', detail: 'unreachable — nothing to judge (a down edge is the deployer\'s business)' };
    }
    const missing = PAIR_KEYS.filter(k => typeof brand[k] !== 'string' || brand[k] === '');
    if (missing.length) {
        return {
            ok: false,
            kind: 'unsupported',
            detail: `no ${missing.join('/')} — v3 install tar; the pairing cannot be judged`,
        };
    }
    if (!own) {
        return { ok: false, kind: 'unsupported', detail: 'this host\'s dist carries no identity keys (old pair.json) — cannot judge' };
    }
    if (brand.ecore !== own.ecore) {
        // Values first: the note the form shows is short, and both sides are
        // what the operator needs to see (unsupported = a hard refusal).
        return { ok: false, kind: 'refused', detail: `ecore ${brand.ecore} ≠ pair ${own.ecore} — this shell does not support that frontend` };
    }
    if (brand.edgecore !== own.edgecore) {
        return { ok: false, kind: 'refused', detail: `edgecore ${brand.edgecore} ≠ pair ${own.edgecore} — different wire surface` };
    }
    if (brand.deps !== own.deps) {
        return { ok: false, kind: 'refused', detail: `deps ${brand.deps} ≠ pair ${own.deps} — Theia/plugins/node differ` };
    }
    return { ok: true };
}

/** GET /brand from the launcher edge. Resolves null when unreachable within the
 *  timeout or the answer is not usable — the CALLER decides what that means. */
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

/** Boot/switch brand check. Unreachable = warn; everything else that is not a
 *  match = refusal. */
export async function checkBrand(target: EdgeTarget, own: PairIdentity | null, where: string): Promise<'ok' | 'warn' | 'mismatch'> {
    const brand = await fetchEdgeBrand({ host: target.host, port: target.port, pathname: target.pathname });
    if (!brand) {
        log(`WARN [${where}] edge ${target.name} ${target.host}:${target.port} unreachable — brand unchecked (a down edge is the deployer's business)`);
        return 'warn';
    }
    const verdict = judgeIdentity(own, brand);
    if (!verdict.ok) {
        console.error(`[electron-host] REFUSED [${where}]: edge ${target.name} — ${verdict.detail}`);
        return 'mismatch';
    }
    log(`[${where}] brand ok — edge ${target.name} code ${String(brand.code)} = pair (ready ${brand.ready})`);
    return 'ok';
}
