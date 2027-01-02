# gpui-webview demo — the Rust/GPUI desktop variant of the gateway shape

Proof that the protocol is **host-orthogonal**: the same "one ui server + n backends"
topology, this time carried by a **Rust + GPUI + wry** host. Host technology (Electron, Tauri, Wails,
GPUI+wry) is orthogonal to the protocol; what the protocol fixes is the seam, not the toolkit.

It forms a **host contrast** with `host/electron`: both are desktop hosts, and the core
difference is the technology (JS/Electron vs Rust/GPUI). The same pair is consumed by both, and
shell differences never flow back into the artifact. Electron keeps the plain desktop single-session
shape; this demo adds a **native GPUI runtime sidebar** on top of a pure relay host (serial
switching, below) — the desktop variant of the gateway topology.

```text
edges (separate processes, started first, no parent/child relation to the host; one per machine):
    node examples/backend/src/host.mjs       # the authoritative edge starter (3001–3005)

gpui host (×1, started second, Rust relay + GPUI window):
    cargo run                                # pure relay: connects, never spawns
```

- **The host is a pure relay layer**: the Rust relay serves the ui statically (B-1), relays
  WebSocket bytes (T-2), and reverse-proxies the asset surface (B-5), all to an external runtime.
  It **does not manage runtime lifetimes** — spawn, restart and prewarm are deployment concerns.
- **Edges start independently** (§9): `examples/backend` brings up machine-a…machine-e, one server
  server each, whose runtime is that server's private child. This demo connects to machine-a by default
  (`THEIA_REMOTE_BACKEND_PORT` sets the initial port; the sidebar switches at runtime, and the target
  table is the `BACKENDS` constant in `host.rs`). Each machine's data is separately persistent (see
  `examples/backend/README.md`): by default `examples/backend/.unpacked/<id>/{config,workspace}`,
  changeable with `THEIA_REMOTE_DATA_DIR`.
- **The token face**: this shell looks up the current server's bearer **by port** in the server starter's
  manifest (`examples/backends.json`, overridable with `THEIA_REMOTE_BACKENDS_FILE`) and injects it
  on both planes — `reqwest` headers for the HTTP reverse proxy, and a **raw header rewrite** for the
  WebSocket upgrade (drop the browser's `authorization`, insert ours before the terminating blank
  line), which does not conflict with the rest of T-2's byte transparency. Switching in the sidebar
  changes the port, and the credential follows (the table is keyed by port).
- **The runtime sidebar** (native GPUI, the window's left column) lists machine-a…machine-e; a click
  switches the relay target and reloads the page. Switching means **session switching (serial
  exclusivity)**: a WebSocket pipe is established per connection at upgrade time, so established
  pipes keep the old stream while the page reload ends the old session, and every new connection
  (WebSocket upgrade + B-5 HTTP miss) follows the new target. B-1/B-5/T-2 are untouched — only the
  runtime address placeholder changes ("connect, never spawn": switching does not touch runtime
  lifetimes). Together with the web shape's prefix affinity (concurrent multiple backends) this is
  two host semantics over the same topology.
- **The WebSocket relay is raw TCP byte passthrough** (the crux of T-2): the webview's upgrade
  request bytes go to the runtime verbatim, the runtime's 101 (including the chosen
  subprotocol/extensions) comes back verbatim, and afterwards it is a pure byte pipe. **A high-level
  WS library that terminates on both sides does not work** — subprotocol negotiation scrambles on
  forward and the runtime answers 400. The TS hosts (web, electron) are raw byte relays for the same
  reason.
- **Assembly consumes the shell's slim face** (`dist/` = `manifest.json` + `ui.tgz`, copied from
  the artifact source by `scripts/copy-dist.mjs` and unpacked to `dist/.unpacked/<ui dir>/` (the
  directory name comes from `manifest.ui.entry`); the
  marker is refreshed by the `manifest.json` tarball sha, so a rebuilt tarball unpacks again
  automatically). Under §9 a shell never runs a runtime, so it **does not consume the runtime half**:
  runtime and install tarballs stay in the artifact source, which is the operator's face. Byte-level
  sha recomputation at assembly is not implemented here (see known simplifications).

## Run

```sh
# prerequisites: a Rust toolchain (cargo); on Linux, WebKitGTK (libwebkit2gtk-4.1-dev)
# + libxkbcommon-x11-dev (gpui links -lxkbcommon-x11)
node examples/gpui-webview/scripts/copy-dist.mjs    # artifact pair → this example's dist/
node examples/backend/src/host.mjs &                # start the edges (first)
cd examples/gpui-webview && cargo run               # start the gpui relay host
# → a GPUI window opens, the webview loads http://localhost:7888/ and renders Theia
```

Notes:

- **Order**: edges first (the host is a pure relay and spawns nothing). On Linux it must run under
  X11/XWayland (WebKitGTK only embeds into X11 windows; headless needs xvfb).
- Use the `localhost` **name** (B-5: the webview vhost subdomain only resolves under it).
- **Proxy environments**: a dev machine's system proxy bypass table usually does not include
  multi-level `*.localhost` subdomains, so it intercepts vhost iframe requests (WKWebView follows the
  system proxy, and wry 0.57's `ProxyConfig` can only replace the proxy, not remove it). The
  `examples/backend` starter sets `THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}}` for every server
  (Theia's same-origin webview mode), so the iframe lands on the page's origin (plain `localhost`,
  inside every proxy's default bypass), the runtime's vhost regex becomes match-any-Host, and the
  relay resetting `Host` no longer blocks webviews — zero system configuration.
- All dependencies are published crates (`gpui 0.3.0`, `gpui-kit 0.13.0`, `gpui-webview 0.13.0`,
  `wry 0.57.3`) — no zed git rev is needed.
- **The macOS arrow-key gate** (`src/key_gate.rs`, enabled by default) works around a known bug
  family with "child WKWebView + a host content view implementing NSTextInputClient": arrow keys do
  not reach the page's `keydown` but are translated through the host's `inputContext` into
  `insertText:` (U+F700–F703 / U+001C–001F) and fed back into the page. Monaco trusts input events,
  so garbage reaches the data model (xterm.js ignores it, which is why only the editor is affected).
  The gate is a port of the workaround verified on the tao side: swizzle **the GPUIView class that is
  actually running** for `keyDown:` (drop the reflux) and `performKeyEquivalent:` (DECLINE, to let it
  through — the latter is the main garbage channel, since gpui forces keys without a `key_char`
  through `[inputContext handleEvent:]`). Installation is instance-driven (walking the superview chain
  up from the live WKWebView) because gpui-pre-macos and gpui-fast-macos each register a `GPUIView`
  class of the same name, so lookup by name is unreliable. Controls: `THEIA_GPUI_KEY_GATE=0` disables
  the gate; `THEIA_GPUI_KEY_GATE_LOG` prints the decision for every key.

## What to look for

| Behavior | Notes |
| --- | --- |
| **A complete Theia in a GPUI window** | the Rust relay serves the ui and relays WS/HTTP to the runtime; the Theia workbench starts |
| **Right-click is a native NSMenu** | right-clicking anywhere in the workbench (tree, editor, tab bar, Monaco) pops a **native macOS menu** instead of the HTML one: the Theia menu model is serialized over wry IPC (label/enabled/toggled/key/children plus the index path) and `menu_bridge.rs` pops an NSMenu, with **command execution staying in the page** (the selection is reported as an index path and the page runs it along the parallel runnable tree — closures never leave the page, unlike the Electron shape's template-over-IPC). Detection is a per-render double condition (the host declares `__theiaHostCapabilities.ctxmenu='v1'` **and** `window.ipc` exists), so **the same artifact** falls back to the HTML menu under the web and Electron hosts; `[menu]` log lines record every pop and selection |
| **Workspace switching happens in place** | the host declares `__theiaHostCapabilities.windows='single'` at document start (`WINDOW_CAPABILITY_JS` in `host.rs`, re-injected on every navigation): the artifact's host window service (`host/host-window-service.ts` in `packages/access`, rebinding `DefaultWindowService`) reads the declaration on every call and re-renders the whole open family in place (fragment + reload) instead of ever attempting `window.open` (which is a structurally refused silent no-op in this host). Undeclared hosts (web, Electron) keep stock behavior — but the artifact made stock's open probe **decidable**: stock opens with `'noopener'` and discards the return value, and that feature makes the value **always null** (a real popup still returns null). The artifact drops `'noopener'` to get a real verdict (and cuts the opener by hand — `w.opener = null` — on success, equivalent to noopener); only a null verdict (a popup blocker, or a webview with no new-window handler) throws, which revives `WorkspaceService`'s own "browser has blocked the new window" reload fallback and switches in place |
| **Appearance is host-declared** | the host declares `__theiaHostCapabilities.appearance` at document start (`APPEARANCE_CAPABILITY_JS` in `host.rs`, re-injected on every navigation, the same channel as `windows='single'`), and the artifact applies it as **session-scope preferences** (in memory, overriding `settings.json`, never written): this demo declares `editor.fontSize=15` and a theme, so the same artifact gets the host's font size here and stock's under the web host. Changing appearance at runtime means re-running the same snippet (`evaluate_script`, fire-and-forget on the wry side; the readiness probe is `typeof __handleAppearance === 'function'`). Validation and refusal semantics are in protocol §10 |
| **A native GPUI sidebar next to the webview** | this demo's first GPUI-rendered chrome: GPUI pixels and an OS-composited webview genuinely coexist (the composition surface places the WKWebView into the webview element's flex remainder) |
| **Clicking the sidebar switches runtime** | machine-a ↔ … ↔ machine-e rotate; the page reloads and reconnects to the new runtime (separate workspace and config — the file tree and state differ visibly); zero changes in the relay mechanism |
| **Host orthogonality** | one artifact pair consumed by three hosts (web: TS/Node, electron: JS/Electron, gpui: Rust/GPUI) with zero artifact changes |
| Menu / activity bar / editor | Theia renders fully once connected to a runtime; with no workspace argument it is an empty workbench |
| Relay logs `[http]` / `[relay-ws]` | one line per request (hit = static/static304, miss = proxy, with duration, status and bytes) plus WS dial/pipe byte counts; upgrades pass through port 7888 verbatim (raw bytes, subprotocol negotiated by the runtime). Static serving does **ETag/304 revalidation** (the same rule as the web and Electron hosts): `no-cache` means cached but revalidated on every request, so a reload sends a conditional request and gets a 304 — the ~30 MB bundle transfer disappears from every switch. A rebuild re-unpacks (new mtime), so old ETags must miss: **stale bytes cannot be served** |
| **Switch timing from three log faces** | one process clock (`t=` from process start, plus a `wall=` anchor): host `[switch]`/`[page]` lines (commit/loaded plus page milestones container→shell→tree, and a Navigation Timing report from the document-start observer in `trace.rs` via wry IPC) + relay `[http]`/`[relay-ws]` + the runtime side. Measured steady state: click→shell ~0.5 s, shell→tree ~1.4 s (the bulk is ~1 s of builtin plugin startup plus ~0.9 s of reveal animation; the transport is under 0.1 s) |

## Memory-curve measurement (WebContent high-water mark)

WKWebView's WebContent process RSS only goes up: the JSC heap and the various caches do not return
memory to the OS. Whether a given high-water mark is "acceptable" or "a real leak" is decided by the
curve: `scripts/mem-curve.mjs` orchestrates it — start the edges (3001–3005) → start this host with
`THEIA_GPUI_AUTO_SWITCH=<seconds>` (which **rotates** through `BACKENDS` on the same path the sidebar
uses, `switch_backend` → page reload, printing the same `[switch]` line) → sample RSS of the host,
WebContent, Networking, each runtime and its plugin processes every 5 s, align by switch count, and
print the curve plus the increment per switch. The verdict: flattening after the first few switches
means a **high-water mark** (accepting it is a product call; a hard reset can suppress it); a linear
MB-per-switch climb means a **real per-reload leak** (WebKit/wry layer; take it upstream). Measured
here: rotating two machines and rotating five reach the same ~2.0-2.2 GB plateau (first start
~1.5 GB, the first few switches lift it to the plateau, then zero net growth — with five machines the
later slope is even negative, WebKit gives memory back). The plateau is set by the peak working set
of a single reload, not by how many backends rotate.

```sh
node examples/gpui-webview/scripts/mem-curve.mjs   # the window pops up for ~8 minutes
# knobs (env): THEIA_GPUI_MEM_SWITCH_SECS (default 25) / _ROUNDS (14) / _SAMPLE_SECS (5)
#              / _BACKENDS (5, must match the entry count in examples/backends.json)
```

`THEIA_GPUI_AUTO_SWITCH` is a **test-harness env** of `host.rs` (this paragraph is its entire product
declaration): production hosts do not read it, and the measurement device is unrelated to product
semantics.

## Mechanism vs. business

Every business line in the shell is a replaceable placeholder: the **runtime address** (the relay's
shared port cell, initialised by `THEIA_REMOTE_BACKEND_PORT` and switched at runtime by the
sidebar), the **listen ports** (`entry_port`/`http_port`), and the **sidebar topology table** (the
`BACKENDS` constant in `host.rs`). What is a reference face for the mechanism: raw TCP WS
passthrough, the static channel, and the asset-surface reverse proxy (byte-for-byte equivalent to
the TS version).

## Known simplifications

- **Coverage of the native context menu v1** (`host/host-context-menu-renderer.ts` in
  `packages/access` plus `menu_bridge.rs` here): no handshake or ack (a declaration is enough to go
  native; if IPC is lost, that session hangs — the declaration script and the IPC channel are
  injected from the same source, so the window is tiny); the system edit menu for input/textarea is
  not covered (the Electron shape has a document-listener scheme instead); Monaco CodeAction
  quick-fix (bare lumino) does not go through the bridge; menu keyEquivalents are display-only
  (command keys stay in the page's keybinding layer); version semantics are exact-match (a host
  declaring `'v2'` makes an older artifact fall back to HTML rather than guess the wire format).
- **Page-initiated new-window requests are adjudicated (protocol §6a)**, with one shape owed:
  `adjudicate_new_window` in `host.rs` installs wry's `new_window_req_handler` — the secondary
  window (`secondary-window.html`, which moves a terminal or editor into its own window) is
  allowed, every other same-origin window is refused (one machine = one window), external schemes
  (`http:`/`https:`/`mailto:`) are handed to the system browser (`NSWorkspace.openURL` on macOS,
  `xdg-open` / `cmd /C start` elsewhere) and refused. This host declares `windows:'single'`, so
  commands like File > New Window have already degraded into an in-place reload on the page side
  and do not reach the hook; what does is a page's own `window.open`. The gap: **blank-window
  opens (two hops)** — `window.open()` with no arguments followed by the page navigating the child
  (terminal links work this way) — present `about:blank` at the hook. wry's handler receives only
  the URL and a `NewWindowFeatures`, with no child-window handle, so this shape takes protocol
  §6a's **shape ②**: refuse, and state the consequence here. The Electron shape takes shape ①
  (allow, adopt the child, watch its first navigation).
- **The secondary window is allowed only on macOS**: wry 0.57/0.58's webkitgtk `Allow` path does
  `webview.toplevel().unwrap().downcast::<gtk::ApplicationWindow>().unwrap()` and GPUI's toplevel
  is a plain `GtkWindow`, so returning `Allow` there **panics the process**. On Linux the
  secondary window is therefore refused (loudly, one log line) instead of crashing the host.
  Also on Linux, `window.open()` with no arguments arrives at the hook as the page's own URL
  rather than `about:blank`, so it takes the same-origin deny branch — refused either way.
- **The sidebar topology is hardcoded**: the `BACKENDS` constant in `host.rs` must be kept aligned
  with the entries in `examples/backends.json` (there is no shared configuration source — the file
  headnote records it as a remaining step: feed the manifest order into `TheiaWindow`). Switching is
  serial-exclusive (not the web shape's concurrent prefix affinity), and there is no runtime liveness
  indicator (machine-a…machine-e must already be up from `examples/backend` — connect, never spawn).
- **Cmd+V pops the paste menu (macOS, unfixed)**: wry returns NO from `performKeyEquivalent:` for a
  child webview (wry's own workaround for tauri#9426 in `wry_web_view.rs`), so cmd+key never reaches
  the page and the menu bar intercepts it; the menu's edit action forwards `paste:` through
  gpui-webview to the page, and a programmatic paste without a user gesture shows the edit-menu
  overlay on Sequoia WKWebView instead of pasting. This is in the wry layer; `key_gate.rs` does not
  address it (the gate only covers the arrow-key reflux). A fix needs the WryWebView layer to let
  cmd keys through, which entangles with wry#9426.
- **B-5 `Host` as arrived**: the reverse proxy currently uses `reqwest`, which resets `Host` from the
  URL, while B-5 requires `Host` to keep its arriving value (the header discipline does not lapse).
  Production needs a hyper client with manual header control. It is no longer a blocker for the
  webview face (under the runtime's same-origin mode the vhost regex is match-any-Host); it is kept
  as a TODO for the as-arrived discipline itself.
- **Assembly checks**: ui unpacking is refreshed by the sha marker from `manifest.json` (a rebuilt
  tarball no longer silently serves the old ui), but byte-level sha recomputation is not done
  yet. The shell face has narrowed to `manifest.json` + `ui.tgz`; the runtime half is not part of a
  shell's consumer face.
- **Platforms**: macOS (WKWebView), Windows (WebView2), Linux (WebKitGTK, X11 only). The
  `gpui-webview` crate is experimental.
