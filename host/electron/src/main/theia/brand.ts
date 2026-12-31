/**
 * brand.ts — the consumer half of the server server's pre-auth `GET /brand`.
 * ONE brand story in ONE file: the wire shape, the fetch, and the verdict.
 *
 * IDENTITY, NOT BYTES. A server reports three keys (`deps`, `servercore`, `code`)
 * plus the rule generation. The host compares the two that decide whether the
 * pair can work at all:
 *
 *   deps      the box: Theia + plugins + node floor  (ui ↔ runtime)
 *   servercore  the server's wire surface               (ui ↔ server)
 *
 * There is no shell↔artifact key: one host must serve every artifact version it
 * can load, so the shell declares what it has and the artifact reads by
 * presence — a disagreement degrades to stock behaviour, never refuses.
 *
 * `code` is NOT compared here: two different codes may pair when those two
 * agree (wide pairing — the host fetches the matching ui instead of
 * demanding an upgrade). The bytes are checked separately, by sha256.
 *
 * A desktop host serves ONE session at a time, so a refusal is a REFUSAL:
 *  - at boot the refusal is an exit (zero windows, zero sockets);
 *  - on switch the refusal keeps the current session (never a half-switch).
 *
 * TWO ANSWERS THAT MUST NOT BE CONFUSED (the installer draws the same line):
 *  - "cannot parse / cannot judge": unreachable, or a key the server did not
 *    stamp. Unreachable = warn (a down server is the operator's business; this
 *    host manages no lifecycle). Missing keys = REFUSAL — the model's rule is
 *    "the presence of the keys decides", so an old server is unsupported
 *    rather than assumed compatible.
 *  - "judged and incompatible": `deps` / `servercore` differ = refusal with both
 *    sides printed.
 */
import * as http from 'http';
import { upstreamPath, type EdgeTarget, type Upstream } from '../shared/target';
import { log } from '../shared/log';

/** The keys a pair is judged on. `code` is the deployment identity (tag,
 *  asset name, cache key) and is deliberately absent: unequal codes are what
 *  wide pairing is for. */
export const PAIR_KEYS = ['deps', 'servercore'] as const;

export interface PairIdentity {
    deps: string;
    servercore: string;
    code: string;
}

/** The server server's stamped identity, as GET /brand serves it
 *  (packages/launcher/src/wire.ts declares the shape). Null = unstamped. */
export interface EdgeBrand {
    product: string;
    platform: string | null;
    identityVersion: number | null;
    deps: string | null;
    servercore: string | null;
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
    return { deps: p.deps as string, servercore: p.servercore as string, code: p.code as string };
}

/** GET /brand → the three keys, or null when one is absent (presence decides;
 *  an old server reports `code` only and must not be defaulted). */
export function identityOfBrand(brand: EdgeBrand | null): PairIdentity | null {
    if (!brand || !brand.deps || !brand.servercore || !brand.code) return null;
    return { deps: brand.deps, servercore: brand.servercore, code: brand.code };
}

/** The three keys as a plain record, for IPC/JSON (an interface without an
 *  index signature is not assignable to Record<string, string>). */
export const asKeyRecord = (p: PairIdentity): Record<string, string> =>
    ({ deps: p.deps, servercore: p.servercore, code: p.code });

/** A ui this host can serve RIGHT NOW — one inventory entry. Bundled
 *  today; the inventory layer adds acquired ones later without changing this
 *  shape. `code` is the cache key and the asset name, never a comparison. */
export type FrontendEntry = PairIdentity;

/** What the host will DO with a server, decided from the keys.
 *
 *  THREE OUTCOMES, NOT TWO. "I cannot serve this" and "this is incompatible" are
 *  different sentences, and collapsing them is how an operator ends up
 *  upgrading a host that only needed a different ui:
 *
 *   serve    an inventory entry matches both keys. `code` is ignored — the
 *            wide pairing the key model exists for (equal codes are the
 *            special case, not the rule).
 *   acquire  the shell is not the problem but no inventory entry matches: SOME
 *            ui works here, this host does not ship it. Until the fetch
 *            path runs, this is still a refusal — but a refusal that names the
 *            right reason.
 *   refuse   the brand cannot be judged at all (an old install tar that carries
 *            no keys, or an unreachable server). A key DISAGREEMENT is never a
 *            refusal: the host can always serve the server by holding the right
 *            ui, so a disagreement is `acquire`, not `refuse`.
 */
export type Resolution =
    | { kind: 'serve'; frontend: FrontendEntry; wide: boolean }
    | { kind: 'acquire'; want: PairIdentity; detail: string; prescription: string[] }
    | { kind: 'refuse'; why: 'unreachable' | 'unsupported'; detail: string; prescription: string[] };

/** A refusal has to be ACTIONABLE: both sides, which key differs, and what the
 *  operator can do about it. Kept as a value (not a concatenation inside a log
 *  call) so the log line and the form note show the same text, and so a gate can
 *  assert the pieces instead of the whole sentence. */
export function prescription(own: PairIdentity | null, brand: EdgeBrand | null): string[] {
    const edge = identityOfBrand(brand);
    const show = (p: PairIdentity | null, tag: string): string =>
        p ? `${tag} code ${p.code} · deps ${p.deps} · servercore ${p.servercore}`
          : `${tag} (no identity keys)`;
    const lines = [show(edge, 'edge'), show(own, 'host')];
    if (edge && own) {
        const differ = PAIR_KEYS.filter(k => edge[k] !== own[k]);
        if (differ.length) lines.push(`differs ${differ.join(', ')}`);
        if (differ.length) {
            lines.push('→ this edge needs a different frontend artifact than the one this host ships. Until a host that can fetch it runs here, keep the host and the edge on one code.');
        }
    }
    return lines;
}

/** The decision, shared by every call site (boot, switch, open, the onboarding
 *  Test). Pure: the inventory is passed in, so the same function decides today
 *  (one bundled entry) and after the fetch path lands (several). */
export function resolveFrontend(own: PairIdentity | null, inventory: readonly FrontendEntry[], brand: EdgeBrand | null): Resolution {
    if (!brand) {
        return { kind: 'refuse', why: 'unreachable', detail: 'unreachable — nothing to judge (a down edge is the deployer\'s business)', prescription: [] };
    }
    const missing = PAIR_KEYS.filter(k => typeof brand[k] !== 'string' || brand[k] === '');
    if (missing.length) {
        return {
            kind: 'refuse',
            why: 'unsupported',
            detail: `no ${missing.join('/')} — an old install tar; the pairing cannot be judged`,
            prescription: prescription(own, brand),
        };
    }
    if (!own) {
        return {
            kind: 'refuse',
            why: 'unsupported',
            detail: 'this host\'s dist carries no identity keys (old manifest.json) — cannot judge',
            prescription: prescription(own, brand),
        };
    }
    const want = identityOfBrand(brand)!;
    const hit = inventory.find(f => PAIR_KEYS.every(k => f[k] === want[k]));
    if (hit) {
        return { kind: 'serve', frontend: hit, wide: hit.code !== want.code };
    }
    // Both keys agree, so the shell is not the problem — the ARTIFACT is missing.
    const differ = PAIR_KEYS.filter(k => want[k] !== own[k])
        .map(k => `${k} ${want[k]} ≠ pair ${own[k]}`);
    return {
        kind: 'acquire',
        want,
        detail: `needs a frontend this host does not ship (${differ.join(', ')})`,
        prescription: prescription(own, brand),
    };
}

/** GET /brand from the server server. Resolves null when unreachable within the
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

/** What a brand check hands back. It carries the CODE that will serve this
 *  session: the caller stores it per machine, so a window is served by the
 *  ui that was actually chosen — not by whatever the app-level default
 *  happens to be (that single value is what wide pairing makes wrong). */
export type BrandCheck =
    | { verdict: 'ok'; code: string; wide: boolean }
    | { verdict: 'warn' }
    | { verdict: 'mismatch' };

/** Boot/switch brand check. Unreachable = warn; everything else that is not a
 *  match = refusal. `acquire` is a refusal too — but the line names the real
 *  reason (a ui is missing), so the operator is not sent to upgrade a
 *  host that is already correct. */
export async function checkBrand(target: EdgeTarget, own: PairIdentity | null, inventory: readonly FrontendEntry[], where: string, opts: { acquire?: (want: PairIdentity) => Promise<FrontendEntry | null> } = {}): Promise<BrandCheck> {
    const brand = await fetchEdgeBrand({ host: target.host, port: target.port, pathname: target.pathname });
    if (!brand) {
        log(`WARN [${where}] edge ${target.name} ${target.host}:${target.port} unreachable — brand unchecked (a down edge is the deployer's business)`);
        return { verdict: 'warn' };
    }
    const resolution = resolveFrontend(own, inventory, brand);
    if (resolution.kind === 'acquire' && opts.acquire) {
        // `acquire` means "the shell agrees, the artifact is missing" — the one
        // case where fetching is the answer instead of a refusal.
        const fetched = await opts.acquire(resolution.want);
        if (fetched) {
            log(`[${where}] brand ok — edge ${target.name} code ${String(brand.code)} ≠ pair ${own ? own.code : '?'} (wide pairing: deps/servercore match) — serving ${fetched.code}`);
            return { verdict: 'ok', code: fetched.code, wide: true };
        }
    }
    if (resolution.kind !== 'serve') {
        console.error(`[electron-host] REFUSED [${where}]: edge ${target.name} — ${resolution.detail}`);
        for (const line of resolution.prescription) console.error(`[electron-host]   ${line}`);
        return { verdict: 'mismatch' };
    }
    // A wide pairing is not a near miss: it is the model working. Saying "= pair"
    // when the codes differ would be the one line an operator greps for and
    // draws the wrong conclusion from.
    log(resolution.wide
        ? `[${where}] brand ok — edge ${target.name} code ${String(brand.code)} ≠ pair ${resolution.frontend.code} (wide pairing: deps/servercore match) — serving ${resolution.frontend.code}`
        : `[${where}] brand ok — edge ${target.name} code ${String(brand.code)} = pair (ready ${brand.ready})`);
    return { verdict: 'ok', code: resolution.frontend.code, wide: resolution.wide };
}
