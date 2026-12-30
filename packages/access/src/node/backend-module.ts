// theia-remote backend module — the JUDGMENT SLOT, left VACANT (topology enablement).
//
// PACKAGE NORTH STAR (P-018 §9, owner 2026-12-14): `packages/access` is a
// TRANSPORT-MECHANISM package — the frontend carries the `__from__` route
// signal, and the backend yields the judgment slot. **Judgment does not belong
// in this package**: the protocol puts it on the shell-side plane (the edge),
// and an artifact that re-installs a judge contradicts the topology it exists
// to serve. The B-route credential plane that briefly lived here (P-017's
// `ws-token-validator.ts` + the frontend delivery/carrying halves) was retired
// for exactly that reason — see protocol §9 余量 ③.
//
// Why unbind the WHOLE symbol (guard-proven, and NOT auth):
//   `WsRequestValidatorContribution` is a MULTI-contribution. `backend-hosting-module` binds
//   THREE stock contributions to it — `WsOriginValidator`, the cookie contribution
//   (`BrowserConnectionTokenBackendContribution`, the "cookie lock" ①) and `PluginApiContribution`.
//   inversify has no "unbind just one of several bindings for an id", so the clean swap is
//   to unbind ALL bindings on the symbol. In a separated-frontend form the first two misfire
//   by construction (the page origin is not the backend's, and the browser-connection-token
//   handshake cannot complete across the split), so the artifact must not run them at all.
//   (The cookie contribution's separate `BackendApplicationContribution` binding only runs its
//   cookie-issuing express middleware on HTTP — it does NOT reject WS upgrades — so we leave it;
//   the WS gate is decided solely by the symbol's contributions.)
//
// WHAT JUSTIFIES "NOTHING JUDGES" (§9 裁定 1): the backend is spawned by an edge
// and listens ONLY on an internal socket (`--socket-path`) — it binds no TCP
// port, so there is no second road to it. The edge holds the session's single
// credential and authenticates every request (HTTP + WS) before anything
// reaches this process. A bare-TCP backend has no legal deployment form, which
// is why "the artifact checks nothing" is not a hole but the consequence of the
// topology. Defense in depth would need a second road; here there is none, so
// an artifact-side judge is pure duplication — and a maintenance liability that
// travels with every rebuild of the pair.
//
// LOAD ORDER MATTERS: `backend-hosting-module` (which registers the origin+cookie bindings) must
// load BEFORE this module (which unbinds them). The theia generator emits backend modules after
// `backend-hosting-module` in `src-gen/backend/server.js`, so this holds.

import { ContainerModule } from 'inversify';
import { WsRequestValidatorContribution } from '@theia/core/lib/node/ws-request-validators';

export default new ContainerModule((_bind, unbind) => {
    // Judgment slot: vacant by construction. Zero contributions bound → the
    // manager's allowWsUpgrade resolves true for every upgrade
    // (@theia/core ws-request-validators.js: empty Promise.all → allow).
    unbind(WsRequestValidatorContribution);
});
