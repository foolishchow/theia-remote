//! gpui-webview host — the third shell form: a Rust/GPUI pure relay.
//!
//! Topology (§6a-2 / route-2, aligned with web + electron):
//!   - the runtime is an INDEPENDENT process started BEFORE this host by
//!     examples/backend (connect, never spawn);
//!   - this host = GPUI window + wry webview + a Rust relay server;
//!   - the webview loads the relay origin (:7888); the relay serves the
//!     ui statically (B-1) and relays every WS upgrade (T-2, raw
//!     byte-pipe) and HTTP miss (B-5) to the external runtime.
//!
//! Run (repo root):
//!   node examples/backend/src/host.mjs &        # the runtime(s) first
//!   node examples/gpui-webview/scripts/copy-dist.mjs # artifact set → dist/
//!   cargo run -p gpui-webview-host                   # this relay host
//!
//! Env (all optional — defaults match examples/backend's machine-a):
//!   THEIA_REMOTE_FRONTEND_DIR  (default: this crate's dist/.unpacked/frontend)
//!   THEIA_REMOTE_BACKEND_PORT  (default: 3001)
//!   THEIA_GPUI_KEY_GATE        (default: 1) macOS only — 0 disables the
//!                              keyDown: re-entry gate (key_gate.rs)
//!   THEIA_GPUI_AUTO_SWITCH     (default: unset) measurement rig — toggle the
//!                              relay between the BACKENDS entries every N
//!                              seconds (see scripts/mem-curve.mjs)

mod host;
mod new_window;
mod relay;
mod trace;

// macOS arrow-key re-entry gate (see key_gate.rs — tauri#10194 workaround).
#[cfg(target_os = "macos")]
mod key_gate;

// macOS native context-menu bridge (see menu_bridge.rs — NSMenu side of the
// artifact's native-context-menu renderer in packages/access).
#[cfg(target_os = "macos")]
mod menu_bridge;

fn main() {
    // The relay needs an async runtime; the GPUI event loop owns the main
    // thread, so the relay runs on a spawned tokio runtime and the host blocks
    // on GPUI's own loop.
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let cfg = relay::RelayConfig::from_env();
    let http_cfg = cfg.clone();
    let entry_cfg = cfg.clone();

    // Ui dir must exist (copy-dist step) — fail fast, like the TS
    // hosts' assembly check (A-4 spirit: no half-configured window).
    if !cfg.frontend_dir.exists() {
        eprintln!(
            "[gpui-host] frontend dir missing: {} — run scripts/copy-dist.mjs (§2.6)",
            cfg.frontend_dir.display()
        );
        std::process::exit(1);
    }

    rt.spawn(async move {
        if let Err(e) = relay::serve_http(http_cfg).await {
            eprintln!("[gpui-host] http relay error: {e}");
        }
    });
    rt.spawn(async move {
        if let Err(e) = relay::tcp_entry(entry_cfg).await {
            eprintln!("[gpui-host] tcp relay error: {e}");
        }
    });

    // Block on the GPUI event loop (hosts the webview at the relay origin;
    // the sidebar's runtime switcher shares the relay's port cell).
    host::run_host(cfg.backend_port.clone());
}
