/**
 * machine.ts — the PERSISTED form of a machine (what `backends.json` holds).
 *
 * WHO THIS SERVES: the fleet's file. It is the one place that says how an
 * EdgeTarget is written down, and the one place that back-fills `uid` — the
 * origin handle a legacy/env entry does not carry (read-side it is derived from
 * the address; the next USER write freezes it, so a later address edit cannot
 * orphan the machine's origin-scoped state).
 *
 * `uid` is REQUIRED here on purpose. The declaration that lacked it was how the
 * field got dropped from the type while the runtime kept writing it: any
 * "tighten the types" refactor would have silently re-derived every machine's
 * origin. The type now says what the file contains.
 */
import type { EdgeTarget } from '../shared/target';

export interface PersistMachine {
    name: string;
    host: string;
    port: number;
    /** omitted when '' (no `pathname: ""` noise in the file) */
    pathname?: string;
    token: string;
    /** the frozen origin handle — normalized back into the file on every write */
    uid: string;
}

/** EdgeTarget → what goes in the file. */
export const toPersist = (t: EdgeTarget): PersistMachine => ({
    name: t.name,
    host: t.host,
    port: t.port,
    ...(t.pathname ? { pathname: t.pathname } : {}),
    token: t.token,
    uid: t.uid, // frozen origin handle — normalization backfill for legacy entries
});
