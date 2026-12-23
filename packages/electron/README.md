# theia-remote-electron — the desktop host

**A local frontend with remote backends.** This is the deliverable desktop app (Windows and macOS
installers), not a demo, so it lives in `packages/` and sits outside the identity face — the artifact
pair is host-independent. The window runs the **frontend locally** (the shell serves it itself) and
relays the data plane byte-for-byte to a **remote edge**. The shell owns desktop process lifetime
and **never spawns anything**.

**The upstream is a list, not an address.** This product *is* "local frontend + remote backend"; a
single fixed `localhost` upstream would just be Theia's stock Electron app with one extra process
boundary. So the upstream comes from a registry of machines (`host:port` plus token), and the user
picks one from a **separate server-list window** or the native `Servers` menu. Switching means
**serial exclusivity**: the pipe is established to that target, the page reloads, and the previous
session ends — the old remote is untouched (the shell neither spawns nor kills remote sessions).

**Machines are resources; windows are viewers.** Two verbs with disjoint semantics: `Switch To ▸`
turns **this window** into another machine (the document is replaced, the window count stays),
`Open in New Window ▸` opens **another window** for another machine (count + 1, existing documents
untouched). **One machine has at most one window**: two documents with the same uid share
`localStorage` and the workbench layout is last-write-wins, so a machine already displayed elsewhere
focuses that window from either entry point instead of duplicating the view. Both submenus share one
grey-out rule: **the machine the focused window is showing is always grey** ("you are here" is a
state, not an action; the radio dot only marks the position in `Switch To ▸`). The menu bar is a
process-level single value, so it follows **the most recently active IDE window** (each window
caches its own page menu half); a second window cascades +28 px so it never lands on top of the
first.

**Closing a window closes that viewer** — the machine, the edge and `current` are all unaffected
(close = disconnect; clicking the list row reopens). The entry point is the title bar's X. The
`Servers` menu deliberately has **no per-machine entries**; per-machine editing lives on each row's
✎. There is a host-side `session:close` verb for the list window and the test harness, and it is not
a menu item. A page calling `window.close()` on itself does not work: Chromium silently ignores it
when the page has no opener and more than one navigation entry.

**The server list is host chrome, not an HTTP surface** — `session.html` + `session-preload.js`, a
`file://` document driven over IPC. It is its own top-level window (380×520, ordinary title bar).
The Theia window belongs to the artifact exclusively; there is no host column in it. One row per
machine (name + address, active highlight, inline ✎ edit, click to switch), with `+` at the bottom
to add. **Zero machines = the list window's empty state** (onboarding: the only shape that opens it
by default, with no Theia window and no service surface). Window semantics: **starting with a
session opens only the Theia window** — the list is on demand (menu `Open Server List` / ⌘⇧L / dock
activation); closing the Theia window disconnects; **closing everything does not quit** (on macOS
the menu bar and dock stay alive and dock activation restores the startup default — a Theia window
when there is a session, the list window when there are no machines; Linux still quits).

Main-process modules are grouped **by whom they serve** (the fact that something crosses a boundary
does not decide ownership, hence no `bridge/`):

- `src/main/servers/` — **host chrome** (consumer: a user facing a fleet): the machine list
  (`targets.ts`), persistence (`config.ts`), `machine.ts`, `form.ts`, the list window
  (`list-window.ts`), the form window (`modify-window.ts`), the menu bar's single writer
  (`menu.ts`), and `ipc.ts` for `session:*` / `form:*`.
- `src/main/theia/` — **the artifact session face** (consumer: the page): assembly (`assembly.ts`),
  `static.ts`, the vhost service (`vhost.ts`), brand (`brand.ts`), the page-menu dialect (`menu.ts`),
  the artifact page channel (`theia-host-ipc`) plus the native context menu (`ipc.ts`), the byte
  relay (`ipc-transport.ts`), and the pane and Theia window (`window.ts` — the window registry is a
  `Map<composite id, TheiaWindow>`; the identity is deliberately **not** `webContentsId`, because a
  switch replaces the document, and each window holds a `TheiaPane{url,session}` with
  `theiaWindowOf(wcId)` as the only ownership test).
- `src/main/shared/` — **nouns and mechanisms both consume** (`target.ts` as the single machine
  model, `view-window.ts` as the three-window scaffold, `log.ts`).

`main.ts` is the only file importing both faces — the composition root, where cross-face calls (the
page pushes a menu → the host menu bar takes over; page navigation starts → the menu bar is cleared)
are wired with callbacks. The layering is machine-checked: `make check-electron-layers` fails if
either face imports the other.

**The document never navigates.** Clicks travel over IPC and highlights are repainted from state
pushed back by the main process, so the "white frame mid-navigation" and "blank page left behind by
an exception" failure classes do not exist. It is also naturally a different origin from the
artifact (no shared `localStorage` / Cache API). Each machine gets its own origin,
`http://<uid>.localhost/`, answered by a session-level `http` intercept (static hits served
directly, the asset surface reverse-proxied with the bearer injected by the main process, RPC
carried over the IPC byte duplex). The shell opens **no TCP listener at all**: origins are
distinguished by hostname, not by port, and per-machine `localStorage`/IndexedDB isolation follows
from the origin. **Switching creates a new document**: the old Theia viewport is destroyed and
rebuilt (the old session's pipe dies with the renderer) rather than reloaded — Theia writes the
workspace into the URL hash, so a reload would carry the *old* machine's workspace path to the new
one.

**The RPC plane is an IPC byte duplex.** The artifact's socket.io dialing does not leave the page's
network stack. `theia-preload.js` exposes `window.__theiaHostTransport` over `contextBridge`
(v1: `open`/`send`/`close` plus `data`/`closed` events — it must exist before page scripts, hence a
preload rather than the document-start injection the capability channel uses). The artifact side
(`packages/access`'s `ipc-connection-source.ts`) consumes it when declared, replacing the engine.io
transport: only the bottom-most socket changes — EIO, `INITIAL_CONNECT` and `frontendId` are all
stock code, with zero protocol-stack changes. Undeclared means the stock TCP WebSocket, which is
what the web and gpui shapes and any page without the preload still use. The main process's
`theia/ipc-transport.ts` is a dumb byte relay: it fixes the session identity at `open`, injects
`Authorization: Bearer` by rewriting the handshake headers (**credentials stay in the host, the
renderer holds none**), and then forwards bytes both ways. The edge sees an ordinary socket.io over
WebSocket — the wire is unchanged. The TCP upgrade path stays wired as a fallback. A switch closes
the old channel (`renderer gone`, with byte accounting) and the new page opens a new one. The
protocol face is §10 of the [protocol doc](../../docs/theia-remote-transport-protocol.md).

**The window has no native title bar** (`titleBarStyle: 'hiddenInset'`), so the drag surface is the
artifact's own titlebar, declared through the capability channel: the host declares
`windowDrag: 'v1'` in `__theiaHostCapabilities` (in `main.ts`, the same channel and mechanism as
`ctxmenu` / `menubar`), and the artifact's
`packages/access/src/browser/host/host-window-drag.ts` marks the shell's top panel (via the typed
`app.shell.topPanel`, not a CSS selector) as `-webkit-app-region: drag`. With the menu moved to the
native menu bar, the top panel *is* that empty themed title strip. **The host declares, it does not
inject CSS.** Theia itself expects this division: `bundle.css` gives `.quick-input-widget` a
`no-drag` exit but never adds `drag`. The list window has an ordinary title bar, so the old drag CSS
from the sidebar era is gone; the drag surface is only the Theia window's top panel. Under a hidden
title bar on macOS, `-webkit-app-region` is the only drag mechanism (`titleBarOverlay` only supplies
CSS environment variables). Evidence: probe G2.23; the web shape does not declare it, so it gets
stock behavior (G11.7).

Two things live **inside** that strip, and both are artifact-side layout decisions (unconditional,
host-independent, not driven by the capability channel): ① a **centered title** whose text is
`WindowTitleService.title` (the `window.title` template) plus the machine name the host declares per
window (`title: {version:1,label}`, a pure label; the template preference that merges it is
`window.titleMachineName`, defaulting to the machine name last, with `""` turning it off); when the
middle is occupied it follows inline. Implementation:
`packages/access/src/browser/host/title-bar.ts`. ② an **Outline section in the Explorer** — the
outline is mounted into the Explorer container the way stock composes OPEN EDITORS.
Implementation: `packages/access/src/browser/host/explorer-outline.ts`. A stored layout from an
older profile restores the outline to the right panel once (closing that tab returns to the new
layout). Window buttons are not part of these faces: the macOS traffic lights are unchanged.

## Run

Headless machines need `xvfb`; a desktop with a GUI runs it directly.

```sh
npx tsc -p packages/electron/tsconfig.json
node packages/electron/scripts/copy-dist.mjs    # copy the shell's slim face into dist/
                                                # (pair.json + frontend.tgz) — re-run after every rebuild
node examples/backend/src/host.mjs &            # deployer: start the edges and write the manifest
node packages/electron/scripts/seed-fleet.mjs examples/backends.json --user-data-dir="$PWD/.electron-demo"
                                                # deployer: seed that fleet into this profile once
xvfb-run -a npx electron packages/electron --no-sandbox --user-data-dir="$PWD/.electron-demo"
```

Prerequisite: the artifact pair and the full plugin set (the same build commands as
`examples/web`). Without `--user-data-dir` the app uses the real `userData` directory; seeding
correspondingly drops the flag:

```sh
npm --prefix packages/electron run seed -- ../../examples/backends.json
```

## Package (Windows + macOS installers)

```sh
npm --prefix packages/electron run package:mac   # mac arm64 + x64, one dmg each
npm --prefix packages/electron run package:win   # win x64, one NSIS installer
```

- **Matrix**: macOS ships **arm64 and x64 separately** (a universal binary doubles the size for
  nothing), Windows ships **x64 only**. Windows installers build on a Windows runner or a machine
  with Wine; macOS installers build on macOS.
- **Unsigned**: on macOS the first launch says "unidentified developer" — right-click → Open; on
  Windows it is SmartScreen — More info → Run anyway. **Auto-update is deferred together with
  signing** (an unsigned self-update has nothing to sign).
- **The artifact name carries the `code`**:
  `theia-remote-electron-0.0.2+b1-9ce96c295433-mac-arm64.dmg` (the version from
  `packages/electron/package.json`, which is a human label; the `code` from the pair, which is the
  identity). The app bundles **one** frontend (`pair.json` + `frontend.tgz`), so a rebuild means a
  new app and **must be re-released**. What it *dials* is not bundled: any edge whose `deps` /
  `ecore` / `edgecore` match is pairable, whatever its `code` (§1a wide pairing).
- **Packaging layout**: the pairing ships in `Contents/Resources/dist` (**read-only**). Assembly
  unpacks it to `<userData>/cache/frontend-<code>/` and prunes older `frontend-*` directories
  after a successful assembly (≈36 MB each). "The bundle is not writable" is exactly where
  source-vs-target separation comes from, and it is the ready-made seam for a future
  source-priority chain — the check point does not change (sha256 + schemaVersion + the keys).
- **Pre-flight checks live in `scripts/package.mjs`**, not in a person's memory: `dist/pair.json`
  exists, its schemaVersion is 4, all four keys are present, `frontend.tgz`'s sha256 matches the
  manifest, and — the one this app is uniquely able to check — **the shell's own contract sources
  hash to the manifest's `ecore`**. That last check cannot be done at runtime: by then the frontend
  is already inside the app, so a shell shipped against a different contract would look like a
  working app until it silently misbehaved. It is a build-time refusal instead.

## Release assets

The `host` job of `release.yml` produces the installers (two dmgs on the macOS runner, one NSIS
installer on Windows), and the `publish` job is the **only** job that attaches assets:

| Asset | What |
| --- | --- |
| `theia-remote-electron-<ver>+<code>-mac-arm64.dmg` | Apple Silicon |
| `theia-remote-electron-<ver>+<code>-mac-x64.dmg` | Intel |
| `theia-remote-electron-<ver>+<code>-win-x64.exe` | Windows NSIS installer |
| `pair.json` / `frontend.tgz` | the **artifact pair** (merged: backends for five platforms) |
| `theia-remote-server-<code>-<platform>-<arch>.tar.gz` ×5 | the delivery tarball per platform: edge (launcher + backend + plugins) — this is also what `backends[].tar` fingerprints |
| `SHA256SUMS.txt` | sha256 receipts for every asset |

- **The pairing inside the installer is the release's merged pair.** The frontend bundle is
  platform-independent, but a host is a consumer of *one* manifest — burning a single-platform pair
  into the bundle would make the macOS app recognize only macOS backends. The binding check lives in
  `scripts/package.mjs` (sha256 + schemaVersion + four keys + the shell's own `ecore`, before
  packaging).
- **First launch (unsigned)**: macOS right-click → Open (the system remembers afterwards); Windows
  SmartScreen → More info → Run anyway.
- **Prerequisites**: a deployer-started edge (`theia-remote-server`) first, then fill in `host:port`
  + token in the app — or have the deployer seed `userData/backends.json`. The app **does not
  spawn, does not bundle node, and does not read** `examples/backends.json`.
- **Current release**: `b1-570387d563fb` ships three installers — `-mac-arm64.dmg` 139.8 MB,
  `-mac-x64.dmg` 144.3 MB, `-win-x64.exe` 123.6 MB — plus `pair.json`, `frontend.tgz` and one install
  tarball per platform (11 assets, all named by the `code`). The macOS arm64 build was smoke-tested
  on the published file: mount the dmg → the app starts against a locally deployed fleet →
  `[boot] brand ok — edge machine-a code b1-570387d563fb = pair (ready true)` →
  `[theia] window 1440x900`, and it exits leaving no stray processes. **The Windows installer has
  never been launched on real Windows** (CI has no GUI runner; the win32 *install tarball* does pass
  a real-Windows install smoke). This is a known gap.
- **Last release of the previous generation**: `v0.0.2` (merged byte-id `b-658d13df166e`) shipped
  three installers —
  `-mac-arm64.dmg` 146.6 MB, `-mac-x64.dmg` 151.3 MB, `-win-x64.exe` 129.7 MB — plus one install
  tarball per platform. The macOS arm64 build was smoke-tested on the published file: mount the dmg
  → app starts → `[boot] brand ok — edge machine-a code b-c4d4cc40e803 = pair (ready true)` →
  `[theia] window 1440x900`. (That release predates the four keys; a `b1-` release reports them
  instead.) **The Windows installer has never been launched on real Windows** (CI
  has no GUI runner; the win32 *install tarball* did pass a real-Windows install smoke). This is a
  known gap.
- **The identity does not drift, the bytes do.** `code` is derived from source, so re-tagging the
  same commit yields the same `code`, the same asset names and the same manifest — on every runner.
  The install tarballs themselves differ on the macOS and Windows runners, because they carry
  locally built native binaries: for those two platforms "same `code`, same bytes" is asserted
  **per file, excluding `native/`**, while the pure-JS platforms are asserted byte for byte (§9.1).
- **Rollback**: if the workflow is red, fix it, delete the tag (`git push --delete origin b1-…`
  and drop the remote tag) and re-tag the same commit — the identity is derived from source, so the
  tag, the asset names and the manifest are unchanged and assets can be overwritten. If the release assets are wrong, mark
  the release as pre-release (or delete it), fix, and re-dispatch the workflow to that tag (with
  `draft: true` first, then promote). Since an installer bundles its own frontend, **any rebuild
  must be re-released** — the `code` in the artifact name is the test.

## Assembly inputs

| env | Effect |
| --- | --- |
| `THEIA_REMOTE_EDGE=<name>` | the initial target (default: the registry's first entry; an unknown name refuses to start rather than silently landing on another machine) |
| `THEIA_REMOTE_AUTO_SWITCH=<name>` | a **test harness** knob: switch once after the first page load (the native menu cannot be clicked from a test driver; the list rows can). Production hosts do not read it — the same convention as gpui's `THEIA_GPUI_AUTO_SWITCH` |

The manifest looks like `{ "version": 1, "machines": [ { name, host, port, pathname?, token,
workspace? } ] }`. `name` is the canonical field (`prefix` is a legacy alias; both given and
differing is a loud refusal of that entry). **`host` is load-bearing** — one target is one remote
address.

### Machine manifest ownership: one source, one file

**The app has exactly one configuration surface: `userData/backends.json`.** The delivered host does
not read files it does not own. What replaces a second source is a **one-time deployer seed**: write
the machines into that file once (`scripts/seed-fleet.mjs`, or your own install step), and **from
then on the file belongs to the app**.

| File | Role | Who writes |
| --- | --- | --- |
| `examples/backends.json` (in the repo) | the demo topology declaration (the reference web/gpui hosts read it through an env var; **this app only treats it as a seed source** and never reads it at runtime) | the deployer (in git; `make pack` requires a clean diff) |
| `userData/backends.json` | **the only configuration surface = runtime authority**: the form window's add/edit/remove and hand edits (hot-reloaded) all live here; **a missing file is the first-run empty state, and boot never writes one** | the deployer (once; `--force` to overwrite) and this app (user actions only, atomic: `.bak` + `tmp+rename` + a top-level `version`) |

Read semantics: **a missing file is the first-run empty state** → onboarding (boot never writes
one — the file appears only on the first user write); **a file that exists but does not parse refuses
to start** (path + reason; a half-saved editor buffer is never mistaken for "no machines"). The
machine list is 100% user-owned: the first-run seed and "Reset to defaults" are gone — out of the
box it is empty, with no bundled default list; machines come from the user's form window or from a
one-time deployer seed. **The `token` in the app's config is a client-side view**: each edge's
credential is still its own `server.yaml`'s `auth.token` (one credential per machine); this copy is
just the local echo. A wrong copy still gets a 401 (the WebSocket handshake is refused) and creates
no second credential face. Deleting the user config returns to the empty-state onboarding on the next
launch (no write-back); `machines: []` shows the list window's empty state (same UI).

**The form is a child of the list window** (460×400, resizable, floating above the list and closing
with it; vertical flex layout, scrollable middle, buttons pinned to the bottom). It opens from a
row's ✎, the list's `+`, the empty state's Add Server, and the `Servers` menu's
`New Server…`/`Edit…`. Four fields — name (any characters, unique; the label is not a handle),
`host:port` (one field, split in the page), pathname, token — plus a `Test` button (advisory brand
reconciliation; it does not prove the token), `Add`/`Save`, and, when editing, `Remove this
server`. A refused write (empty name, duplicate name or address) is shown inline and the file is
untouched; on success the form closes itself, and adding from the empty state **opens the Theia
window (1440×900)**.

**Copy/paste**: on macOS the clipboard accelerators are Edit role entries in the application menu —
carried by Theia's Edit when the page menu is present (role mapping), and by the host's fallback
Edit entry during the empty state or a switch gap (which yields as soon as the page half arrives;
there is never a double Edit). Removing the machine of the current session deletes only the
**bookmark** (the edge is external, the connection stays, the change applies at the next switch —
same semantics as deleting the current entry by hand). **Removing the last machine (Remove in the
form, or clearing the file by hand) closes the Theia window and returns the list window to the empty
state** (the same UI as the first run; the list window is force-opened if it was closed — the empty
state must be reachable, and "closing everything does not quit" on macOS must not make it
invisible). Hand edits hot-reload after a 200 ms debounce; a broken JSON mid-write keeps the last
valid list and says which file.

## Edge consumer obligations

- **Token injection**: the shell holds **each target's own** credential (the one in the registry
  entry) and injects `Authorization: Bearer …` on both planes (HTTP reverse proxy and WebSocket head
  replay) — the mirror of the edge's consume-and-strip. `token: ""` means that edge has auth off.
- **Brand reconciliation**: `GET /brand` is compared against this shell's `pair.json`
  the pair's `deps` / `ecore` / `edgecore`. **A boot mismatch refuses to start** (zero windows,
  zero sockets); **a
  switch mismatch refuses the switch and stays on the current session** (never a half switch).
  Unreachable or unstamped means "check impossible" → warn and continue (the edge's liveness is the
  deployment's problem).

## What to look for

| Behavior | Notes |
| --- | --- |
| **Switching in the list or the menu changes machine** | the row highlight follows immediately (no white frame, no navigation); the Theia viewport is rebuilt and connects to the new machine's workspace; log line `switch machine-a → machine-b …`; the old edge keeps running (the shell does not kill remotes) |
| **Appearance is host-declared** | the host (`theia/window.ts`) injects `__theiaHostCapabilities.appearance` on every `dom-ready` (`CAPABILITIES_JS`; this app declares `editor.fontSize=15`, and deliberately does not declare the two UI keys `workbench.fontAliasing` / `workbench.fontFamily`, so it keeps the platform-default look). It applies as **session-scope preferences** (in memory, never written); open editors refresh through monaco's preference proxy; switching machine means a new document, so it is re-declared with no extra pipeline. Changing appearance at runtime = re-running the same snippet through `webContents.executeJavaScript` (`updateAppearance`). Validation and refusal semantics are in §10 of the protocol |
| **Right-click is a native menu** | right-clicking the tree, editor or tab bar pops an **OS-native menu** via Electron's `Menu.popup` (the artifact's `host-context-menu-renderer` takes over the whole render path once it sees `ctxmenu:'v1'`; the in-page HTML menu no longer appears). The selection receipt returns to the page as an **index path** — commands still run in the page; the host only draws and reports. Log `[ctxmenu] m1 — N item(s) at x,y`, plus a `[ctxmenu] #<windowId> origin=<x>,<y>` line showing which window the origin resolved to (with several windows, this is the observable evidence that the origin belongs to the sender) |
| **The menu bar belongs to the host** | once the artifact sees `menubar:'v1'` it stops rendering an in-page menu bar (`.lm-MenuBar` stays at 0) and pushes the menu model to the host **by command id** (`menubar {v,rev,items}`, the same IPC as ctxmenu); the host composes `[appMenu, Session, …page menu]` into the system menu bar, and a selection receipt goes back to `window.__theiaMenuBarSelect(id)`. Accelerators are **display only** (`registerAccelerator:false`) — keys belong to the artifact's keybinding service, and double registration would double-fire. On a machine switch the old document is already dead and cannot say goodbye, so the host **clears the menu bar before switching** (`[menubar] cleared (switch)`) and the new page pushes again; navigation and renderer crashes clear it the same way |
| **DevTools in every window** | ⌥⌘I (macOS) / Ctrl+Shift+I / F12, or the page's own `View` menu entry `Toggle Developer Tools` (the host injects it into the page menu, with the accelerator on the platform menu layer); it always opens **detached** — this shell lays windows out with fixed `setBounds`, so a docked panel fights it. Log `[devtools] opened (detached)`. The artifact does **not** provide this: the page has no `electronTheiaCore` bridge, because devtools is a window capability, not a document capability |
| **The page asks for a window → the host decides** | the artifact has exactly four `window.open` call sites and the hook sees **only a URL** (`{external:true}` never crosses the wire, protocol §6a). This shell's decision: external links (http/https/mailto, cross-origin) go to the **OS browser** (log `[external] open in system browser — …`) rather than opening here; same-origin new windows are **refused** (`[external] denied a same-origin new window — …`, one machine one window); `/secondary-window.html` is **allowed** (§6's secondary window); a blank-window open (xterm terminal links: `window.open()` then navigating the child) is **adopted** — the child is hidden, the first navigation decides, then it is destroyed (a 3 s watchdog as backstop; log `[external] blank window — adopted…` / `closing the adopted blank window`). An in-page `will-navigate` escaping to another domain is handled as an external link. CI sets `THEIA_REMOTE_NO_OPEN_EXTERNAL=1` to suppress the real browser launch |
| **Download and upload really go through REST** | `GET /files/` and `POST /file-upload` are two faces of the same trap: the artifact backend's `HttpConnectionValidator` wants a `theia-connection-token` cookie, but this shell's HTTP answer happens **before** the network stack (`protocol.handle`), so `Set-Cookie` never reaches the session cookie store (`Network.getAllCookies` → `[]`) and the renderer never sends it — every REST route would be a permanent 403. The fix is for the shell to play the browser's role: `vhost.ts` keeps a **per-machine cookie jar** (absorbing upstream `set-cookie`, sending it next time, and replaying a request once if a 403 taught it a new cookie). G2.25 / G2.26 pin this down |
| **Reloading a window keeps the same edge/backend** | a reload without a switch does not move the target (desktop semantics); after reconnecting you continue editing the same workspace |
| **Switching to a machine from a different pair is refused** | log `REFUSED switch … staying on machine-a`; the menu bounces back; never a half switch |
| **Closing the app leaves zero orphans** | SIGTERM / group signal → the main process disposes; edges belong to the deployer and are unaffected |
| **A tampered assembly is refused at startup** | changing `pair.json` or the `frontend.tgz` bytes makes the main entry refuse synchronously, with zero windows and zero listeners (pre-listen; after slimming, the only integrity face is the frontend half — the backend half is not part of the shell's consumer face) |

## Known simplifications

- **TLS**: the shell speaks plaintext HTTP/WS to `host:port` and injects the bearer. That is fine on
  loopback; **remote targets need your own TLS terminator or a VPN**. An entry declaring a non-http
  scheme is **loudly skipped** (`skipped target(s): … scheme "https" …`) rather than silently
  downgraded — `tls.connect` is easy, but certificate policy (self-signed, pinned fingerprints) is a
  half-finished trap.
- **Terminal links (two hops) briefly own a hidden child window**: xterm's OSC links call
  `window.open()` with no arguments and then navigate the child, so the host can only allow and then
  adopt (`did-create-window` → `hide()` → decide on the first navigation → `destroy()`). Nothing is
  visible, but a temporary window exists for at most 3 seconds; if the child never navigates, the
  watchdog destroys it.
- **Same-origin new windows are always refused**: the artifact's `windows:'single'` already
  degrades non-external requests into an in-place reload or workspace switch, so whatever still calls
  `window.open` same-origin is "another workbench window for the same machine" — two windows share
  the same-origin `localStorage` and their layouts stomp each other. A same-origin new window has to
  go through host IPC, not `window.open`.
- **Switching does not take over remote lifetimes**: the old edge and the old session keep
  existing (the direct consequence of connect-never-spawn); cleanup is the deployment's job.
- **The list is "another webContents", not a native control**: Electron has no API for the
  self-drawn chrome GPUI offers, so gpui's native sidebar is equivalent here to local HTML + IPC +
  a `WebContentsView` (not a `<webview>` tag, which is officially discouraged). Behavior matches;
  the pixels are not drawn with the same tools.
- **Native menus cannot be driven over CDP**: the native application menu bar and the native
  context menu are OS-level drawing — no screenshot, no click. So switching goes through the list
  row (DOM, clickable, the same path a real user takes), and `THEIA_REMOTE_AUTO_SWITCH` remains a
  second route for manual and scripted demos (production hosts do not read it). The context menu is
  asserted on **the half that crosses the wire** (right-click a tree row → the main log receives
  `ctxmenu <id> … item(s)` → no `.lm-Menu` ever appears in the page); whether the menu looks right
  is a human judgment.

## What the package provides vs. what this shell writes

| From `packages/access` (inside the artifact) | Owned by this shell |
| --- | --- |
| `__from__` carriage (a `frontendPreload` connection-source rebind) | main process / window lifetime + the server-list window (`session.html` + preload IPC) + the native `Servers` menu (`Open Server List` + `Switch To ▸` + `Open in New Window ▸` + `New Server…`; the machine you are on is greyed inside `Switch To ▸` — the radio dot marks the position, `enabled:false` says "you are not choosing it") |
| an empty authorization slot (the backend unbinds the stock validators) | target-list parsing (`targets.ts`) + per-target injection + brand reconciliation on every switch |
| the page half of the native context menu (`host-context-menu-renderer`: capability detection, menu-tree serialization, index-path receipt) | the host half of the native context menu (`theia-preload.js`'s `window.ipc` + the main process's `popContextMenu`: Electron `Menu.popup` rendering, selection receipts, closing) + the session-origin HTTP intercept answer (static hits served directly, asset surface reverse-proxied) + a per-instance config directory |

**Shape**: a **gateway-shape Electron variant** — the session origin is per machine
(`<uid>.localhost`), answered by a session-level `protocol.handle('http')` (static hits served
directly, the asset surface reverse-proxied with the `Host` preserved for the webview vhost), and
the affinity strategy is a serial single session. The shell opens **no TCP listener**; origins are
distinguished by hostname, by intercept rather than by port. `app://` and `file://` are deliberately
not used: a custom protocol has no port, which costs the derivation lock and adds three-way REST
friction (the boundary for host origin selection is in protocol B-5; the same holds for
Tauri/Wails/GPUI+wry — a name containing `localhost` is what makes a secure context).

**Verification**: `tests/probe-electron-demo.mjs` (**60 gates**). Its as-run *is* the §9-compliant
topology: the probe plays the deployer (unpacking this dist's install tarball per machine, writing
tokens plus one deliberately wrong `ecore`, starting the launcher edges, publishing the manifest,
restarting with backoff) and this host is a **pure edge consumer**. Coverage: the G2 functional face
(26 gates, including the layout assertion G2.1a and the two REST faces G2.25/G2.26), G3 lifecycle
(connect-never-spawn: the edges are still alive after the app dies), G4 the slim face (dist =
`pair.json` + `frontend.tgz`), G5 the field layer (pathname end-to-end through a prefix-stripping
proxy, validation, three-key uniqueness), G6 onboarding and the server form window (list empty
state, Add through the standalone form, inline refusals, window closing from the empty state, the
three `Test` outcomes, inline ✎ edit and Remove), G7 config ownership (the seed face, the refusal
face, first-run empty state with no write-back, hand-edit hot reload, user-file validation, the
packaged face), and E1-E7 the edge consumer face (bearer load-bearing, boot brand refusal, switch to
a new session, switch brand refusal, the server list as host chrome, plus E6/E7 = the multi-window
`open` verb and the list's second entry point).

## Which screen the windows open on

By default: the primary display. The IDE window asks for 1440×900 and, when the
display cannot hold that, it shrinks to the work area and logs
`[display] window shrunk to WxH to fit the chosen display` — a window that hangs
off the edge of a small screen is a window the user has to drag before it is
usable.

`THEIA_REMOTE_DISPLAY=secondary` (or `2`, `3`, …) sends every host window to the
first non-primary display, ordered by position — `getAllDisplays()` promises no
order, so "secondary" means "the leftmost display that is not the primary". It
exists for verification: the desktop probe drives real windows for minutes, and a
gate that takes the keyboard from whoever is at the machine is a gate people stop
running.

A display too small for the window is not a refusal: the window is placed there
and shrinks. A value that names no attached display is ignored with one log line
(`[display] THEIA_REMOTE_DISPLAY=… names no attached display`) rather than
failing the launch — an environment variable must never be able to stop the app
from opening a window.

`THEIA_REMOTE_QUIET=1` keeps a run out of the way: windows are shown with
`showInactive()` and created with `focusable: false`, and the Dock icon is
hidden. Nothing else changes — a window that is visible but not the OS's active
window paints the same, which is what the desktop probe needs when it drives a
real host for minutes on a machine somebody is using. It logs
`[quiet] windows are shown without activation` so a quiet run is identifiable
from its own output.

