/**
 * target.ts — the ONE machine data model, shared by BOTH planes.
 *
 * WHY THIS IS SHARED AND NOT A "BRIDGE" (此前: classify by WHO IT
 * SERVES): a machine's shape is not behaviour, it is the noun both consumers
 * name. The fleet plane WRITES it (form window → backends.json) and the
 * artifact plane READS it (vhost routing, WS dial self-description, brand
 * fetch). Before this file the same noun was declared NINE times across seven
 * modules — and one of those copies had silently dropped `uid`, which would
 * re-derive every machine's origin handle on the next "clean up by type"
 * refactor (localStorage / layout keyed by origin would orphan).
 *
 * THREE VIEWS, ONE NOUN:
 *   Upstream   — where to dial: host + port + mount pathname ('' = direct).
 *                The artifact plane's whole interest in a machine.
 *   EdgeTarget — Upstream + what the HOST needs to present and credential it:
 *                a label (menu row / log tag), its Bearer copy, and the origin
 *                handle `uid` (`<uid>.localhost`). Not the identity — the
 *                address is (see servers/targets.ts FIELD SEMANTICS).
 *   MachineRef — the three DISPLAY fields. The narrowest projection: surfaces
 *                that must not see a credential (menu rows, window titles,
 *                session state) take this one.
 *
 * The join rule lives here too, next to the noun it joins, because the repo has
 * exactly ONE place that concatenates an upstream path (a path that forgot its
 * `pathname` is a different machine).
 */

/** Where a server is dialled: host + port + its own mount pathname. */
export interface Upstream {
    host: string;
    port: number;
    /** The server's mount path at the upstream; '' = direct (dial host:port as
     *  served). Part of the ADDRESS (the identity), never the label. */
    pathname: string;
}

/** A machine as the host knows it: address + presentation + credential. */
export interface EdgeTarget extends Upstream {
    /** machine name = a pure LABEL: menu row, switch handle, log tag (web
     *  derives its route segment from it — a derived use, not the meaning). */
    name: string;
    /** the server's Bearer secret (the shell's copy of its `server.yaml` value);
     *  '' = that server runs auth off */
    token: string;
    /** the ORIGIN HANDLE: `<uid>.localhost` names this machine's vhost, and
     *  the WS dial self-describes with it. FROZEN at add — an address edit
     *  must never re-derive it (that would orphan the machine's origin-scoped
     *  state). A bare hostname label (no dots). */
    uid: string;
}

/** The display projection — name + address, no credential. */
export interface MachineRef {
    name: string;
    host: string;
    port: number;
}

/** EdgeTarget → the display projection (explicit at every surface that must
 *  not see a token). */
export const toRef = (t: MachineRef): MachineRef => ({ name: t.name, host: t.host, port: t.port });

/** p must start with '/'; u.pathname '' = direct (path passes through).
 *  THE one join point for an upstream path. */
export function upstreamPath(u: Upstream, p: string): string {
    return u.pathname + p;
}
