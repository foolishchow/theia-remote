//! trace.rs — the page-side plane of the boot/switch timing trace.
//!
//! Three planes share one clock (process-start ms, `relay::t_ms()`):
//!   - relay: `[http]` per request, `[relay-ws]` upgrade / pipe-end lines;
//!   - host: `[switch]` clicks, `[page] commit/loaded` navigation events;
//!   - page (this module): Theia's own boot milestones, reported from inside
//!     the page via wry ipc.
//!
//! The watcher is a document-start initialization script — wry installs it
//! as a WKUserScript, so EVERY navigation (a switch reload re-arms it
//! automatically) gets a fresh copy. Milestone criteria are the web probe's
//! (`window.theia.container`, then `#theia-app-shell`), and reaching the
//! shell also posts the page's Navigation Timing (domContentLoaded / load)
//! plus the slowest resources — which names the expensive fetches from the
//! browser's own clock. Plain-string protocol, no JSON dep.

/// The watcher, injected at document start on every navigation.
pub const WATCHER_JS: &str = r#"(function () {
  if (window.__theiaTrace) return;
  window.__theiaTrace = true;
  var post = function (s) {
    try { window.ipc && window.ipc.postMessage(s); } catch (e) {}
  };
  var seenContainer = false;
  var seenShell = false;
  var seenTree = false;
  function check() {
    if (!seenContainer && window.theia && window.theia.container) {
      seenContainer = true;
      post('container ' + Math.round(performance.now()));
    }
    if (!seenShell && document.getElementById('theia-app-shell')) {
      seenShell = true;
      post('shell ' + Math.round(performance.now()));
      report();
    }
    // Best-effort final milestone: a rendered tree node = workbench usable
    // (the web probe's readiness criterion). Needs the explorer panel open
    // in the restored layout, else it silently never fires — `shell` is the
    // guaranteed terminal milestone.
    if (!seenTree && document.querySelector('.theia-TreeNode')) {
      seenTree = true;
      post('tree ' + Math.round(performance.now()));
    }
  }
  function report() {
    var nav = performance.getEntriesByType('navigation')[0] || {};
    var rs = performance.getEntriesByType('resource');
    var bytes = 0;
    for (var i = 0; i < rs.length; i++) bytes += rs[i].transferSize || 0;
    var sorted = rs.slice().sort(function (a, b) { return b.duration - a.duration; });
    var top = [];
    for (var j = 0; j < sorted.length && j < 8; j++) {
      var r = sorted[j];
      var n = (r.name.split('/').pop() || r.name).split('?')[0];
      top.push(n.slice(0, 40) + ' ' + Math.round(r.duration) + 'ms');
    }
    var kb = bytes >= 1048576
      ? Math.round(bytes / 10485.76) / 100 + 'MB'
      : Math.round(bytes / 1024) + 'KB';
    post('report dcl=' + Math.round(nav.domContentLoadedEventEnd || 0)
      + ' load=' + Math.round(nav.loadEventEnd || 0)
      + ' resources=' + rs.length + ' bytes=' + kb
      + ' top=' + top.join(', '));
  }
  check();
  setInterval(check, 150);
})();
"#;

/// ipc sink — one `[page]` line per message, on the shared process clock.
pub fn on_ipc(msg: &str) {
    let (kind, rest) = msg.split_once(' ').unwrap_or((msg, ""));
    match kind {
        "container" | "shell" | "tree" => eprintln!(
            "[page] t={}ms wall={} milestone {} (+{}ms in-page)",
            crate::relay::t_ms(),
            crate::relay::wall_ms(),
            kind,
            rest
        ),
        "report" => eprintln!("[page] t={}ms {rest}", crate::relay::t_ms()),
        _ => eprintln!("[page] t={}ms ipc: {msg}", crate::relay::t_ms()),
    }
}
