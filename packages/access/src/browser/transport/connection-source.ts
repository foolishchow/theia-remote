// theia-remote custom ConnectionSource — `__from__` carrying (frontend transport half).
//
// This is the idiomatic replacement for the retired prototype-patch prelude
// (packages/theia/src/browser/theia-remote-ws-prelude.js + its esbuild injection).
// Instead of monkey-patching `WebSocketConnectionSource.prototype.createWebSocket`
// at the top of the bundle, we SUBCLASS the official extension point and rebind it
// via DI in the frontend preload (see connection-source-module.ts).
//
// Why this is the sanctioned shape: `WebSocketConnectionSource.createWebSocket` is a
// `protected` method and the class hierarchy ships TWO subclasses that already do
// exactly this (ElectronWebSocketConnectionSource / ElectronLocalWebSocketConnectionSource
// override createWebSocket for the electron transport) — customizing by subclass + rebind
// is what the base class is designed for. Theia binds `WebSocketConnectionSource` in
// `messaging-frontend-module` (`bind(...).toSelf().inSingletonScope()`) and binds the
// `ConnectionSource` interface to it, so a preload-level `rebind(WebSocketConnectionSource)`
// swaps the implementation for the whole app (single container since v1.45 / PR #13199).
//
// Mechanism (identical to the retired prelude, new carrier): every WebSocket created by
// the frontend carries the FULL page URL as the `__from__` query parameter. The WS target
// itself is UNTOUCHED — the stock same-origin derivation (`createWebSocketUrl` from
// `window.location`) stays exactly as upstream builds it. We do not rewrite WHERE the WS
// dials; we only tell the shell WHERE THE PAGE IS (route signal, not address override).
//
// `__from__` is a ROUTE SIGNAL, NOT A CREDENTIAL: any page can self-report any URL, and
// this class only CARRIES the signal — it enforces nothing, and it carries nothing else.
// The trust boundary is the SHELL-SIDE plane: the edge (packages/launcher) holds the
// session's single credential and authenticates every request before anything reaches the
// backend (protocol §9 裁定 2). The artifact has no judgment slot to fill (see
// node/backend-module.ts), and the frontend holds no credential of any kind — the P-017
// B-route delivery/carrying layers that briefly lived here were retired with that slot
// (§9 余量 ③): a credential that the artifact could carry is a credential the shell
// cannot be the sole holder of.
//
// TIMING + CONTAINER-IDENTITY (the two obligations, research P-014 / upstream #13094→#13199):
// (1) The base class dials in `openSocket`, which is `@postConstruct` — fired when the
// singleton is FIRST resolved. To beat that first resolution, the rebind MUST happen in
// the frontend PRELOAD container (theiaExtensions.frontendPreload), which runs alongside
// core's preload-module on the SAME container as messaging-frontend-module. A plain
// `frontend` (non-preload) module rebind is TOO LATE (upstream #13376: "not able to rebind
// the already created socket"). Verified for this repo's Theia 1.76, re-checked
// on 1.78 (single container, socket.io-client 4.8.4).
// (2) CONTAINER/symbol identity: for the rebind to mutate the binding the dial actually
// resolves, this module's `WebSocketConnectionSource` import MUST be the SAME class object
// the main bundle's messaging-frontend-module binds. Because access now declares @theia/core
// as a dependency (packages/access/package.json), npm materializes a SECOND physical copy
// under packages/access/node_modules/@theia/core; without an esbuild `alias` this module
// would bind a DIFFERENT class than the main bundle's and the rebind would silently no-op.
// esbuild.mjs pins BOTH bundles to packages/theia/node_modules/@theia/core via alias —
// that alias is load-bearing for this rebind to work (verified: without it, isBound=false
// and our subclass is never constructed; with it, G7 carries __from__).

import { WebSocketConnectionSource } from '@theia/core/lib/browser/messaging/ws-connection-source';

/** Append the `__from__` route signal to a WS URL (the one mechanism this
 *  package carries). Module-level on purpose: the WS variant (below) and the
 *  host-transport variant (ipc-connection-source.ts) share the SAME carrier
 *  rule — signal attach failure falls back to stock behavior in both. */
export function carryFromSignal(url: string): string {
    try {
        // base = page origin: a relative WS target resolves against the page
        // (same-origin derivation semantics). Theia stock passes an absolute URL
        // (createWebSocketUrl builds it from window.location) — the base is a no-op
        // there, but keeps relative forms from silently losing the signal.
        const locationUrl = new URL(window.location.href);
        const parsed = new URL(url, locationUrl);
        // URLSearchParams append/get percent-encode/decode automatically — the
        // shell-side decoded value is the page URL, verbatim.
        parsed.searchParams.append('__from__', locationUrl.toString());
        return parsed.toString();
    } catch {
        return url; // signal attach failed: stock behavior
    }
}

export class AccessConnectionSource extends WebSocketConnectionSource {
    protected override createWebSocket(url: string): ReturnType<WebSocketConnectionSource['createWebSocket']> {
        return super.createWebSocket(carryFromSignal(url));
    }
}
