//! host.rs — the GPUI desktop shell (the third host form). A native GPUI
//! window whose job is to host a wry webview pointed at the Rust relay
//! (the relay does all protocol work), plus a native GPUI sidebar that
//! switches the relay between the demo's backends. This is the GPUI
//! analogue of the electron host: the shell owns window lifecycle + relay;
//! it NEVER spawns a runtime (the runtime is an independent process started
//! by examples/backend before this host — connect, never spawn).

use std::sync::Arc;
use std::sync::atomic::AtomicU16;

use gpui_kit::{App, AppContext as _, ClickEvent, Context, Entity, Focusable, InteractiveElement, IntoElement, ParentElement, Render, StatefulInteractiveElement, Styled, Window, div, px, rgb};
use gpui_webview::WebView;
use wry::NewWindowResponse;

/// The entry origin the webview loads — the Rust relay's tcp_entry (:7888).
/// `localhost` NAME per protocol B-5 (the webview vhost only resolves under a
/// name; the origin gate that used to constrain this is retired — the WS
/// gate is vacant until B-route).
const ENTRY_ORIGIN: &str = "http://localhost:7888/";

/// The demo runtime topology, aligned with examples/backend's config.mjs
/// (BACKENDS: machine-a :3001 … machine-e :3005 — each its own workspace +
/// config dir; the gpui host's switcher is the full five-machine surface,
/// the web gateway's mapping consumes the a/b prefixes). KNOWN SIMPLIFICATION:
/// the sidebar list is still a const here while the relay already reads the
/// DEMO MANIFEST (`examples/backends.json`: address + token per machine, see
/// relay.rs). Folding this list onto the manifest is the remaining step — it
/// needs the manifest's order plumbed into `TheiaWindow`, so it is deliberately
/// deferred (macOS-only build, not verifiable on this box). Switching is SEQUENTIAL/exclusive (one active
/// runtime + page reload) — the web form's prefix affinity is the
/// concurrent-gateway flavour of the same topology.
const BACKENDS: &[(&str, u16)] = &[
    ("machine-a", 3001),
    ("machine-b", 3002),
    ("machine-c", 3003),
    ("machine-d", 3004),
    ("machine-e", 3005),
];

/// Capability declaration: this host is a SINGLE-WINDOW form — the wry
/// webview never opens more windows (no new-window request handler = deny
/// by construction). The artifact's adaptive window service reads it per
/// call: declared → workspace switches and File > New Window re-render THIS
/// window (fragment + reload) instead of attempting window.open (which
/// would be a silent no-op here). Merged, not replaced, so future
/// capabilities from other scripts survive (same rule as menu_bridge's
/// CAPABILITY_JS). Unconditional — the window form is a host property, not
/// a per-platform bridge.
const WINDOW_CAPABILITY_JS: &str = r#"(function () {
  window.__theiaHostCapabilities = Object.assign(window.__theiaHostCapabilities || {}, { windows: 'single' });
})();
"#;

/// Appearance declaration: this host owns the workbench's look — it declares
/// the color theme / font size / font family at document start of every
/// navigation, and may re-run the SAME snippet at any time (re-inject = the
/// whole runtime API; no second channel). `updateAppearance` dispatches on
/// whether the artifact has installed its handler yet: present (preference
/// service ready) → a plain call; absent (still booting) → merge into
/// `appearance.prefs`, which the artifact reads at init. The final line makes
/// a re-run apply by itself, so the host's only move is "re-inject".
/// Values are demo-grade: the point is the channel, not the taste.
const APPEARANCE_CAPABILITY_JS: &str = r#"(function () {
  var caps = window.__theiaHostCapabilities = Object.assign(window.__theiaHostCapabilities || {}, {
    appearance: { prefs: { 'workbench.colorTheme': 'dark', 'editor.fontSize': 15 } },
    updateAppearance: function (prefs) {
      var c = window.__theiaHostCapabilities;
      if (c.__handleAppearance) { c.__handleAppearance(prefs); return; }
      c.appearance = c.appearance || {};
      c.appearance.prefs = Object.assign(c.appearance.prefs || {}, prefs);
    }
  });
  caps.updateAppearance(caps.appearance.prefs);
})();
"#;

/// Protocol §6a: every page-initiated new window is the host's call, and a
/// hook that is not installed falls through to the renderer's default (a
/// silent no-op here). The decision itself is pure (`new_window.rs`); this
/// maps its verdict onto wry's response and does the two host-side things:
/// log the reason, and hand external links to the system browser.
fn adjudicate_new_window(url: &str) -> NewWindowResponse {
    match crate::new_window::adjudicate(url, ENTRY_ORIGIN) {
        crate::new_window::Verdict::Allow => {
            // wry 0.57/0.58's webkitgtk `Allow` path does
            // `webview.toplevel().unwrap().downcast::<gtk::ApplicationWindow>().unwrap()`
            // (webkitgtk/mod.rs:521) and GPUI's toplevel is a plain GtkWindow —
            // so returning Allow there panics the whole process. On Linux the
            // secondary window is therefore refused (loudly) instead of
            // crashing the host; the macOS path (WKWebView) is unaffected.
            if cfg!(target_os = "linux") {
                eprintln!(
                    "[external] denied the secondary window — wry's Allow panics on a plain GtkWindow toplevel (known simplification)"
                );
                return NewWindowResponse::Deny;
            }
            eprintln!("[external] allowed the secondary window (protocol §6)");
            NewWindowResponse::Allow
        }
        crate::new_window::Verdict::Deny(why) => {
            eprintln!("[external] {why}");
            NewWindowResponse::Deny
        }
        crate::new_window::Verdict::OpenExternal(uri) => {
            open_in_system_browser(&uri);
            NewWindowResponse::Deny
        }
    }
}

/// Hand an external link to the OS browser — the only channel for it (§6a:
/// the artifact does not promise to intercept).
#[cfg(target_os = "macos")]
fn open_in_system_browser(url: &str) {
    eprintln!("[external] open in system browser — {url}");
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSURL, NSString};
    let Some(nsurl) = NSURL::URLWithString(&NSString::from_str(url)) else {
        eprintln!("[external] failed — not a URL: {}", crate::new_window::clip(url));
        return;
    };
    if !NSWorkspace::sharedWorkspace().openURL(&nsurl) {
        eprintln!("[external] failed — the system refused to open {}", crate::new_window::clip(url));
    }
}

#[cfg(target_os = "linux")]
fn open_in_system_browser(url: &str) {
    eprintln!("[external] open in system browser — {url}");
    if let Err(e) = std::process::Command::new("xdg-open").arg(url).spawn() {
        eprintln!("[external] failed — {e}");
    }
}

#[cfg(target_os = "windows")]
fn open_in_system_browser(url: &str) {
    eprintln!("[external] open in system browser — {url}");
    if let Err(e) = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn() {
        eprintln!("[external] failed — {e}");
    }
}

pub struct TheiaWindow {
    focus_handle: gpui_kit::FocusHandle,
    webview: Entity<WebView>,
    /// The relay's swappable runtime port (shared with relay::RelayConfig).
    backend_port: Arc<AtomicU16>,
}

impl TheiaWindow {
    pub fn new(
        window: &mut Window,
        cx: &mut App,
        backend_port: Arc<AtomicU16>,
    ) -> Entity<Self> {
        // Build the wry webview as a child of this GPUI window (gpui-webview
        // attaches it natively: WKWebView / WebView2 / WebKitGTK), wired with
        // the timing trace (trace.rs): navigation events, the ipc milestone
        // sink, and the document-start watcher (a WKUserScript — re-injected
        // on every switch reload). The native context-menu bridge (macOS,
        // menu_bridge.rs) rides the same ipc channel: menu messages are
        // consumed by the bridge, everything else falls through to the trace
        // sink; its capability script declares ctxmenu=v1 to the page at
        // document start (the artifact's renderer branches on it per render).
        // This host also declares windows='single' (WINDOW_CAPABILITY_JS):
        // the artifact's adaptive window service turns every non-external
        // new-window request (workspace switches, File > New Window) into an
        // in-place re-render of this window.
        let webview = cx.new(|cx| {
            let mut builder = wry::WebViewBuilder::new()
                .with_new_window_req_handler(|url, _features| adjudicate_new_window(&url))
                .with_on_page_load_handler(|ev, url| {
                    let phase = match ev {
                        wry::PageLoadEvent::Started => "commit",
                        wry::PageLoadEvent::Finished => "loaded",
                    };
                    eprintln!("[page] t={}ms {phase} {url}", crate::relay::t_ms());
                })
                .with_ipc_handler(|req| {
                    let body = req.body();
                    #[cfg(target_os = "macos")]
                    if crate::menu_bridge::on_ipc(body) {
                        return;
                    }
                    crate::trace::on_ipc(body);
                });
            #[cfg(target_os = "macos")]
            {
                builder = builder.with_initialization_script(crate::menu_bridge::CAPABILITY_JS);
            }
            builder = builder.with_initialization_script(WINDOW_CAPABILITY_JS);
            builder = builder.with_initialization_script(APPEARANCE_CAPABILITY_JS);
            let builder = builder.with_initialization_script(crate::trace::WATCHER_JS);
            WebView::build(builder, window, cx).expect("Failed to create WebView")
        });
        // Load the relay origin — the webview renders the Theia ui served
        // by the Rust relay, which relays every WS/HTTP-miss to the runtime.
        webview.update(cx, |view, _| view.load_url(ENTRY_ORIGIN));
        eprintln!("[page] t={}ms initial load {ENTRY_ORIGIN}", crate::relay::t_ms());
        // Gate the LIVE content view's keyDown: (macOS tauri#10194 workaround;
        // instance-driven because two crates register classes named GPUIView).
        #[cfg(target_os = "macos")]
        {
            crate::key_gate::install_for(webview.read(cx).raw());
            // Native context-menu bridge: stash the WKWebView + controller.
            crate::menu_bridge::install_for(webview.read(cx).raw());
        }
        cx.new(|cx| Self {
            focus_handle: cx.focus_handle(),
            webview,
            backend_port,
        })
    }

    /// Retarget the relay at `port` and reload the page. Established WS pipes
    /// keep their old stream; the reload closes the old session's sockets
    /// and every new connection (WS + HTTP misses) follows the new target.
    fn switch_backend(&mut self, name: &str, port: u16, cx: &mut Context<Self>) {
        let old = self.backend_port.load(std::sync::atomic::Ordering::Relaxed);
        if old == port {
            return; // already the active runtime
        }
        let old_name = BACKENDS
            .iter()
            .find(|(_, p)| *p == old)
            .map(|(n, _)| *n)
            .unwrap_or("?");
        self.backend_port.store(port, std::sync::atomic::Ordering::Relaxed);
        eprintln!(
            "[switch] t={}ms wall={} {}(:{}) → {}(:{}) — page reload",
            crate::relay::t_ms(),
            crate::relay::wall_ms(),
            old_name,
            old,
            name,
            port
        );
        self.webview.update(cx, |view, _| view.load_url(ENTRY_ORIGIN));
        cx.notify();
    }
}

impl Focusable for TheiaWindow {
    fn focus_handle(&self, _cx: &gpui_kit::App) -> gpui_kit::FocusHandle {
        self.focus_handle.clone()
    }
}

impl Render for TheiaWindow {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // Sidebar = the host's first GPUI-rendered chrome: GPUI pixels beside
        // the native webview (the composition surface places the WKWebView at
        // the webview element's flex-1 remainder of the window).
        let current = self.backend_port.load(std::sync::atomic::Ordering::Relaxed);
        let mut items = Vec::new();
        for (name, port) in BACKENDS {
            let active = *port == current;
            let item = div()
                .id(*name)
                .on_click(cx.listener(move |this: &mut Self, _: &ClickEvent, _: &mut Window, cx: &mut Context<Self>| {
                    this.switch_backend(name, *port, cx);
                }))
                .flex_col()
                .px_3()
                .py_2()
                .rounded_md();
            let item = if active {
                item.bg(rgb(0x37373d)) // Theia list active selection
            } else {
                item
            };
            items.push(item
                .child(
                    div()
                        .text_size(px(13.))
                        .text_color(if active { rgb(0xffffff) } else { rgb(0xcccccc) })
                        .child(*name),
                )
                .child(
                    div()
                        .text_size(px(11.))
                        .text_color(rgb(0x8b8b8b))
                        .child(format!(":{port}")),
                ));
        }
        div().flex_1().size_full().flex().flex_row()
            // runtime switcher — native GPUI column
            .child(
                div()
                    .w(px(180.))
                    .h_full()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .bg(rgb(0x1e1e1e))
                    .child(
                        div()
                            .px_1()
                            .pb_1()
                            .text_size(px(11.))
                            .text_color(rgb(0x8b8b8b))
                            .child("BACKENDS"),
                    )
                    .children(items),
            )
            // the webview — needs a real (non-zero) layout size; its native
            // view is placed at this element's bounds (the browser pixels are
            // composited by the OS webview, not painted by GPUI).
            .child(self.webview.clone())
    }
}

/// Run the GPUI app: one window hosting the webview at the relay origin.
/// Blocks on the GPUI event loop (call from the main thread after the relay
/// tokio tasks are spawned).
pub fn run_host(backend_port: Arc<AtomicU16>) {
    // Windows needs DirectComposition disabled for the child-view webview to
    // render (gpui-webview example requirement).
    #[cfg(target_os = "windows")]
    unsafe {
        std::env::set_var("GPUI_DISABLE_DIRECT_COMPOSITION", "true");
    }

    // Linux: WebKitGTK only embeds into an X11 window — start on X11
    // (XWayland in a Wayland session). Headless CI uses xvfb (= X11).
    #[cfg(target_os = "linux")]
    let app = gpui_kit::platform::linux(gpui_kit::WindowingModes::X11);
    #[cfg(not(target_os = "linux"))]
    let app = gpui_kit::application();

    app.run(move |cx| {
        gpui_kit::init(cx);
        let open = gpui_kit::open_window(gpui_kit::WindowOptions::default(), cx, move |window, cx| {
            TheiaWindow::new(window, cx, backend_port.clone())
        });
        // THEIA_GPUI_AUTO_SWITCH=<seconds> — a measurement rig (README), not
        // a product surface: toggle the relay between the BACKENDS entries
        // every N seconds through the SAME path as the sidebar (switch_backend
        // → page reload), so a WebContent RSS curve can be sampled hands-off
        // over many switches. Each toggle logs the same [switch] wall= stamp
        // the manual path emits — that's the line a sampler correlates on.
        let auto_switch = std::env::var("THEIA_GPUI_AUTO_SWITCH")
            .ok()
            .and_then(|v| v.parse::<u64>().ok());
        if let Some(secs) = auto_switch {
            eprintln!(
                "[auto-switch] every {secs}s across the {} BACKENDS entries (measurement rig)",
                BACKENDS.len()
            );
        }
        cx.spawn(async move |cx| {
            let open = match open.await {
                Ok(x) => x,
                Err(e) => {
                    eprintln!("[auto-switch] window open failed: {e:?}");
                    return;
                }
            };
            let Some(secs) = auto_switch else { return };
            loop {
                cx.background_executor()
                    .timer(std::time::Duration::from_secs(secs))
                    .await;
                open.1.update(cx, |this, cx| {
                    let cur = this.backend_port.load(std::sync::atomic::Ordering::Relaxed);
                    // round-robin: the NEXT entry after the current one,
                    // wrapping — with >2 backends a "first not-current" pick
                    // would degrade into an a↔b pendulum and never reach c/d/e
                    if let Some(idx) = BACKENDS.iter().position(|&(_, p)| p == cur) {
                        let (name, port) = BACKENDS[(idx + 1) % BACKENDS.len()];
                        this.switch_backend(name, port, cx);
                    }
                });
            }
        })
        .detach();
    });
}
