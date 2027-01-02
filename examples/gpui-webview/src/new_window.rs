//! new_window.rs — protocol §6a adjudication (pure: `url` only, no wry/GPUI).
//!
//! Every page-initiated new window is the host's call, and a hook that is not
//! installed falls through to the renderer's default (a silent no-op here).
//! The artifact has exactly four `window.open` call sites (external link,
//! blank window, secondary window), and the hook sees **only a URL** — so this
//! module decides from the URL alone:
//!
//!   about:blank            → Deny   (two-hop form, §6a-3 shape ②)
//!   secondary-window.html  → Allow  (the one legal same-origin window, §6)
//!   other same-origin      → Deny   (one machine = one window, §6a-1)
//!   external scheme        → OpenExternal (system browser, then deny)
//!   anything else          → Deny
//!
//! Shape ② of §6a-3: wry's handler receives only the URL and a
//! `NewWindowFeatures` — no child-window handle — so a blank window cannot be
//! adopted and watched the way the Electron host does (`did-create-window` has
//! no wry counterpart). Terminal links that open a blank window and navigate it
//! therefore stay dead; that is the stated known simplification.

/// The ONE same-origin window the artifact may legitimately ask for (the
/// secondary window that moves a terminal or editor into its own window).
pub const SECONDARY_WINDOW_PATHNAME: &str = "/secondary-window.html";

/// Schemes that belong to the system browser, not to this window.
pub const EXTERNAL_SCHEMES: [&str; 3] = ["http", "https", "mailto"];

/// What the host should do with a page-initiated new window.
pub enum Verdict {
    /// Allow the window to open (the secondary window, protocol §6).
    Allow,
    /// Refuse the window; the string is the log line's reason.
    Deny(String),
    /// An external link — hand it to the system browser, then refuse.
    OpenExternal(String),
}

/// Keep log lines bounded (the Electron host slices its URL logs too).
pub fn clip(s: &str) -> &str {
    &s[..s.len().min(80)]
}

/// Decide a new-window request. `entry_origin` is the page's origin — this host
/// loads the relay origin and never navigates away from it, so it is a constant
/// (the Electron shape parses `wc.getURL()` instead).
pub fn adjudicate(url: &str, entry_origin: &str) -> Verdict {
    if url == "about:blank" {
        return Verdict::Deny("denied a blank window — protocol §6a shape 2 (no child handle in wry)".to_string());
    }
    // A relative URL is resolved against the page's origin, as the Electron
    // shape does (parseUrl(url, wc.getURL())).
    let parsed = url::Url::parse(url)
        .ok()
        .or_else(|| url::Url::parse(entry_origin).ok().and_then(|base| base.join(url).ok()));
    let Some(target) = parsed else {
        return Verdict::Deny(format!("denied a new window with an unparsable url — {}", clip(url)));
    };
    if let Ok(entry) = url::Url::parse(entry_origin) {
        if target.origin() == entry.origin() {
            if target.path().ends_with(SECONDARY_WINDOW_PATHNAME) {
                return Verdict::Allow;
            }
            return Verdict::Deny(format!(
                "denied a same-origin new window — {} (one machine = one window)",
                target.path()
            ));
        }
    }
    if EXTERNAL_SCHEMES.contains(&target.scheme()) {
        return Verdict::OpenExternal(target.as_str().to_string());
    }
    Verdict::Deny(format!("denied a new window — {}", clip(url)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "http://localhost:7888/";

    #[test]
    fn blank_window_is_refused_shape_2() {
        assert!(matches!(adjudicate("about:blank", ORIGIN), Verdict::Deny(_)));
    }

    #[test]
    fn secondary_window_is_the_one_allowed_same_origin_window() {
        assert!(matches!(
            adjudicate("http://localhost:7888/secondary-window.html", ORIGIN),
            Verdict::Allow
        ));
    }

    #[test]
    fn relative_urls_resolve_against_the_entry_origin() {
        assert!(matches!(
            adjudicate("/secondary-window.html", ORIGIN),
            Verdict::Allow
        ));
    }

    #[test]
    fn other_same_origin_windows_are_refused() {
        assert!(matches!(
            adjudicate("http://localhost:7888/", ORIGIN),
            Verdict::Deny(_)
        ));
        assert!(matches!(
            adjudicate("http://localhost:7888/index.html", ORIGIN),
            Verdict::Deny(_)
        ));
    }

    #[test]
    fn external_schemes_go_to_the_system_browser() {
        for u in ["https://example.com/x", "http://example.com/", "mailto:a@b.c"] {
            match adjudicate(u, ORIGIN) {
                Verdict::OpenExternal(uri) => assert_eq!(uri, u),
                _ => panic!("{u} should be OpenExternal"),
            }
        }
    }

    #[test]
    fn other_schemes_are_refused() {
        assert!(matches!(adjudicate("file:///etc/passwd", ORIGIN), Verdict::Deny(_)));
    }

    #[test]
    fn unparsable_urls_are_refused() {
        assert!(matches!(adjudicate("::::", ORIGIN), Verdict::Deny(_)));
    }
}
