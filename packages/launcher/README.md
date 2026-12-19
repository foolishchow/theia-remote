# theia-remote-server — installable backend

The **installable** form of the theia-remote backend: a self-contained archive
you unpack anywhere and run with one command. It boots ONE Theia backend
behind a TCP EDGE owned by the launcher (the code-server shape, 此前): the launcher binds the user-facing `--hostname`/`--port`, spawns
the backend as a CHILD bound to an internal-only Unix domain socket
(`--socket-path`; win32: named pipe), and proxies every byte — WS upgrades
byte-transparent (head replayed verbatim, raw duplex splice, Host
as-arrived), plain HTTP minus hop-by-hop. The launcher's edge is this form's
AUTH point (see Auth below).
Theia shells (web/electron/gpui) connect to what it starts — this form ships
the **backend half only** (owner decision 2026-12-10: 先只 backend 分发).

`--socket-path` is carried by `patches/@theia/core+1.78.0.patch` (P-016; the
file name tracks the pinned Theia version): the Theia version line has no
socketPath upstream, so the repo root's `postinstall: patch-package` applies
the patch to `node_modules` and the artifact build inlines it — fresh clones
get it automatically. A Theia version bump makes patch-package report
"patch file name does not match the installed version" LOUDLY: the explicit
crossing point where the patch must be re-based (or the upstream
`--socket-path` PR has landed and the patch retires). Re-measured 2026-12-18
on 1.77 and 1.78: both hunks' target regions were still there, so the logic
transplanted verbatim and only the file name and context lines were
regenerated.

Runtime floor: `config/server.yaml`'s `backend.node.min` is a PRODUCT
promise, not a build-machine by-product. It is 24 — pinned explicitly in
`packages/theia/scripts/pack-dist.mjs` (`NODE_RUNTIME_FLOOR`), not derived
from whichever node ran the build. The launcher enforces it as a hard gate
before spawning anything (`node >= 24 required, found 22.x`). Measured
2026-12-18: the 1.78 artifact also boots and serves on node 22.23.3, but the
100 probe gates all run on node 24, so "it boots" is not "it was tested" —
lowering the floor requires a green 7/33/55 run on the lower node first.

Rebasing procedure: patch-package's own `makePatch` CAN generate here — the
root's workspaces were only a problem for the older procedure. What actually
works (used twice on 2026-12-18, for 1.77.0 and 1.78.0): edit the compiled
`node_modules/@theia/core/lib/node/backend-application.{js,d.ts}` directly,
then `npx patch-package @theia/core`. It writes
`patches/@theia+core+<version>.patch` (the scope is flattened into the file
name by newer patch-package versions); move it to
`patches/@theia/core+<version>.patch`, which is the layout this repo uses and
patch-package still reads. Verify by deleting `node_modules` and running
`npm install` — the log must say `@theia/core@<version> ✔`, and the patched
lines must be present in the reinstalled file.

Process model: launcher (edge) + backend (child) — the backend's exit code
propagates 1:1 (no zombie launcher for systemd), SIGINT/SIGTERM are forwarded
(Theia's own graceful shutdown runs), and a SIGKILLed launcher is covered by
`THEIA_PARENT_PID` (Theia's stock `checkParentAlive`, 5 s poll). Deliberately
NO restart policy — that is systemd/launchd's jurisdiction, not the
launcher's.

## Build (from the repo)

`packages/launcher` is a **workspace member**: its build dependencies
(`commander@12`, `esbuild`, `typescript`) come from the root `npm ci`, not from a
local `node_modules`. That is not a formality — until 2026-12-19 it was not a
member and its deps only existed on a developer machine; a fresh checkout built
the launcher against the root's `commander@5` and the bundle died at startup with
`showHelpAfterError is not a function`. The test is "builds after `npm ci`", not
"builds on this machine".

```sh
npm --prefix packages/launcher run build   # bundle the launcher (or: full chain below)
npm --prefix packages/launcher run typecheck  # tsc --noEmit, strict (the .ts sources' only check face — esbuild strips types without checking them)
npm --prefix packages/theia run build      # npm-level single shot: scaffold + both halves → launcher → pack-dist
make build                                 # make-level equivalent (pack split: pack-frontend / pack-backend / manifest)
```

This chain is `theia generate/copy + esbuild.mjs (both halves)` (the frontend/backend
bundles) →
`launcher/build.mjs` (bundles `commander`+`yaml` into a single
`launcher/bin/theia-remote-server.cjs`) → `scripts/pack-dist.mjs --half backend`
(stages `backend/ + plugins/ + bin/ + config/` and tars it; pair.json comes from the
`pack`/manifest step). It produces:

```
packages/theia/dist/theia-remote-server-<version>-<platform>.tar.gz
```

## Install + run (on a target machine)

Prereq: a `node` >= `backend.node.min` on PATH (**not bundled** — owner decision:
不捆 Node). No `npm install` needed — everything else is in the archive.

```sh
tar xzf theia-remote-server-0.0.1-darwin-arm64.tar.gz   # → ./bin backend plugins config ... (flat, no wrapper dir)
mkdir srv && tar xzf theia-remote-server-0.0.1-darwin-arm64.tar.gz -C srv   # or unpack into a dir
./srv/bin/theia-remote-server --port 3001               # boots one backend on :3001
```

The archive layout (the `<installRoot>`):

```
bin/theia-remote-server      bundled launcher (commander + yaml, zero node_modules)
config/server.yaml           default config (--config points elsewhere)
lib/backend/main.js          the backend bundle entry
lib/webview/…                webview static assets (Theia's hardcoded projectPath/lib/…)
plugins/<name>/...           builtin plugins (loaded via THEIA_DEFAULT_PLUGINS)
package.json, product.json   app-root files the backend bundle reads
```

The `lib/` layer is Theia's app-root convention, not decoration: the generated
backend main hardcodes `process.env.THEIA_APP_PROJECT_PATH =
path.resolve(__dirname, '..','..')` (unconditionally — it overrides env), so
projectPath = two levels up from the entry. A flat `backend/main.js` entry
would derive the *parent* of the install root and break every
projectPath-relative path (webview static root `<projectPath>/lib/webview/pre`
→ `/webview/*` 404s).

## Configure

Resolution per key: **CLI flag > config file > built-in default.**

```sh
./bin/theia-remote-server [--config <path>] [--port <n>] [--hostname <host>]
                          [--workspace <dir>] [--data-dir <dir>]
```

Boot order: the edge binds BEFORE the backend spawns, so port conflicts
(`EADDRINUSE`) die in milliseconds with exit 1. Requests arriving while the
backend is still booting park on its readiness promise — the boot window is
seamless (the backend reports its internal bind via Theia's own
electron-style IPC: the generated `main.js` does `process.send(addressInfo)`
when spawned with an ipc channel).

`config/server.yaml` (generated by pack-dist; edit freely):

```yaml
version: 0.0.1
platform: darwin-arm64
backend:
  entry: lib/backend/main.js
  node: { min: 22 }
  logFile: ""        # "" = <dataDir>/<prefix>/logs/backend.log · "off" = console only
defaults:
  hostname: 127.0.0.1
  port: 3000
  dataDir: ~/.local/share/theia-remote
  prefix: default
env:
  THEIA_APP_PROJECT_PATH: <installRoot>   # launcher replaces <installRoot> at runtime
  THEIA_DEFAULT_PLUGINS: "local-dir:./plugins/...,..."
```

- `backend.logFile` = where the backend's logs go. Default
  `<dataDir>/<prefix>/logs/`, next to the persistent home. Two files, because
  two mechanisms carry different lines:
  - **`backend.log`** — Theia's own sink (the launcher passes `--log-file`;
    ILogger lines only). Theia owns its lifecycle: truncate at start, previous
    file kept as `backend.log.<iso-time>.old`.
  - **`backend.console.log`** — the child's raw stdout/stderr (generated-entry
    progress lines, third-party warnings), rotated the same way by the launcher.
    It has to be a file: `--log-file` is a **tee** (Theia prints to the console
    *and* writes the file), so inheriting stdio would keep spraying the
    backend's lines into the edge's stream.

  Consequence, and the point of the whole thing: **the edge's console carries
  only the EDGE's own lines** — one process, one stream, no `[backend:…]`
  misattribution. `logFile: "off"` = no files at all (everything on the edge's
  console, the old behaviour).
- `defaults.hostname`/`defaults.port` address the EDGE (the child backend
  listens on an internal UDS — pid-scoped in the OS temp dir, unlinked on
  exit; it is never user-facing).
- The A-route origin allowlist (`--origin`) was RETIRED with the origin gate
  (P-015) — and the ARTIFACT-internal WS gate is VACANT PERMANENTLY (P-019:
  the judgment slot retired with the B-route, "vacant = the contract"). The
  installable form's own access control is the edge auth below.
- Persistent state lives under `<dataDir>/<prefix>/{config,workspace}` — survives
  restarts; the workspace is seeded once and never overwritten. `config/settings.json`
  is a machine seed (trust pre-decided + `workspace.preserveWindow: true` so the
  stock workspace-switch commands reload IN PLACE — their default `window.open`
  path is a silent no-op in popup-blocking browser tabs and in the desktop
  webview hosts): written when absent, migrated when it still matches an older
  seed, never clobbering a user-edited file.

## Auth

`server.yaml`:

```yaml
auth:
  token: <secret>     # e.g. `openssl rand -hex 32`; empty/absent = auth off
```

When set, EVERY request — plain HTTP and WS upgrade alike — must carry

```
Authorization: Bearer <secret>
```

or it is rejected 401 (`www-authenticate: Bearer`) before any dial to the
backend; a consumed credential is stripped from what gets forwarded (the
backend never sees it). No CLI flag / env var carries the token by design —
argv leaks via `ps`; the config file is the only secret carrier.

Who sends the header: the RELAY SHELLS (web gateway / electron / gpui) —
server-side processes that can set headers. The browser never connects to
this edge directly (a browser `new WebSocket()` cannot set headers, which is
exactly why protocol §9 裁定 2 puts the ONLY credential on the shell plane —
the browser-facing carrier family that used to exist for that reason was
RETIRED in P-019 with the artifact-side judgment slot). A relay shell
consuming an authed launcher injects the header on
its forwards — the web gateway does this today (`examples/web` `machine-a`
route: token injected on both planes, plus the boot-time brand check; see its
README).

> **2026-12-17 订正**:本条落地时(2026-12-13)token 由 env
> `THEIA_REMOTE_LAUNCHER_TOKEN` 承载,那个 env 已退役——现在**每个边缘的 token
> 来自 demo 清单**(`examples/backends.json` 的 `token` 字段,壳按前缀各取一把,
> `THEIA_REMOTE_BACKENDS_FILE` 可覆盖路径)。env 名只作历史记录;`machine-l`
> 这个旧路由名也随清单统一改名(`machine-a`…`machine-e`)。

### `GET /brand` (pre-auth)

The one endpoint served BEFORE any credential check — a consumer must be
able to check identity before wiring a session (and a fleet picker probes
without credentials). Answered by the edge itself, never dialed to the
backend:

```json
{"product":"theia-remote-server","version":"0.0.1","buildId":"<本次重铸的 buildId>","platform":"darwin-arm64","ready":true}
```

- `buildId` = the PAIR id, the same value the consuming shell's own
  pair.json carries (stamp: pack-dist writes it into `config/server.yaml`;
  single-platform dist: `pair.buildId`, merged release: your platform's
  `backends[].buildId`). Mismatch = refuse with a clear message — the §1a
  locked-buildId doctrine enforced at runtime, turning stale-cache /
  wrong-machine / mixed-fleet miswiring into an explicit error instead of
  silent RPC weirdness. `null` = unstamped install — treat as "brand check
  impossible", never as a match.
- `ready` = the spawned backend has reported its bind AT LEAST ONCE
  (ever-ready, not currently-alive — pick-a-machine probe surface).
- Brand is a MATCHING signal, orthogonal to `__from__` routing and token
  trust — not an auth mechanism: a hostile backend can claim any brand.
  The version disclosure this implies is accepted by design.

When auth is OFF and the edge binds a non-loopback hostname, the launcher
warns loudly at boot (an open IDE on the network). Loopback + auth off is
the local-dev default and stays silent.

## Known simplifications (declared, deferred)

- **WS auth is handshake-only** — a revoked/rotated token does not kill
  established connections (same posture as the protocol §8 frequency
  argument: reconnect covers it).
- **One token, no list** — revoking an individual principal means rotating
  for everyone. Direction: the §8 verifier-slot design (families:
  static / hmac / jwks) instantiated at this edge, designed together with
  the shell-side injection surface in the same window (see below).
- **No 401 audit line** in the launcher log yet; a fronting proxy's access
  log covers it meanwhile.
- **Plaintext transport** — the edge speaks plain HTTP. A non-loopback bind
  MUST be fronted by a TLS reverse proxy (caddy / nginx / oauth2-proxy);
  that hop is also where a user-facing OIDC login would live (deployment
  topology, zero product surface — the launcher stays a service-tier
  credential plane).

## Deferred: the consumer-surface window (demand-driven)

The FIRST consumer has landed (2026-12-13): the web gateway consumes a
launcher edge (`examples/web` `machine-a` route — named `machine-l` then) — all three items of the
window, wired on the shell's upstream-connection config face:

1. **Upstream URL** → the `edge` mapping form points at a launcher edge
   instead of a plain TCP backend (same route-and-forward mechanics).
2. **Token injection** — `Authorization: Bearer …` on plain HTTP and on the
   WS head replay when the launcher's auth is on (one deliberately injected
   header — the mirror of the edge's consume-and-strip, same
   declared-mutation comment). Token never in argv / repo literals — it comes
   from the manifest entry (`examples/backends.json`; the env
   `THEIA_REMOTE_LAUNCHER_TOKEN` named here at landing time is retired).
3. **Brand check** — at boot, before listening: `GET /brand` vs the
   shell's own pair.json (`backends[].buildId`; in a single-platform dist
   that is also `pair.buildId` — the merged-release aggregate `pair.buildId`
   is a release-level identity, not per-machine, never compared). Mismatch
   = the prefix is refused (502, both planes) with a clear message — the
   §1a locked-buildId doctrine at runtime. Unreachable edge / unstamped
   install / unbranded dist = "check impossible" → warn and keep (never
   synthesized as a match). Probed end-to-end by the web demo's G9 family
   (install-tar boot → pre-auth brand → token'd REST/WS → mismatch refused).

(Brand is a MATCHING signal, orthogonal to `__from__` routing and token
trust — not an auth mechanism: a hostile backend can claim any brand.)

Remaining consumers on the same window: the desktop hosts (electron/gpui).
Both are now edge consumers (§9 余量 ②): they hold the per-machine token and
inject `Authorization: Bearer`, and they brand-check the edge at boot.

The protocol's judgment plane lives HERE, not in the artifact (P-019 retired
the artifact-side verifier slot — `THEIA_REMOTE_AUTH` and the static family
are gone; a backend is edge-spawned on `--socket-path` and judges nothing).
The edge's own Bearer check is the only judge on this road. Instantiating
richer families (hmac with exp + host binding / jwks / introspection) AT THIS
EDGE remains the open item — a different plane from the artifact, which has
no plane at all.

## Disciplines

- The host-assembly path (`dist/backend-<platform>.tar.gz` + `pair.json`,
  consumed by the repo's relay shells/probes) is **unchanged** by the install
  form — pack-dist excludes `bin/`+`config/` from it, so its bytes and the
  `buildId` stay stable. The install tar is an ADDITIONAL artifact.
- Launcher bundle is deterministic (no timestamps) and `launcher/bin/` is
  gitignored (rebuilt by the build chain, like `lib/`).
- Launcher source lives in `src/`: `cli.ts` (main line — commander surface,
  boot gates, edge/spawn orchestration) + `config.ts` (the server.yaml
  contract + the CLI > file > default resolution chain) + `home.ts` (the
  persistent home) + `spawn.ts` (backend lifecycle — IPC readiness, signal
  forward, exit propagation) + `proxy.ts` (the TCP edge); esbuild inlines the
  imports, so the artifact stays one self-contained file.
- The edge's wire discipline is MIRRORED from examples/web's `relay.ts` (the
  repo's proven gateway relay — WS head replay + raw duplex splice with
  backpressure, HTTP minus hop-by-hop). Inlined, not imported: the launcher
  must stay a self-contained bundle, and the copy deliberately does NOT flow
  back to the example (the example is the zero-promise demo face; this is the
  production face).
