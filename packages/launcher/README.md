# theia-remote-server — the installable server

The **installable** form of the runtime: a self-contained archive you unpack anywhere and start with
one command. It runs **one** Theia runtime behind a TCP **server** owned by the server: the server
binds the user-facing `--hostname`/`--port`, spawns the runtime as a **child** bound to an
internal-only socket (`--socket-path`; a named pipe on Windows), and proxies every byte — WebSocket
upgrades byte-transparently (head replayed verbatim, raw duplex splice, `Host` as arrived), plain
HTTP minus hop-by-hop headers.

The server is this form's **authentication point** (see Auth). Hosts connect to what it
starts; the archive ships the **runtime half only**.

`--socket-path` comes from `patches/@theia/core+<version>.patch`: the Theia version line has no
socket-path flag upstream, so the root `postinstall` runs `patch-package` against `node_modules` and
the artifact build inlines the result — a fresh clone gets it automatically. A Theia version bump
makes patch-package fail loudly ("patch file name does not match the installed version"), which is
the explicit crossing point where the patch must be re-based (or retired, if upstream has landed it).

**Rebasing the patch** (this procedure was used for both 1.77 and 1.78): edit the compiled
`node_modules/@theia/core/lib/node/backend-application.{js,d.ts}` directly, then run
`npx patch-package @theia/core`. It writes `patches/@theia+core+<version>.patch` (newer patch-package
versions flatten the scope into the file name); move it to `patches/@theia/core+<version>.patch`,
which is the layout this repo uses and patch-package still reads. Verify by deleting `node_modules`
and running `npm install`: the log must say `@theia/core@<version> ✔`, and the patched lines must be
present in the reinstalled file.

**Runtime floor.** `backend.node.min` in `config/server.yaml` is a **product promise**, not a
by-product of the build machine. It is 24, pinned in `scripts/identity.mjs` (`NODE_RUNTIME_FLOOR`) rather than derived from
whichever node ran the build. The server enforces
it as a hard gate before spawning anything (`node >= 24 required, found 22.x`). The 1.78 artifact
does start and serve on Node 22 — but all 100 probe gates ran on Node 24, so "it starts" is not "it
was tested". Lowering the floor requires a green probe run on the lower Node first.

**Process model**: server + runtime (child). The runtime's exit code propagates 1:1 (no
zombie server under systemd), `SIGINT`/`SIGTERM` are forwarded so Theia's own graceful shutdown
runs, and a `SIGKILL`ed server is covered by `THEIA_PARENT_PID` (Theia's stock parent-alive check,
5 s poll). There is deliberately **no restart policy** — that is systemd's or launchd's jurisdiction.

## Build

`packages/launcher` is a **workspace member**: its build dependencies (`commander@12`, `esbuild`,
`typescript`) come from the root `npm ci`, not from a local `node_modules`. The test is "builds after
`npm ci`", not "builds on this machine".

```sh
npm --prefix packages/launcher run build       # bundle the launcher
npm --prefix packages/launcher run typecheck   # tsc --noEmit, strict — the only check on the .ts
                                               # sources (esbuild strips types without checking)
make build                                     # the whole chain
```

The chain is `theia generate/copy` + `esbuild.mjs` (both halves) → `launcher/build.mjs` (bundles
`commander` and `yaml` into a single `launcher/bin/theia-remote-server.cjs`) →
`scripts/pack-dist.mjs --half backend` (stages `lib/backend/`, `lib/webview/`, `plugins/`, `bin/`,
`config/` and tars them; `manifest.json` comes from the manifest step). It produces:

```
packages/theia/dist/theia-remote-server-<code>-<platform>-<arch>.tar.gz
```

## Acquiring a release

A release is addressed by **its code**, not by a version number. `b1-570387d563fb` is the identity of
one set of artifact sources; the tag, the tarball names and the `/brand` stamp are all that same
string, so **a URL is derived from a code and never looked up**. A human-readable version (`0.0.3`)
exists, but only as a label: it appears in the release title and in the index, and it is never
compared, never part of `manifest.json`, never part of an asset name. Bumping it does move the code — the
server's `package.json` ships inside the archive — but the label decides nothing.

Four inputs, decreasing authority, one destination (`code` + `manifest.json` + one tarball):

| Input | Meaning |
| --- | --- |
| `--manifest <path>` | an authoritative `manifest.json`, read as-is: no network, no index. Copied out of a host bundle or a previous install. The only fully offline path. |
| `--version <X.Y.Z>` | a human label, resolved through the index to a code, then identical to `--code`. An unknown label is refused with the list of labels that exist — never a silent fallback to the default. |
| `--code <code>` | the tag itself: `<source>/<code>/manifest.json`, derived. |
| *(none)* | the index's `current`. |

The default exists because on day zero there is no code to pass — a code comes from a server that is
not installed yet. It resolves one index hop and then follows exactly the `--code` path, so a default
install and a pinned install produce the same tree, file for file. Two things keep it honest: the
resolved code and its keys are printed **before** anything is downloaded, and a default that crosses
a generation boundary stops (`b1-…` installed, `b2-…` resolved) instead of upgrading through a hard
break.

### The index

`index.json` lives on its own branch and is readable straight from
`raw.githubusercontent.com/<repo>/index/index.json` — no authentication, no API rate limit, cacheable
by any CDN or mirror. It answers **"which release is the default"** and **"which code is 0.0.3"**. It
never answers "where is this code's tarball": that stays derivable, which is why a consumer holding a
code never needs the index at all.

```json
{ "schemaVersion": 1,
  "current": "b1-570387d563fb",
  "releases": [
    { "version": null, "code": "b1-570387d563fb", "date": "2026-12-21", "generation": 1,
      "platforms": ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"] },
    { "version": "0.0.2", "code": "v0.0.2", "date": "2026-12-21", "generation": 0, "legacy": true }
  ] }
```

- **Pointers only.** No tarball names, no sizes, no digests: a second copy of a fact is a second fact.
- `current` is what a default install takes. `legacy: true` marks a release from before the keys
  existed — it has no code, so it can never be paired with, and neither a default nor a label may
  select it. `version: null` means "published before labels existed".
- Four rules keep it from drifting: it is **derived** from the published release face (nobody edits it
  by hand), it has **one writer** (the job that publishes), it is written **after** the release
  exists, and it is **append-only** — dropping an entry would turn "roll back to the old code" into
  "the old code does not exist".
- **It is never a source of `sha256`.** The index is unsigned, exactly like `manifest.json`, so the only
  protection is transport plus an immutable release face; digests come from the manifest.

### The steps

```
code     = --manifest? <file> : (--code | index[--version] | index.current)
manifest = GET <source>/<code>/manifest.json       # tag == code: derived, not looked up
assert manifest.schemaVersion in {5}           # family: manifest
assert three keys present                      # family: pairing
entry    = manifest.servers[] for this uname  # family: manifest when absent
tar      = GET <source>/<code>/<entry.tar>
assert sha256(tar) == entry.sha256             # family: integrity
unpack into <root>.new-<code>
assert the archive's own brand stamp (config/server.yaml `code:`) == code   # family: pairing
assert sha256(<root>.new/bin/theia-remote-server) == manifest.server.sha256
rename into place; keep one <root>.old-<code>  # rollback = install the old code again
```

Two assertions, two questions, deliberately not merged: **can I parse this manifest at all**
(`schemaVersion` is a whitelist and fails closed) and **can this pair be judged** (three keys present,
three of them equal). Merged into one check, a whitelist could impersonate a pairing decision.

The archive is also asked to identify itself: its `config/server.yaml` carries the same three keys as
`/brand`, so a release whose download and digest are both fine but which was built from a different
tree is caught before it is moved into place. A digest proves the bytes arrived; the stamp proves they
are the bytes that were promised.

| Family | Trigger | What a consumer does |
| --- | --- | --- |
| `manifest` | unknown `schemaVersion`, missing field, no entry for this platform, wrong index shape | refuse, write nothing |
| `pairing` | a key is missing (an artifact from before the keys), the two compared keys disagree, or the archive's own stamp names another code | refuse, write nothing, point at the migration section of the protocol |
| `integrity` | tarball digest mismatch, unpack failure, `server.sha256` mismatch | refuse, delete the temporary directory |
| `unreachable` | connection failure, timeout, 404, an index that lags the newest release | refuse, retryable, name the URL |

An install is idempotent in the same sense the archive is flat: the target `code` is compared with the
installed one, and the same code means **zero change** — nothing downloaded, no config touched, no
service restarted. Upgrade and rollback are the same verb with a different code; there is no
`upgrade` subcommand, and a single server never holds two versions at once.

**Status.** The one-command installer that implements this contract is `install.sh`, shipped as a
release asset next to the tarballs, and listed in the release's `SHA256SUMS.txt` like everything else.
It sits outside the identity face, so a re-ship of the same `code` may carry a newer installer while
the artifacts stay byte-identical.

```sh
curl -fSLO <source>/<code>/install.sh && sh install.sh --code b1-570387d563fb --port 3001
```

Releases published before the installer existed (`b1-570387d563fb` among them) do not carry it; on
those, acquire by hand — the code is the tag, so the tarball URL is
`<source>/<code>/theia-remote-server-<code>-<platform>-<arch>.tar.gz` — and unpack as shown below.

## Install and run

Prerequisite: a `node` >= `backend.node.min` on `PATH`. **Node is not bundled.** Nothing else is
needed — there is no `npm install` step.

```sh
mkdir srv && tar xzf theia-remote-server-b1-570387d563fb-linux-x64.tar.gz -C srv
./srv/bin/theia-remote-server --port 3001     # one backend behind one edge on :3001
```

The archive layout (`<installRoot>`, flat — no wrapper directory):

```
bin/theia-remote-server      the bundled launcher (commander + yaml, zero node_modules)
config/server.yaml           default configuration (--config points elsewhere)
lib/backend/main.js          the backend bundle entry
lib/webview/…                webview static assets
plugins/<name>/…             builtin plugins (loaded through THEIA_DEFAULT_PLUGINS)
package.json, product.json   app-root files the backend bundle reads
```

The `lib/` layer is Theia's app-root convention, not decoration: the generated runtime entry
hardcodes `process.env.THEIA_APP_PROJECT_PATH = path.resolve(__dirname, '..','..')`
(unconditionally — it overrides the environment), so `projectPath` is two levels above the entry. A
flat `backend/main.js` entry would derive the *parent* of the install root and break every
`projectPath`-relative path (the webview static root is `<projectPath>/lib/webview/pre`, so
`/webview/*` would 404).

Keeping it running is the service manager's job, not the server's: there is no restart policy here
on purpose. `sh install.sh --service systemd|launchd` writes the unit and waits until `/brand` reports
**`ready:true` for this `code`** before it calls the service up — a systemd user unit needs
`loginctl enable-linger $USER` or the server stops when you log out, and the installer says so when it
notices.

Both halves of that sentence are load-bearing on an upgrade. `systemctl enable --now` is a no-op for
a unit that is **already active**, so a tree replaced under a running service would leave the old
process answering `/brand`; the installer therefore checks `is-active` first and issues an explicit
`restart` whenever it actually replaced the tree (a re-run with the same code and config restarts
nothing). And `ready:true` alone would accept that stale server — it is true for the build being
replaced — so the wait also requires the `code` to match, and a mismatch is a refusal that names both
values rather than a success.

## Configure

Resolution per key: **CLI flag > config file > built-in default**.

```sh
./bin/theia-remote-server [--config <path>] [--port <n>] [--hostname <host>]
                          [--workspace <dir>] [--data-dir <dir>]
```

Boot order: the server binds **before** the runtime spawns, so a port conflict (`EADDRINUSE`) dies in
milliseconds with exit 1. Requests arriving while the runtime is still booting wait on its readiness
promise, so the boot window is seamless — the runtime reports its internal bind over Theia's own
electron-style IPC channel (`process.send(addressInfo)`).

`config/server.yaml` is generated by the packer; edit it freely:

```yaml
platform: linux-x64
identityVersion: 1      # rule generation; `code`'s prefix carries the same number
deps: b2-…              # the declared dependency set (Theia + plugins + node floor)
servercore: b2-…          # the wire surface this edge offers a frontend (see src/wire.ts)
code: b2-…              # the implementation — also the release tag and the asset name

backend:
  entry: lib/backend/main.js
  node:
    min: 24
  logFile: ""           # "" = <dataDir>/<prefix>/logs/backend.log · "off" = console only

defaults:
  hostname: 127.0.0.1
  port: 3000
  dataDir: ~/.local/share/theia-remote
  prefix: default

auth:
  token: ""             # e.g. `openssl rand -hex 32`; empty = no auth

env:
  THEIA_APP_PROJECT_PATH: <installRoot>   # the launcher replaces this at runtime
  THEIA_DEFAULT_PLUGINS: "local-dir:./plugins/…,…"
```

- `backend.logFile` — where the runtime's output goes. The default is
  `<dataDir>/<prefix>/logs/`, next to the persistent home. There are two files because two
  mechanisms carry different lines:
  - **`backend.log`** — Theia's own sink (the server passes `--log-file`; `ILogger` lines only).
    Theia owns its lifecycle: truncated at start, the previous file kept as
    `backend.log.<iso-time>.old`.
  - **`backend.console.log`** — the child's raw stdout/stderr (generated-entry progress lines,
    third-party warnings), rotated the same way by the server. It has to be a file because
    `--log-file` is a **tee** (Theia prints to the console *and* writes the file), so inheriting
    stdio would keep spraying runtime lines into the server's stream.

  The point of the whole arrangement: **the server's console carries only the server's own lines** — one
  process, one stream, no `[backend:…]` misattribution. `logFile: "off"` means no files at all.
- `defaults.hostname` / `defaults.port` address the **server**. The child runtime listens on an
  internal socket (pid-scoped in the OS temporary directory, unlinked on exit) and is never
  user-facing.
- Persistent state lives under `<dataDir>/<prefix>/{config,workspace}` and survives restarts; the
  workspace is seeded once and never overwritten. `config/settings.json` is a machine seed (trust
  pre-decided, plus `workspace.preserveWindow: true` so the stock workspace-switch commands reload in
  place — their default `window.open` path is a silent no-op in popup-blocking browser tabs and in
  the desktop webview hosts): written when absent, migrated while it still matches an older seed,
  never clobbering a user-edited file.

## Auth

```yaml
auth:
  token: <secret>     # e.g. `openssl rand -hex 32`; empty or absent = auth off
```

When set, **every** request — plain HTTP and WebSocket upgrade alike — must carry

```
Authorization: Bearer <secret>
```

or it is rejected with 401 (`www-authenticate: Bearer`) before any dial to the runtime. A consumed
credential is stripped from what gets forwarded, so the runtime never sees it. No CLI flag and no
environment variable carries the token by design: argv leaks through `ps`, so the config file is the
only secret carrier.

Who sends the header: the **relay hosts** (web gateway, desktop main process) — server-side processes
that can set headers. A browser never connects to this server directly, because a browser's
`new WebSocket()` cannot set request headers; that is exactly why the protocol puts the only
credential on the host-side plane. A host consuming an authenticated server injects the header on
its forwards; the demo fleet's tokens live in `examples/backends.json` (one per machine), and the
reference hosts inject them on both planes.

### `GET /brand` (pre-auth)

The one endpoint served **before** any credential check, because a consumer must be able to check
identity before wiring a session (and a machine picker probes without credentials). It is answered by
the server itself and never dialed through to the runtime:

```json
{"product":"theia-remote-server","platform":"linux-x64","identityVersion":1,
 "deps":"b2-…","servercore":"b2-…","code":"b2-…","ready":true}
```

- the three keys — the pair identity, derived from source by `scripts/identity.mjs` and stamped into
  `config/server.yaml` by the packer. A consumer compares `deps` / `servercore` and ignores
  `code` (§1a wide pairing), so a mismatch means wrong machine, stale cache or a mixed fleet, and it
  refuses with a clear message instead of misbehaving silently. `null` means an unstamped install:
  treat it as "check impossible" — an absent key is unjudgeable, never a match.
- `ready` — the spawned runtime has reported its bind **at least once** (ever-ready, not
  currently-alive; this is what a machine picker probes).
- Brand is a **matching** signal, orthogonal to `__from__` routing and token trust. It is not
  authentication: a hostile server can claim any brand. The version disclosure it implies is
  accepted by design.

When auth is **off** and the server binds a non-loopback hostname, the server warns loudly at boot —
that is an open IDE on the network. Loopback with auth off is the local-development default and stays
silent.

## Known simplifications

- **WebSocket auth is handshake-only** — revoking or rotating a token does not kill established
  connections (reconnecting covers it).
- **One token, no list** — revoking one principal means rotating for everyone.
- **No 401 audit line** in the server log yet; a fronting proxy's access log covers it meanwhile.
- **Plaintext transport** — the server speaks plain HTTP. A non-loopback bind must be fronted by a TLS
  reverse proxy (caddy, nginx, oauth2-proxy), which is also where a user-facing OIDC login belongs.
  The server stays a service-tier credential plane.

## Disciplines

- The packer produces **one tarball per platform**: the install tarball, which carries the runtime
  half plus `bin/` and `config/`. There is no second "runtime tarball" — it was the install tarball
  minus those two directories, so shipping both shipped the same bytes twice, and nothing consumed it
  once hosts stopped unpacking backends. `manifest.json`'s `servers[].tar` points at the install
  tarball, so the manifest fingerprints the file an operator actually downloads.
- The server bundle is deterministic (no timestamps), and `launcher/bin/` is gitignored — rebuilt
  by the chain, like `lib/`.
- Sources live in `src/`: `cli.ts` (the commander surface, boot gates, server/spawn orchestration),
  `config.ts` (the `server.yaml` contract and the CLI > file > default chain), `home.ts` (the
  persistent home), `spawn.ts` (runtime lifecycle: IPC readiness, signal forwarding, exit
  propagation), `proxy.ts` (the TCP server). esbuild inlines the imports, so the artifact stays one
  self-contained file.
- The server's wire discipline mirrors `examples/web`'s relay (WebSocket head replay plus raw duplex
  splice with backpressure, HTTP minus hop-by-hop headers). It is inlined rather than imported
  because the server must remain a self-contained bundle — and the copy deliberately does not flow
  back into the example: the example is the zero-promise demo, this is the production face.
