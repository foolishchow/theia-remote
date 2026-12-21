//! menu_bridge.rs — the native context-menu bridge, host side (macOS NSMenu).
//!
//! The page half lives in the artifact: packages/access's
//! host-context-menu-renderer.ts rebinds Theia's ContextMenuRenderer and,
//! when the host has declared `ctxmenu: 'v1'`, serializes each menu
//! (label / enabled / toggled / key / children + opaque index paths) over
//! wry ipc instead of rendering the HTML/lumino menu. This module is the
//! receiving end:
//!
//!   page → host : 'ctxmenu <json>'   {id, x, y, items} — pop an NSMenu
//!   page → host : 'ctxmenu-close <id>'                 — take it down early
//!   host → page : window.__theiaNativeMenuSelect('id', [i, j])  — leaf fired
//!                 window.__theiaNativeMenuClosed('id') — dismissed w/o leaf
//!
//! Execution stays page-side (unlike Electron's template, which ships
//! closures over IPC): the host only renders and reports an index path into
//! the SAME tree it received. The select eval lands before the closed eval,
//! so the page still holds the session when the command runs.
//!
//! Threading: wry's ipc handler (WKScriptMessageHandler) runs on the MAIN
//! thread, and so do install_for and every ObjC touch below.
//! `popUpMenuPositioningItem:atLocation:inView:` runs a nested tracking
//! loop — it blocks inside the ipc dispatch while the menu is up; menu-item
//! target-actions (and ctxmenu-close → cancelTracking) fire INSIDE that
//! nested loop, which is exactly what makes the synchronous flow work.
//! Re-entrant `ctxmenu` messages while tracking are impossible: the page
//! cannot receive a right-click while a native menu owns the pointer.
//!
//! Key equivalents are DISPLAY-ONLY (the native menu cannot trigger page
//! commands via keyboard; Theia's own keybindings still work in the page).

use std::cell::{Cell, RefCell};
use std::sync::OnceLock;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject};
use objc2::{DefinedClass, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{NSEventModifierFlags, NSMenu, NSMenuItem, NSView};
use objc2_foundation::{MainThreadMarker, NSObjectProtocol, NSPoint, NSRect, NSString};
use serde::Deserialize;
// ---- wire types (mirror of HostMenuItem in the access renderer) ------------

#[derive(Deserialize)]
struct Item {
    #[serde(default)]
    sep: bool,
    #[serde(default)]
    label: String,
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    toggled: bool,
    #[serde(default)]
    key: Option<Vec<String>>,
    #[serde(default)]
    children: Vec<Item>,
}

#[derive(Deserialize)]
struct MenuSpec {
    id: String,
    x: f64,
    y: f64,
    items: Vec<Item>,
}

/// The capability declaration, injected at document start of EVERY
/// navigation (wry user script). The page-side renderer checks it per
/// render together with the ipc channel — no declaration (web/electron
/// hosts) → the artifact keeps its HTML menu. Merged, not replaced, so
/// future capabilities from other scripts survive.
pub const CAPABILITY_JS: &str = r#"(function () {
  window.__theiaHostCapabilities = Object.assign(window.__theiaHostCapabilities || {}, { ctxmenu: 'v1' });
})();
"#;

// ---- stashed main-thread pointers ------------------------------------------

/// Raw pointer wrapper: a static must be Sync, a raw pointer is not. The
/// pointer is only ever dereferenced on the main thread (ipc handler +
/// install_for are main-thread); the impls exist purely for the statics.
struct Ptr(*mut AnyObject);
// SAFETY: never touched off the main thread (see above).
unsafe impl Send for Ptr {}
unsafe impl Sync for Ptr {}

/// The live WKWebView (leaked +1 retain for app lifetime; install_for runs
/// once per host). Used for eval + popup positioning.
static WK: OnceLock<Ptr> = OnceLock::new();
/// The single menu controller (target of every actionable menu item).
static CONTROLLER: OnceLock<Ptr> = OnceLock::new();

// ---- the controller (target-action sink) -----------------------------------

pub struct MenuControllerIvars {
    /// tag → index-path table of the CURRENT popup (rebuilt every time).
    table: RefCell<Vec<Vec<usize>>>,
    /// The path chosen by target-action — recorded inside the popup's
    /// nested tracking loop, consumed after it returns.
    selection: Cell<Option<Vec<usize>>>,
    /// Menu id + NSMenu of the popup currently up (ctxmenu-close routing).
    menu_id: RefCell<Option<String>>,
    menu: RefCell<Option<Retained<NSMenu>>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "TheiaMenuController"]
    #[ivars = MenuControllerIvars]
    pub struct MenuController;

    unsafe impl NSObjectProtocol for MenuController {}

    impl MenuController {
        /// target-action from a menu item: record its index path by tag.
        /// Runs inside the popup's nested tracking loop — only records.
        #[unsafe(method(onMenuSelect:))]
        fn on_menu_select(&self, sender: &AnyObject) {
            let tag: isize = unsafe { msg_send![sender, tag] };
            let ivars = self.ivars();
            let path = ivars.table.borrow().get(tag as usize).cloned();
            ivars.selection.set(path);
        }
    }
);

fn make_controller(mtm: MainThreadMarker) -> Retained<MenuController> {
    let this = mtm.alloc::<MenuController>().set_ivars(MenuControllerIvars {
        table: RefCell::new(Vec::new()),
        selection: Cell::new(None),
        menu_id: RefCell::new(None),
        menu: RefCell::new(None),
    });
    unsafe { msg_send![super(this), init] }
}

// ---- ipc entry (host.rs routes here first, then falls through to trace) ----

/// Handle a menu message. Returns true when consumed.
pub fn on_ipc(msg: &str) -> bool {
    if let Some(json) = msg.strip_prefix("ctxmenu ") {
        match serde_json::from_str::<MenuSpec>(json) {
            Ok(spec) => popup(&spec),
            Err(e) => eprintln!("[menu] t={}ms bad ctxmenu payload ({e}) — ignored", crate::relay::t_ms()),
        }
        true
    } else if let Some(id) = msg.strip_prefix("ctxmenu-close ") {
        close_current(id);
        true
    } else {
        false
    }
}

/// Take the current popup down (page-side dispose: e.g. rendering a new
/// menu disposes the old session first). Stale ids are tolerated silently —
/// the happy select path also posts a close for an already-dismissed menu.
fn close_current(id: &str) {
    let Some(p) = CONTROLLER.get() else { return };
    // SAFETY: the controller lives for the app lifetime (install_for).
    let ctrl: &MenuController = unsafe { &*(p.0 as *mut MenuController) };
    let ivars = ctrl.ivars();
    if ivars.menu_id.borrow().as_deref() != Some(id) {
        return;
    }
    if let Some(menu) = ivars.menu.borrow().as_ref() {
        // Breaks the popup's nested tracking loop → popup() proceeds.
        menu.cancelTracking();
    }
}

/// Pop the menu. Runs (and blocks) inside the ipc dispatch on the main
/// thread; selection + dismissal are eval'd into the page when it returns.
fn popup(spec: &MenuSpec) {
    let Some(Ptr(wk)) = WK.get() else { return };
    let Some(p) = CONTROLLER.get() else { return };
    // SAFETY: the controller lives for the app lifetime (install_for).
    let ctrl: &MenuController = unsafe { &*(p.0 as *mut MenuController) };
    let ivars = ctrl.ivars();
    let Some(mtm) = MainThreadMarker::new() else { return };
    let wk = *wk;

    let mut table: Vec<Vec<usize>> = Vec::new();
    let menu = build_menu(mtm, &spec.items, &mut table, &[]);
    // The page owns enablement (isVisible/isEnabled already baked into the
    // wire data); AppKit's automatic enabling would gray everything out.
    menu.setAutoenablesItems(false);
    *ivars.table.borrow_mut() = table;
    ivars.selection.set(None);
    *ivars.menu_id.borrow_mut() = Some(spec.id.clone());
    *ivars.menu.borrow_mut() = Some(menu.clone());

    let loc = css_to_view(wk, spec.x, spec.y);
    // SAFETY: the raw WK is a live NSView (WKWebView subclasses NSView).
    let view: &NSView = unsafe { &*wk.cast::<NSView>() };
    let _ = menu.popUpMenuPositioningItem_atLocation_inView(None, loc, Some(view));

    // The nested tracking loop returned — menu is down. Clear BEFORE the
    // evals so a close racing the return is a no-op.
    *ivars.menu.borrow_mut() = None;
    *ivars.menu_id.borrow_mut() = None;
    let chosen = ivars.selection.take();

    if let Some(path) = &chosen {
        eval(&format!(
            "window.__theiaNativeMenuSelect && window.__theiaNativeMenuSelect('{}',{:?})",
            spec.id, path
        ));
    }
    eval(&format!(
        "window.__theiaNativeMenuClosed && window.__theiaNativeMenuClosed('{}')",
        spec.id
    ));
    eprintln!(
        "[menu] t={}ms ctxmenu {} down — {} ({} top-level items)",
        crate::relay::t_ms(),
        spec.id,
        chosen
            .as_ref()
            .map(|p| format!("select {p:?}"))
            .unwrap_or_else(|| "no selection".to_string()),
        spec.items.len()
    );
}

/// Recursive NSMenu build. Fills `table` in the same order the page's
/// runnable tree assigns index paths, so tag → path lookup matches.
fn build_menu(
    mtm: MainThreadMarker,
    items: &[Item],
    table: &mut Vec<Vec<usize>>,
    path: &[usize],
) -> Retained<NSMenu> {
    let menu: Retained<NSMenu> = NSMenu::initWithTitle(mtm.alloc(), &NSString::from_str(""));
    for (i, item) in items.iter().enumerate() {
        let mut item_path = path.to_vec();
        item_path.push(i);
        if item.sep {
            menu.addItem(&NSMenuItem::separatorItem(mtm));
            continue;
        }
        let is_leaf = item.children.is_empty();
        let (eq, flags) = parse_accel(item.key.as_deref().unwrap_or(&[]));
        let action = if is_leaf { Some(sel!(onMenuSelect:)) } else { None };
        // SAFETY: init-family on a freshly allocated instance.
        let ns_item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(&item.label),
                action,
                &NSString::from_str(&eq),
            )
        };
        if is_leaf {
            if let Some(p) = CONTROLLER.get() {
                // The controller lives for the app lifetime.
                if let Some(target) = unsafe { p.0.as_ref() } {
                    // SAFETY: target is our long-lived controller instance.
                    unsafe { ns_item.setTarget(Some(target)) };
                    ns_item.setTag(table.len() as isize);
                }
            }
            if !item.enabled {
                ns_item.setEnabled(false);
            }
            if item.toggled {
                ns_item.setState(1 /* NSControlStateValueOn — checkmark */);
            }
            table.push(item_path.clone());
        }
        if !eq.is_empty() && !flags.is_empty() {
            ns_item.setKeyEquivalentModifierMask(flags);
        }
        if !item.children.is_empty() {
            let sub = build_menu(mtm, &item.children, table, &item_path);
            menu.setSubmenu_forItem(Some(&sub), &ns_item);
        }
        menu.addItem(&ns_item);
    }
    menu
}

/// Theia accelerator string(s) → (keyEquivalent char, modifier mask) for
/// DISPLAY. Handles both '+'-joined names ("CtrlCmd+Shift+K") and macOS
/// glyph form ("⌘⇧K"); unparseable → empty char (no hint shown).
fn parse_accel(keys: &[String]) -> (String, NSEventModifierFlags) {
    use NSEventModifierFlags as F;
    let Some(first) = keys.first() else {
        return (String::new(), F::empty());
    };
    let mut flags = F::empty();
    let mut ch = String::new();
    let mut push_key = |part: &str| {
        if ch.is_empty() {
            if let Some(c) = part.trim().to_lowercase().chars().next() {
                ch.push(c);
            }
        }
    };
    if first.contains('+') {
        for part in first.split('+') {
            match part.trim().to_lowercase().as_str() {
                "ctrl" | "control" => flags |= F::Control,
                "alt" | "option" | "opt" => flags |= F::Option,
                "meta" | "cmd" | "command" | "ctrlcmd" | "super" => flags |= F::Command,
                "shift" => flags |= F::Shift,
                _ => push_key(part),
            }
        }
    } else {
        for c in first.trim().chars() {
            match c {
                '⌘' => flags |= F::Command,
                '⌥' => flags |= F::Option,
                '⌃' => flags |= F::Control,
                '⇧' => flags |= F::Shift,
                _ => {
                    if ch.is_empty() {
                        ch.push(c.to_lowercase().next().unwrap_or(c));
                    }
                }
            }
        }
    }
    (ch, flags)
}

/// CSS client coords → this NSView's coordinates. WKWebView is flipped in
/// practice, but that is checked at runtime rather than assumed.
fn css_to_view(wk: *mut AnyObject, x: f64, y: f64) -> NSPoint {
    let flipped: bool = unsafe { msg_send![wk, isFlipped] };
    if flipped {
        NSPoint::new(x, y)
    } else {
        let frame: NSRect = unsafe { msg_send![wk, frame] };
        NSPoint::new(x, frame.size.height - y)
    }
}

/// Eval into the page (no completion handler — fire and forget, and no
/// re-entrancy into the main loop while a popup is up).
fn eval(js: &str) {
    let Some(Ptr(wk)) = WK.get() else { return };
    let s = NSString::from_str(js);
    let _: () = unsafe {
        msg_send![
            *wk,
            evaluateJavaScript: &*s,
            completionHandler: std::ptr::null_mut::<AnyObject>()
        ]
    };
}

/// Stash the live WKWebView + build the controller. Call once after the
/// webview is built (next to key_gate::install_for in host.rs).
pub fn install_for(webview: &wry::WebView) {
    use wry::WebViewExtMacOS as _;
    let Some(mtm) = MainThreadMarker::new() else {
        eprintln!("[menu] install_for off the main thread — bridge NOT installed");
        return;
    };
    // Leak the +1 retain for app lifetime (key_gate's raw-pointer style).
    let _ = WK.set(Ptr(Retained::into_raw(webview.webview()).cast()));
    let _ = CONTROLLER.set(Ptr(Retained::into_raw(make_controller(mtm)).cast()));
    eprintln!("[menu] native ctxmenu bridge installed (capability ctxmenu=v1, NSMenu popup)");
}
