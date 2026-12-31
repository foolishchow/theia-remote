# runtime demo — one server per machine, an authoritative starter, persistent data

Under protocol §9, **a runtime is always started by a server**. So `src/host.mjs` in this directory is
not a "runtime starter" but an **server starter**: it spawns `packages/launcher`'s
`bin/theia-remote-server`, and that server binds the TCP port itself and spawns its own private
runtime onto an internal socket. **A bare TCP runtime has no legal shape**, so the shells have no
second path either: the upstream of all three hosts (web, `host/electron`, `examples/gpui-webview`)
is always a server, and a shell only connects — it **never spawns**.

```text
node examples/backend/src/host.mjs                 # five edges (3001–3005)
# or: npm start
```

## Source layout

The starter is split into three responsibilities; to understand "how does it start", follow
`host.mjs`.

| File | Responsibility |
| --- | --- |
| `src/host.mjs` | **The startup main line**: resolve the install set → materialize one footprint per machine + write the server config + spawn the server → publish the manifest → forward signals. |
| `src/util.mjs` | **Reusable low-level actions**: read `manifest.json` / resolve the install set / unpack each machine's install tarball into `.unpacked/<id>/install/` (the marker is refreshed by the tarball's sha) / **seed the demo workspace** (`seedDemoWorkspace` copies the in-repo seed only when `<dataRoot>/<id>/workspace` is empty; then `ensureRepo` makes sure it is a git repository — `git init` plus one commit if there is no `.git`, idempotent. **The SCM face depends entirely on this step**: the git extension's 15 `scm/title` entries are all gated on `scmProvider == git`, so without a repository Source Control's `···` is an empty menu) / write the server's `server.yaml` (token + prefix = id). It **never touches `config/`** — settings belong to the server. |
| `src/config.mjs` | **Paths and data layout** (no topology constants left): `manifestFile()` (the manifest path, overridable with `THEIA_REMOTE_BACKENDS_FILE`), `FALLBACK_WORKSPACE` (the in-repo `../workspace-seed`, used when an entry omits `workspace`), `unpackedRoot()`/`dataRoot()` (footprint root / data root, data overridable by env), `distRoot()`. **The topology lives in `examples/backends.json`**; this file says *where* state goes. |

## Self-contained

A server starts from the **install tarball**
(`packages/theia/dist/theia-remote-server-<ver>-<platform>-<arch>.tar.gz`) and does not depend on the
build machine's `packages/theia`:

- The tarball is a complete install root: `bin/theia-remote-server` (the server) + `lib/backend/main.js`
  (the runtime it spawns) + `config/server.yaml` (the brand stamp plus the two runtime environment
  values `THEIA_APP_PROJECT_PATH` / `THEIA_DEFAULT_PLUGINS`) + `plugins/` (all builtin plugins) +
  `manifest.json`. The runtime's Node code is fully bundled (zero `Cannot find module`), and plugins load
  from inside the tarball.
- Each machine gets one visible directory, `examples/backend/.unpacked/<id>/install/`, where `<id>`
  is the address-derived key `slug(host)-port[-slug(pathname)]` — renaming a machine does not move
  its home, changing the address creates a new directory. The contents are the tarball unpacked
  verbatim; an `install.tar.sha256` marker records the tarball's sha, so a rebuilt tarball
  automatically unpacks the whole tree again while the same tarball is reused as-is. Copying that
  one directory is copying one machine.

- **`server.sha256` is verified after unpacking and before spawning.** The install root's own
  `manifest.json` provides `server.entry` and `server.sha256`; this script recomputes the hash over
  `bin/theia-remote-server` and compares. **A mismatch refuses to spawn** (non-zero exit, loud
  error, zero processes) — a replaced server binary cannot sneak through on the grounds that "the
  tarball's marker did not change", because the marker only knows tarball bytes, not what is on disk
  afterwards. This obligation belongs to the **operator**, not to a shell: under §9 a shell never
  spawns, so the check can only sit where spawning happens. Reference implementation:
  `verifyLauncherIntegrity` in `src/util.mjs`. `THEIA_REMOTE_DIST` points the deployment source at
  another dist (which is how the probes construct a tampered install tarball and prove this).

- **Logs are in three places, by speaker.** The server's own lines go to its own stdout (the operator
  prefixes them per line, `[edge:<name>]`, with the machine's label from the manifest). The runtime's
  lines never reach the console; they all land in `<dataDir>/<id>/logs/` (the `backend.logFile`
  default): `backend.log` is Theia's `ILogger` sink (the server passes `--log-file` through), and
  `backend.console.log` is the child's raw stdout/stderr (generated-entry progress lines,
  third-party warnings). Both rotate on each start (the previous file kept as `<name>.<iso>.old`), so
  a restart does not lose the previous run's record. The default `dataDir` is `.unpacked/`, so logs
  live in `examples/backend/.unpacked/<id>/logs/`.

## Server configuration and the manifest

- **Server configuration**: `.unpacked/<id>/server.yaml` is a copy of the install tarball's own
  `config/server.yaml` with exactly two values changed — `auth.token` (this machine's server
  credential) and `defaults.prefix` (this machine's home name under a shared data dir). The **brand
  stamp (the four identity keys) is preserved verbatim**, because consumer shells reconcile it
  against their own `manifest.json`. The configuration is written **outside** `install/`, so the
  install root stays pristine.
- **Credential carrier**: the token travels only in the configuration file — never in argv (`ps`
  leaks it), never in env (this starter does not read one).
- **The demo manifest is `examples/backends.json`**: one file explains how the demo plays — which
  machines exist, at which addresses, with which token, seeded from which directory. An entry is
  `{name, host, port, token, workspace?}`; `name` is the machine name (the shell's routing key, the
  menu label, the data directory name), `host` is **load-bearing** (one target is one remote
  address; a desktop host uses it to reach a remote machine rather than hardcoding loopback), and
  `token` is the server credential (plainly visible in the demo — visibility is the point: one server,
  one session, one credential). `prefix` is a legacy spelling of `name`; readers accept
  `entry.name ?? entry.prefix`, and both given and differing refuses that entry.
- **Who reads it**: the operator (`src/host.mjs`, which starts one server per entry) and the two
  reference hosts for this shape (`examples/web`'s `src/mapping.ts`, `examples/gpui-webview`'s relay
  looking up by port), plus the probes, which use it to run their own one-shot topologies.
  **The delivered desktop host `host/electron` does not read it**: it has exactly one
  configuration surface, `userData/backends.json`, and the operator **seeds** this manifest into it
  once (`host/electron/scripts/seed-fleet.mjs`), after which that file belongs to the app.
  **Nobody writes back to the demo manifest** — it is a human declaration, not runtime state.
  Changing a token and restarting rotates it; adding an entry adds a machine.

## The persistent data directory

The demo's entire runtime footprint sits in one visible directory inside the repo,
`examples/backend/.unpacked/`, with one subdirectory per server (machine), code and data side by side.
The topology is not here (it is `examples/backends.json`); `THEIA_REMOTE_UNPACKED_ROOT` and
`THEIA_REMOTE_DATA_DIR` move the footprint elsewhere, which is what the probes do:

```text
examples/backend/.unpacked/
├── machine-a/
│   ├── install/       ← the unpacked install root (bin/ · lib/backend/ · lib/webview/ ·
│   │                    plugins/ · config/server.yaml · manifest.json)
│   ├── install.tar.sha256 ← sha of the tarball this unpack corresponds to
│   ├── server.yaml    ← this machine's edge config (token + prefix; outside install/)
│   ├── config/        ← settings.json / workspace-storage / recent-workspaces /
│   │                    plugin state / logs — survives restarts
│   └── workspace/     ← the launch workspace (user files) — seeded once, persistent after
├── machine-b/ …
└── machine-e/ …
```

- **Config persists**: a stable, pid-free path, so Theia's state (settings, workspace storage, plugin
  state, logs) survives restarts. **`config/` has exactly one writer: the server**
  (`packages/launcher/src/home.ts`); the operator does not touch a single line — a second writer with
  a slightly different default set drifts from the server's and, running before the spawn,
  leaves every demo home with the stale seed. `settings.json` holds the machine defaults (trust
  pre-decided, plus `workspace.preserveWindow` for in-place switching — stock's `window.open`
  switching is silently ineffective in popup-blocking browser tabs and structurally ineffective in a
  wry webview, with no message either way; `preserveWindow` makes Open / Open Recent switch in place
  through hash + reload, which is VS Code's default behavior). The write policy is **write-once**:
  when the file is absent, write the defaults (trust + `preserveWindow` + theme + title template);
  when present, never touch it. Changing a default does not retroactively migrate existing homes —
  resetting means deleting that `settings.json` (or the whole machine directory).
- **Workspace persists**: it is copied from the in-repo seed `examples/backend/workspace-seed/`
  **only on the first run** (when the directory is empty) and **never overwritten** afterwards, so a
  user's edits survive restarts. An entry may name a different seed with `workspace`; omitting it
  means the in-repo seed.
- **Reset**: `rm -rf examples/backend/.unpacked` resets everything in one command (install, config,
  user workspace, manifest copy). "Persistent" means **across restarts**; the footprint is discarded
  with the checkout (it is gitignored — a fresh clone is a fresh demo).
- **A different data location**: `THEIA_REMOTE_DATA_DIR=/some/path node
  examples/backend/src/host.mjs` (the data half moves; `install/` still unpacks locally).

## The fixed demo topology

`machine-a :3001` … `machine-e :3005`. **The single declaration of the topology is
`examples/backends.json`** (`THEIA_REMOTE_BACKENDS_FILE` overrides the path); this directory only
consumes it and imports no topology constants. The gpui host's sidebar rotates across the five; the
web gateway's `src/mapping.ts` consumes every prefix in the manifest (the manifest is what keeps them
aligned — no shell imports this directory). Each server has its own port, credential, workspace and
config directory.

- **Each server carries its own token**: there is no global secret; shells inject the matching one per
  prefix.
- **The artifact holds no authorization gate, and must not**: the artifact only yields the slot; all
  criteria live at the server.
- **`THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}}` is set** (Theia's first-class same-origin
  webview mode): the webview iframe lands on the page's origin (plain `localhost`, inside every
  system proxy's default bypass), and the runtime's vhost regex becomes match-any-Host (so gpui's
  reqwest relay resetting `Host` no longer blocks webviews). `host.mjs` writes this as the default
  for the server environment (overridable by the same-named env var), and the artifact ui has
  silenced the resulting host-pattern dialog (`warnOnPotentiallyInsecureHostPattern: false` — the
  dialog only; the runtime's WARN log line is unchanged, and so is the origin-sharing risk of a
  same-origin webview). An operator setting the same-named env var can switch back to the vhost
  pattern for experiments; the probes start their own edges without it, so the default vhost shape's
  contract face is unaffected.
- **Logging**: every server output line (including what its spawned runtime emits) is stamped with the
  wall clock at pipe time (`[HH:MM:SS.mmm]`), so it aligns with a relay host's `wall=` anchors. Note
  that the runtime's argv now belongs to the server, so the old `THEIA_BACKEND_LOG_LEVEL=debug` knob
  that passed `--log-level` straight through is gone with that shape.

## Prerequisites

- `packages/theia` has been built (`make build`, or at least `make pack`), and `dist/` contains
  `manifest.json`, `frontend.tgz` and the delivery (install) tarball.
- The gpui shape additionally needs `examples/gpui-webview`'s dist.

SIGINT/SIGTERM are forwarded to each server, and each server takes its own runtime child with it (the
shell is a separate process and is unaffected). **Note**: edges do not exit when the starter exits —
the starter is not a supervisor. Ctrl+C forwards, but if the starter is `SIGKILL`ed, leftover edges
need manual cleanup (`pgrep -af 'bin/theia-remote-serve[r]'`).
