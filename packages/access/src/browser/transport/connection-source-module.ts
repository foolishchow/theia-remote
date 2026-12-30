// theia-remote frontend-preload module — rebinds the ConnectionSource to the
// `__from__`-carrying implementation (frontend transport half of theia-remote-access).
//
// This is loaded by the Theia frontend PRELOAD container (theiaExtensions.frontendPreload),
// which runs AFTER `messaging-frontend-module` binds `WebSocketConnectionSource` but BEFORE
// app modules resolve it — the only window in which a rebind beats the `@postConstruct`
// socket dial (see connection-source.ts TIMING note + upstream #13094→#13199).
//
// Single container (preload + runtime share it since v1.45): rebind ONCE here. Do NOT also
// rebind in a `frontend` module — a second bind of the same custom class is the "2 web-sockets"
// bug (upstream #13094), and rebind-twice throws "Could not unbind".
//
// ONE BUSINESS, ONE CONCERN (P-018 §9, owner 2026-12-14): this module's ONLY
// business is to make every dial carry `__from__`. It is a pure transport-
// mechanism rebind — no credential, no delivery, no side effects beyond the
// rebind itself. The P-017 delivery layer (a `#credential=` side-effect block
// evaluated at module load) was retired with the artifact judgment slot
// (§9 余量 ③), and its removal is also a reliability fix: a top-level throw in
// this module is caught by the generator's single `preload()` try/catch
// (src-gen/frontend/index.js), which would skip `container.load(...)` and
// SILENTLY kill the mandatory `__from__` mechanism. A mechanism module must not
// be able to fail because of a judgment concern.

import { ContainerModule } from '@theia/core/shared/inversify';
import { WebSocketConnectionSource } from '@theia/core/lib/browser/messaging/ws-connection-source';
import { AccessConnectionSource } from './connection-source';
import { AccessIpcConnectionSource } from './ipc-connection-source';

export default new ContainerModule((bind, unbind, isBound, rebind) => {
    // SPIKE (WS-over-IPC, Mile A): a host that pre-declares a byte duplex
    // (`window.__theiaHostTransport`, contextBridge — present BEFORE any page
    // script, which the capabilities object cannot guarantee for this timing)
    // gets the IPC-transport variant; every other host (web gateway / gpui /
    // plain browser) gets the stock-WS `__from__` carrier, unchanged. One
    // binding point, two implementations — the same "host declares, artifact
    // consumes" shape as the other host-adaptation faces.
    // PRESENCE, NOT VERSION: one host serves every artifact version it can
    // load, so the declaration cannot carry a version — declared means "use the
    // host byte pipe", absent means "stock TCP WebSocket".
    const hostTransport = (globalThis as { __theiaHostTransport?: unknown }).__theiaHostTransport;
    const Source = hostTransport ? AccessIpcConnectionSource : AccessConnectionSource;
    // Swap the stock same-origin ConnectionSource for the `__from__`-carrying
    // subclass (WS leg or host-IPC leg, per the declaration above).
    // inSingletonScope matches the stock binding (messaging-frontend-module binds it
    // toSelf().inSingletonScope()); the single instance dials once via @postConstruct.
    //
    // `isBound` guard: this preload module runs INSIDE `preload(container)` (generated
    // index.js), which loads us alongside core's preload-module on the SAME container as
    // messaging-frontend-module. Depending on the exact load interleaving the stock
    // WebSocketConnectionSource binding may or may not exist yet at our load moment —
    // `rebind` (= unbind+bind) throws "Could not unbind" when there's nothing to unbind,
    // so branch: rebind if present, else bind. Either way the singleton ends up as our
    // subclass, and the @postConstruct dial resolves it. Verified: isBound=true path.
    if (isBound(WebSocketConnectionSource)) {
        rebind(WebSocketConnectionSource).to(Source).inSingletonScope();
    } else {
        bind(WebSocketConnectionSource).to(Source).inSingletonScope();
    }
});
