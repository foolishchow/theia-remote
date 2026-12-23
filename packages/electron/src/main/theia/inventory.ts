/**
 * inventory.ts — WHAT FRONTENDS THIS HOST CAN SERVE, keyed by `code`.
 *
 * The old model was ONE value: `ownBrandStamp`, the bundled pair's code. Every
 * brand check compared against it, which made "the codes differ" and "I cannot
 * serve this edge" the same sentence. Wide pairing needs them separated: an edge
 * may be served by any frontend whose `deps`/`ecore`/`edgecore` match, whatever
 * its `code` says (theia/brand.ts decides that; this module only answers "do I
 * have one?").
 *
 * THE KEY IS `code` because that is what a code means: a content identity. Two
 * slots under one code would be two different artifacts claiming one name — and
 * the cache layout (`<cache>/frontends/<code>/`) cannot represent that anyway,
 * so the map agrees with the disk instead of contradicting it.
 *
 * NOT A CACHE. A cache may be wrong and answer anyway; this is the list of
 * frontends the host will SERVE, and every entry was verified (sha256 against
 * the manifest) before it was registered.
 */
import type { FrontendEntry, PairIdentity } from './brand';

export interface FrontendSlot {
    identity: PairIdentity;
    /** `<cache>/frontends/<code>/frontend` — the servable tree */
    dir: string;
    /** bundled = shipped inside the app (assembled at boot, every boot: a broken
     *  dist must be loud immediately); acquired = fetched into the same slot
     *  shape later */
    source: 'bundled' | 'acquired';
}

export class FrontendInventory {
    private readonly slots = new Map<string, FrontendSlot>();

    constructor(readonly cacheRoot: string) { /* root only: P-6 prunes under it */ }

    /** Register a slot. The same code twice is a NO-OP on purpose: same code =
     *  same bytes (that is what the key means), so a second registration can
     *  only differ by its `dir` — and silently preferring the newer directory is
     *  how two windows end up on two trees that claim one identity. */
    add(slot: FrontendSlot): void {
        if (this.slots.has(slot.identity.code)) {
            return;
        }
        this.slots.set(slot.identity.code, slot);
    }

    get(code: string): FrontendSlot | undefined {
        return this.slots.get(code);
    }

    /** The decision's input: what this host can serve, as identities. A fresh
     *  array each call — a captured one is how "we added a frontend" becomes
     *  "fetching works until the next restart". */
    list(): FrontendEntry[] {
        return [...this.slots.values()].map(s => s.identity);
    }

    /** The keep-set for pruning. It is the INVENTORY's answer, not "the current
     *  code": with wide pairing several codes are live at once, and a prune that
     *  knows only one of them deletes a frontend another window is using. */
    codes(): string[] {
        return [...this.slots.keys()];
    }

    /** Forget a code entirely (its slot was dropped from the cache). */
    remove(code: string): void {
        this.slots.delete(code);
    }

    /** Point an existing slot at a freshly unpacked tree (the two-layer prune
     *  keeps the archive and drops the tree, so the directory changes). */
    setDir(code: string, dir: string): void {
        const slot = this.slots.get(code);
        if (slot) {
            this.slots.set(code, { ...slot, dir });
        }
    }

    dirOf(code: string | undefined): string | undefined {
        return code ? this.slots.get(code)?.dir : undefined;
    }
}
