//! relay.rs — the Rust relay server (fork-1 verified): the protocol's relay
//! mechanics implemented natively in Rust, semantically equivalent to the
//! web/electron TS versions.
//!
//! Three mechanisms (B-1 / B-5 / T-2), each byte-aligned with the TS relay:
//!   - B-1 static: a hit on the unpacked ui is served directly, never
//!     through the seam; ETag/304 revalidation caching (same rule as the TS
//!     hosts — reloads revalidate, a recast can never serve stale bytes);
//!   - B-5 asset-plane reverse proxy: an HTTP miss is forwarded to the
//!     external runtime, Host kept as-arrived (⚠ spike uses reqwest, which
//!     resets Host to the URL's — a KNOWN SIMPLIFICATION; the production
//!     form must switch to a hyper client with manual header control —
//!     rewriting Host breaks B-5's as-arrived discipline, and B-route token
//!     host-binding will make it load-bearing again. Not webview-blocking
//!     today: examples/backend's host.mjs launches backends with
//!     THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}} — Theia's same-origin
//!     webview mode — under which the runtime's webview vhost regexp is
//!     match-any-Host; the production TODO stands for as-arrived hygiene,
//!     not for webview reachability);
//!   - TOKEN PLANE (§9 裁定 1, P-018 2026-12-14): the upstream is an EDGE
//!     (examples/backend starts server edges — each machine = server + its
//!     private runtime child on an internal UDS; a bare-TCP runtime has no
//!     legal form). This shell therefore holds the server credential and
//!     injects `Authorization: Bearer …` on BOTH planes — the declared
//!     mutation mirroring the server's consume-and-strip. Address AND credential
//!     come from the DEMO MANIFEST (`examples/backends.json` — the one file
//!     that explains the demo; read by the operator and all three shells,
//!     never written back), resolved by the CURRENT runtime port so the host's
//!     runtime switcher carries both along. `host` is honoured here: a target
//!     is a REMOTE address (§9 裁定 2 — one machine = one server = one session).
//!   - T-2 WS byte-transparent relay: the WS upgrade is relayed as RAW TCP
//!     bytes — the client's upgrade request is forwarded verbatim to the
//!     runtime and the runtime's 101 (with its chosen subprotocol /
//!     extensions) is piped back verbatim, then pure byte-pipe. This is the
//!     load-bearing lesson from the spike: a high-level WS library on BOTH
//!     ends (terminate + re-originate) breaks subprotocol negotiation (the
//!     runtime 400s); raw TCP byte-pipe avoids it entirely, matching the TS
//!     relay's byte-transparency.
//!
//! Port topology (single external entry, like the TS hosts):
//!   :7888  tcp_entry   — the ONLY port the webview touches. Sniffs each
//!                        connection: `Upgrade: websocket` → raw byte-pipe to
//!                        the runtime; anything else → forwarded to axum on
//!                        :7889 (which does B-1 static + B-5 reverse-proxy).
//!   :7889  axum        — internal HTTP handler (static + reverse-proxy).

use axum::{body::Body, extract::{Request, State}, http::{Method, header}, response::Response, routing::any, Router};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::RwLock;
use std::collections::HashMap;
use std::time::Instant;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Process-start Instant — the SHARED clock behind every trace line
/// (`[http]` / `[relay-ws]` here, `[page]` / `[switch]` in the host): one
/// process, so t= values from all planes sort into a single timeline.
static START: OnceLock<Instant> = OnceLock::new();

/// Milliseconds since process start (the shared trace clock).
pub fn t_ms() -> u128 {
    START.get_or_init(Instant::now).elapsed().as_millis()
}

/// Wall-clock epoch ms — the ANCHOR for correlating our trace lines with
/// the backends' own logs (examples/backend's pipeChildLog stamps each
/// runtime line `[HH:MM:SS.mmm]` at pipe time; same wall clock).
pub fn wall_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Shared keep-alive B-5 client — a per-request `reqwest::get` would re-dial
/// the runtime on every miss and skew the timing trace.
static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

/// Humanize a byte count for log lines.
fn fmt_bytes(n: u64) -> String {
    let f = n as f64;
    if n >= 1024 * 1024 {
        format!("{:.1}MB", f / 1048576.0)
    } else if n >= 1024 {
        format!("{:.1}KB", f / 1024.0)
    } else {
        format!("{n}B")
    }
}

/// One `[http]` trace line per request (static hit or proxied miss).
fn log_http(method: &Method, path: &str, status: u16, kind: &str, t0: Instant, len: u64) {
    let mut p = path.to_string();
    if p.len() > 56 {
        p.truncate(56);
        p.push('…');
    }
    eprintln!(
        "[http] t={}ms {method} {p} {status} {kind} {}ms {}",
        t_ms(),
        t0.elapsed().as_millis(),
        fmt_bytes(len)
    );
}

#[derive(Clone)]
pub struct RelayConfig {
    pub frontend_dir: PathBuf,
    /// Fallback address when the manifest has no entry for the current port.
    pub default_host: String,
    /// The runtime target port as a SHARED cell — the host's runtime switcher
    /// retargets it at runtime. Read at WS-dial / proxy-request time, so new
    /// connections follow the switch while established WS pipes keep their
    /// old stream (the page reload on switch closes the old session anyway).
    /// The runtime ADDRESS is business config (机制 vs 业务): B-1/B-5/T-2 are
    /// address-orthogonal.
    pub backend_port: Arc<AtomicU16>,
    /// The port the webview loads (the tcp_entry listener).
    pub entry_port: u16,
    /// The internal axum port (static + reverse-proxy).
    pub http_port: u16,
    /// §9 裁定 2: one server = one session = one credential. Port → Bearer
    /// secret, loaded from the demo manifest. Read at request time so a runtime
    /// switch carries its own credential (an empty string = that server runs auth
    /// off).
    pub tokens: Arc<RwLock<HashMap<u16, String>>>,
    /// Port → server address, same source and same read-at-request-time rule: a
    /// target is a REMOTE address, so the shell must never assume loopback.
    pub hosts: Arc<RwLock<HashMap<u16, String>>>,
}

impl RelayConfig {
    /// The current runtime target port.
    pub fn backend_port(&self) -> u16 {
        self.backend_port.load(Ordering::Relaxed)
    }

    /// The address of the CURRENT server (the manifest's `host` for this port,
    /// falling back to the loopback default when the manifest has no entry).
    pub fn backend_host(&self) -> String {
        let port = self.backend_port();
        self.hosts
            .read()
            .ok()
            .and_then(|m| m.get(&port).cloned())
            .unwrap_or_else(|| self.default_host.clone())
    }

    /// The Bearer secret of the CURRENT server ('' = auth off on that server).
    pub fn backend_token(&self) -> String {
        let port = self.backend_port();
        self.tokens
            .read()
            .ok()
            .and_then(|m| m.get(&port).cloned())
            .unwrap_or_default()
    }

    /// Defaults matching the spike: ui from this example's
    /// dist/.unpacked/ (copy-dist step), runtime = examples/backend's
    /// machine-a (:3001), entry :7888, axum :7889.
    pub fn from_env() -> Self {
        let frontend_dir = std::env::var("THEIA_REMOTE_FRONTEND_DIR").unwrap_or_else(|_| {
            // default: this example's dist/.unpacked/<ui dir> (copy-dist step
            // — §2.6). The directory name is NOT hardcoded: manifest.ui.entry
            // names the entry, its first path segment is the directory the tar
            // unpacks into (protocol §1a).
            let dist = concat!(env!("CARGO_MANIFEST_DIR"), "/dist");
            let ui_dir = std::fs::read_to_string(format!("{dist}/manifest.json"))
                .ok()
                .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                .and_then(|m| {
                    m.get("ui")
                        .and_then(|u| u.get("entry"))
                        .and_then(|e| e.as_str())
                        .map(|e| e.split('/').next().unwrap_or("ui").to_string())
                })
                .unwrap_or_else(|| "ui".to_string());
            format!("{dist}/.unpacked/{ui_dir}")
        });
        let backend_port = std::env::var("THEIA_REMOTE_BACKEND_PORT")
            .ok()
            .and_then(|p| p.parse().ok())
            .unwrap_or(3001);
        // §9 裁定 2: address + credential tables come from the DEMO MANIFEST
        // (examples/backends.json — the one file that explains the demo;
        // THEIA_REMOTE_BACKENDS_FILE overrides the by-convention default).
        // This host reads NEITHER label field: its tables are keyed by the
        // ADDRESS (port → token / port → host). The manifest's canonical label
        // field is `name` (`prefix` = legacy alias in the frozen file) — parsed
        // and ignored here, same as before.
        // Absent/unparseable = no tokens = every server must run auth off (loud at
        // the server's own end, never silent here).
        let manifest_file = std::env::var("THEIA_REMOTE_BACKENDS_FILE").unwrap_or_else(|_| {
            concat!(env!("CARGO_MANIFEST_DIR"), "/../backends.json").to_string()
        });
        let mut tokens = HashMap::new();
        let mut hosts = HashMap::new();
        let parsed = std::fs::read_to_string(&manifest_file)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
        match parsed {
            Some(doc) => {
                let list = doc
                    .get("machines")
                    .and_then(|m| m.as_array())
                    .cloned()
                    .or_else(|| doc.as_array().cloned());
                match list {
                    Some(entries) => {
                        for e in entries {
                            let port = e.get("port").and_then(|p| p.as_u64()).map(|p| p as u16);
                            let token = e.get("token").and_then(|t| t.as_str()).unwrap_or("");
                            let host = e.get("host").and_then(|h| h.as_str()).unwrap_or("127.0.0.1");
                            if let Some(port) = port {
                                tokens.insert(port, token.to_string());
                                hosts.insert(port, host.to_string());
                            }
                        }
                    }
                    None => eprintln!(
                        "[relay] WARN {manifest_file} carries no \"machines\" array — no Bearer to inject (edges must run auth off)"
                    ),
                }
            }
            None => eprintln!(
                "[relay] WARN no demo manifest at {manifest_file} — no Bearer to inject (edges must run auth off)"
            ),
        }
        Self {
            frontend_dir: PathBuf::from(frontend_dir),
            default_host: "127.0.0.1".into(),
            backend_port: Arc::new(AtomicU16::new(backend_port)),
            entry_port: 7888,
            http_port: 7889,
            tokens: Arc::new(RwLock::new(tokens)),
            hosts: Arc::new(RwLock::new(hosts)),
        }
    }
}

fn guess_mime(p: &std::path::Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html",
        Some("js") => "application/javascript",
        Some("css") => "text/css",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

/// axum handler: B-1 static, else B-5 reverse-proxy to the backend.
/// Every request logs one `[http]` line on the shared trace clock — the
/// relay plane of the boot/switch timeline.
async fn http_entry(State(cfg): State<RelayConfig>, req: Request) -> Response {
    let t0 = Instant::now();
    let method = req.method().clone();
    let path = req.uri().path().to_string();

    // B-1: serve the unpacked frontend directly. Revalidation caching (same
    // rule as the web/electron hosts): ETag = mtime+size (a recast re-unpacks
    // → mtime moves → old etags miss), `Cache-Control: no-cache` = "cache,
    // but revalidate every use" — a recast can never serve stale bytes, yet
    // every reload after the first is a conditional request → 304: the
    // ~30MB bundle transfer drops out of every backend switch (the webview
    // reloads per switch — the WebContent memory curve's dominant churn).
    let rel = if path == "/" { "index.html" } else { path.trim_start_matches('/') };
    let full = cfg.frontend_dir.join(rel);
    if let Ok(meta) = tokio::fs::metadata(&full).await {
        if meta.is_file() {
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let etag = format!("\"{:x}-{:x}\"", mtime, meta.len());
            if req.headers().get(header::IF_NONE_MATCH).map(|v| v.as_bytes()) == Some(etag.as_bytes()) {
                log_http(&method, &path, 304, "static304", t0, 0);
                return Response::builder()
                    .status(304)
                    .header(header::ETAG, etag)
                    .header(header::CACHE_CONTROL, "no-cache")
                    .body(Body::empty())
                    .unwrap();
            }
            if let Ok(bytes) = tokio::fs::read(&full).await {
                log_http(&method, &path, 200, "static", t0, bytes.len() as u64);
                return Response::builder()
                    .status(200)
                    .header(header::CONTENT_TYPE, guess_mime(&full))
                    .header(header::ETAG, etag)
                    .header(header::CACHE_CONTROL, "no-cache")
                    .body(Body::from(bytes))
                    .unwrap();
            }
        }
    }

    // B-5: asset-plane miss → reverse-proxy to the runtime (current target).
    // Forward method + body + selected request headers — a proxied POST used
    // to arrive bodyless (the old code only ever issued a bare GET). Hop-by-hop
    // headers are deliberately not forwarded; Host stays reqwest's (KNOWN
    // SIMPLIFICATION, see module docs).
    let (parts, body) = req.into_parts();
    let pq = parts
        .uri
        .path_and_query()
        .map(|x| x.as_str())
        .unwrap_or("/")
        .to_string();
    let url = format!("http://{}:{}{}", cfg.backend_host(), cfg.backend_port(), pq);
    let body = axum::body::to_bytes(body, 16 << 20).await.unwrap_or_default();
    let kind = format!("proxy→:{}", cfg.backend_port());
    let mut fwd = CLIENT.get_or_init(reqwest::Client::new).request(method.clone(), &url);
    // "authorization" is deliberately NOT copied: the browser is never a
    // credential principal on this hop (§9 — it cannot set headers anyway).
    for name in ["cookie", "content-type", "accept", "user-agent"] {
        if let Some(v) = parts.headers.get(name) {
            fwd = fwd.header(name, v);
        }
    }
    let token = cfg.backend_token();
    if !token.is_empty() {
        fwd = fwd.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    if !body.is_empty() {
        fwd = fwd.body(body);
    }
    match fwd.send().await {
        Ok(r) => {
            let status = r.status().as_u16();
            let headers = r.headers().clone();
            let bytes = r.bytes().await.unwrap_or_default();
            log_http(&method, &path, status, &kind, t0, bytes.len() as u64);
            let mut resp = Response::builder().status(status);
            for (k, v) in headers.iter() {
                resp = resp.header(k, v);
            }
            resp.body(Body::from(bytes)).unwrap()
        }
        Err(e) => {
            log_http(&method, &path, 502, &kind, t0, 0);
            Response::builder()
                .status(502)
                .body(Body::from(format!("backend unreachable: {e}")))
                .unwrap()
        }
    }
}

/// Internal axum server (B-1 + B-5), reached by tcp_entry on non-WS traffic.
pub async fn serve_http(cfg: RelayConfig) -> std::io::Result<()> {
    let app = Router::new().fallback(any(http_entry)).with_state(cfg.clone());
    let addr: std::net::SocketAddr = format!("127.0.0.1:{}", cfg.http_port).parse().unwrap();
    let listener = tokio::net::TcpListener::bind(addr).await?;
    eprintln!("[relay] http(axum) on 127.0.0.1:{}", cfg.http_port);
    axum::serve(listener, app).await.unwrap();
    Ok(())
}

/// Read an HTTP request head (up to \r\n\r\n). Returns (bytes, is_ws_upgrade).
async fn read_head<R: AsyncReadExt + Unpin>(r: &mut R) -> std::io::Result<(Vec<u8>, bool)> {
    let mut head = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        let n = r.read(&mut buf).await?;
        if n == 0 {
            let len = head.len();
            let _ = len;
            return Ok((head, false));
        }
        head.extend_from_slice(&buf[..n]);
        if let Some(pos) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            let head_str = String::from_utf8_lossy(&head[..pos]);
            let is_ws = head_str.to_ascii_lowercase().contains("upgrade: websocket");
            return Ok((head, is_ws));
        }
        if head.len() > 1 << 20 {
            let len = head.len();
            let _ = len;
            return Ok((head, false));
        }
    }
}

/// Byte-pipe — returns the bytes moved (for the `[relay-ws]` trace lines).
async fn pipe<R, W>(mut r: R, mut w: W) -> std::io::Result<u64>
where
    R: AsyncReadExt + Unpin,
    W: AsyncWriteExt + Unpin,
{
    let mut buf = [0u8; 8192];
    let mut total: u64 = 0;
    loop {
        let n = r.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        w.write_all(&buf[..n]).await?;
        total += n as u64;
    }
    let _ = w.shutdown().await;
    Ok(total)
}

/// Insert the shell's server credential into a RAW request head (§9 token plane):
/// drop any arrived `authorization:` line, then append ours before the
/// terminating blank line. Byte-level so the T-2 pipe stays transparent
/// everywhere else — this is the same single declared mutation the TS relays
/// apply to the replayed head.
fn inject_authorization(head: &[u8], token: &str) -> Vec<u8> {
    if token.is_empty() {
        return head.to_vec();
    }
    let text = String::from_utf8_lossy(head);
    let mut out = String::with_capacity(text.len() + 64);
    for line in text.split_inclusive("\r\n") {
        if line.to_ascii_lowercase().starts_with("authorization:") {
            continue;
        }
        if line == "\r\n" {
            out.push_str(&format!("Authorization: Bearer {token}\r\n"));
        }
        out.push_str(line);
    }
    out.into_bytes()
}

/// :entry_port — the ONLY port the webview touches. WS upgrade → raw byte-pipe
/// to the runtime (T-2); everything else → axum (:http_port).
pub async fn tcp_entry(cfg: RelayConfig) -> std::io::Result<()> {
    let listen: std::net::SocketAddr = format!("127.0.0.1:{}", cfg.entry_port).parse().unwrap();
    let listener = tokio::net::TcpListener::bind(listen).await?;
    eprintln!(
        "[relay] entry on {} (WS→backend byte-pipe / HTTP→axum:{})",
        listen, cfg.http_port
    );
    loop {
        let (mut client, _) = listener.accept().await?;
        let cfg = cfg.clone();
        tokio::spawn(async move {
            let (head, is_ws) = match read_head(&mut client).await {
                Ok(x) => x,
                Err(_) => return,
            };
            if is_ws {
                // T-2: forward the upgrade verbatim to the runtime, then raw pipe.
                let t0 = Instant::now();
                let dial_host = cfg.backend_host();
                let mut backend =
                    match tokio::net::TcpStream::connect((dial_host.as_str(), cfg.backend_port())).await {
                        Ok(s) => s,
                        Err(e) => {
                            eprintln!(
                                "[relay-ws] t={}ms dial :{} fail: {e}",
                                t_ms(),
                                cfg.backend_port()
                            );
                            return;
                        }
                    };
                let head = inject_authorization(&head, &cfg.backend_token());
                if backend.write_all(&head).await.is_err() {
                    return;
                }
                eprintln!(
                    "[relay-ws] t={}ms upgrade piped →:{} (dial {}ms)",
                    t_ms(),
                    cfg.backend_port(),
                    t0.elapsed().as_millis()
                );
                let (cr, cw) = client.split();
                let (br, bw) = backend.split();
                let (up, down) = tokio::join!(pipe(cr, bw), pipe(br, cw));
                eprintln!(
                    "[relay-ws] t={}ms pipe end after {}ms (c→b {} / b→c {})",
                    t_ms(),
                    t0.elapsed().as_millis(),
                    fmt_bytes(up.unwrap_or(0)),
                    fmt_bytes(down.unwrap_or(0))
                );
            } else {
                // HTTP: hand the client to axum, forwarding the already-read head.
                let mut axum = match tokio::net::TcpStream::connect(("127.0.0.1", cfg.http_port)).await {
                    Ok(s) => s,
                    Err(_) => return,
                };
                if axum.write_all(&head).await.is_err() {
                    return;
                }
                let (cr, cw) = client.split();
                let (ar, aw) = axum.split();
                let _ = tokio::join!(pipe(cr, aw), pipe(ar, cw));
            }
        });
    }
}
