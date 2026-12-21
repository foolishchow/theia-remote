/**
 * wire.ts — the edge's WIRE SURFACE, by name.
 *
 * `edgecore` is the hash of this file. It answers one question: can this
 * frontend talk to this edge? The pairing model allows a frontend from another
 * release to be fetched and used (wide pairing), and that combination is
 * exactly "new frontend + old edge" — so the shapes below must move a key when
 * they change, and must NOT move it when `proxy.ts` changes a log line.
 *
 * Hence: names and shapes only, no logic. `proxy.ts` and `config.ts` keep the
 * behaviour and import from here. A bare wire literal outside this file is a
 * shape that can change without moving `edgecore` — the same gate that guards
 * the shell's contract (`scripts/check-contract.mjs`) guards this one.
 */

/** The one pre-auth route. Everything else takes the authed proxy path. */
export const BRAND_PATH = '/brand';

/** The keys GET /brand serves. `identityVersion` is the rule generation; the
 *  four identity keys are what a consumer reconciles. A consumer that requires
 *  a key to be present is deciding pairability; a missing key is a refusal,
 *  never a default. */
export const BRAND_FIELDS = [
    'product',
    'platform',
    'identityVersion',
    'deps',
    'ecore',
    'edgecore',
    'code',
    'ready',
] as const;

/** Auth: every request (HTTP and WS upgrade) carries `Authorization: Bearer <token>`. */
export const AUTH_HEADER = 'authorization';
export const AUTH_SCHEME = 'Bearer ';
/** The 401 challenge header and its value. Bare `Bearer` — no realm, nothing to
 *  leak pre-auth. */
export const AUTH_CHALLENGE_HEADER = 'www-authenticate';
export const AUTH_CHALLENGE = 'Bearer';

export const CONTENT_TYPE = 'content-type';
export const JSON_CONTENT_TYPE = 'application/json';
export const TEXT_CONTENT_TYPE = 'text/plain';
