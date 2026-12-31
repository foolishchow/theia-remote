//! key_gate.rs — macOS `keyDown:` re-entry gate on the live GPUIView class
//! (host-side workaround for the child-WKWebView + NSTextInputClient bug
//! class, upstream: tauri#10194).
//!
//! Mechanism (why the gate is needed): the webview is a CHILD WKWebView
//! attached under GPUI's own content view (GPUIView). GPUIView implements
//! the full NSTextInputClient protocol (insertText: / setMarkedText: …),
//! like tao's TaoView. In that layout, key events the page does not consume
//! come back up the responder chain into the host content view's
//! `keyDown:`, whose handling (interpretKeyEvents via the input session)
//! then delivers `insertText:` BACK into the first responder — the
//! WKContentView. Arrow keys arrive there as PUA control chars
//! (U+F700–F703 / U+001C–001F) and Monaco — which trusts input events
//! into its data model — inserts them as literal text (the editor 乱码;
//! xterm.js ignores them, which is why the terminal stays clean).
//!
//! Workaround (iasci's, proven on the tao side, transplanted 1:1): replace
//! the host content view's `keyDown:` with one that calls the original
//! implementation ONLY when the view itself is the window's first
//! responder. Keys legitimately aimed at GPUI (GPUIView holds first
//! responder, e.g. after the webview released keyboard focus) still flow;
//! a keyDown: that arrives while the WKContentView holds first responder
//! can only be a responder-chain re-entry from the webview — dropped.
//!
//! Which class gets swizzled: there are TWO crates in the tree that each
//! register a class named "GPUIView" (gpui-pre-macos and gpui-fast-macos —
//! the ObjC runtime happily keeps both, and `AnyClass::get` returns an
//! unspecified one). Name lookup is therefore unreliable: instead the gate
//! is installed for the ACTUAL instance — climb the superview chain from
//! the live WKWebView to the real content view, then swizzle that
//! instance's class (`object_getClass`).
//!
//! Scope note: this gates ONLY the arrow-garbage path. The separate
//! Cmd+V "paste" menu symptom comes from wry's child-webview
//! performKeyEquivalent returning NO (wry's workaround for tauri#9426,
//! wry_web_view.rs) and is NOT addressed here.

use std::sync::OnceLock;

use objc2::runtime::{AnyClass, AnyObject, Bool, Imp};
use objc2::{msg_send, sel};

/// The stashed original `keyDown:` IMP (install-once).
static ORIGINAL_KEY_DOWN: OnceLock<Imp> = OnceLock::new();
/// The stashed original `performKeyEquivalent:` IMP (install-once).
static ORIGINAL_PERFORM_KEY_EQUIV: OnceLock<Imp> = OnceLock::new();

/// The concrete ObjC ABI of `-[NSView keyDown:]`.
type KeyDownFn = unsafe extern "C-unwind" fn(*mut AnyObject, objc2::runtime::Sel, *mut AnyObject);
/// The concrete ObjC ABI of `-[NSView performKeyEquivalent:]`.
type KeyEquivFn = unsafe extern "C-unwind" fn(*mut AnyObject, objc2::runtime::Sel, *mut AnyObject) -> Bool;

/// Replacement `keyDown:` — first-responder gate, then the original IMP.
///
/// # Safety
/// `this` must be a GPUIView instance whose class was gated by
/// [`install_for`] (original IMP stashed).
unsafe extern "C-unwind" fn gated_key_down(
    this: *mut AnyObject,
    cmd: objc2::runtime::Sel,
    event: *mut AnyObject,
) {
    // Debug log (THEIA_GPUI_KEY_GATE_LOG set): every keyDown: arrival, with
    // the first responder's class and the gate's decision. Diagnostic aid.
    if std::env::var_os("THEIA_GPUI_KEY_GATE_LOG").is_some() {
        let code: u16 = unsafe { msg_send![event, keyCode] };
        let fr_desc = first_responder_desc(this);
        eprintln!(
            "[key-gate] keyDown: code={code} firstResponder={fr_desc} → {}",
            if fr_desc == "GPUIView" { "PASS" } else { "DROP" }
        );
    }
    // Only forward keys that are legitimately aimed at GPUI: GPUIView
    // itself holding the window's first responder. Any other first
    // responder (the WKContentView inside the child webview) means this
    // keyDown: is a responder-chain re-entry — the exact path that turns
    // arrows into insertText: garbage. Drop it.
    let window: *mut AnyObject = unsafe { msg_send![this, window] };
    if !window.is_null() {
        let first_responder: *mut AnyObject = unsafe { msg_send![window, firstResponder] };
        if first_responder != this {
            return;
        }
    }
    // No window / self is first responder → run GPUI's original handling.
    let original = *ORIGINAL_KEY_DOWN.get().expect("key_gate: original IMP not stashed");
    let original: KeyDownFn = unsafe { std::mem::transmute(original) };
    original(this, cmd, event);
}

/// Replacement `performKeyEquivalent:` — same first-responder gate.
///
/// This is the MAIN garbage channel: GPUI's key-event handling sends
/// non-printing keys (arrows: no key_char, no modifiers) through
/// `[inputContext handleEvent:]` (gpui-fast-macos `handle_key_event`), and
/// that input-context machinery consults the window's ACTIVE session —
/// owned by the WKContentView while the page has focus — delivering the
/// translated arrow as `insertText:` (U+F700–F703 / U+001C–001F) INTO the
/// page instead of GPUIView. Declining here (Bool::NO) lets the event flow
/// on to WKContentView's own `keyDown:` — WebKit's normal path, where the
/// page sees a proper keydown and Monaco moves the caret.
///
/// # Safety
/// `this` must be a GPUIView instance whose class was gated by
/// [`install_for`] (original IMP stashed).
unsafe extern "C-unwind" fn gated_perform_key_equivalent(
    this: *mut AnyObject,
    cmd: objc2::runtime::Sel,
    event: *mut AnyObject,
) -> Bool {
    if std::env::var_os("THEIA_GPUI_KEY_GATE_LOG").is_some() {
        let code: u16 = unsafe { msg_send![event, keyCode] };
        let fr_desc = first_responder_desc(this);
        eprintln!(
            "[key-gate] performKeyEquivalent: code={code} firstResponder={fr_desc} → {}",
            if fr_desc == "GPUIView" { "PASS" } else { "DECLINE" }
        );
    }
    let window: *mut AnyObject = unsafe { msg_send![this, window] };
    if !window.is_null() {
        let first_responder: *mut AnyObject = unsafe { msg_send![window, firstResponder] };
        if first_responder != this {
            return Bool::NO;
        }
    }
    let original = *ORIGINAL_PERFORM_KEY_EQUIV
        .get()
        .expect("key_gate: original performKeyEquivalent IMP not stashed");
    let original: KeyEquivFn = unsafe { std::mem::transmute(original) };
    original(this, cmd, event)
}

/// The ObjC class name of `obj`, or "<null>".
fn class_name_of(obj: *mut AnyObject) -> String {
    if obj.is_null() {
        return "<null>".into();
    }
    // className → NSString*; UTF8String → char*
    let name_obj: *mut AnyObject = unsafe { msg_send![obj, className] };
    let cstr: *const std::ffi::c_char = unsafe { msg_send![name_obj, UTF8String] };
    if cstr.is_null() {
        return "<nil>".into();
    }
    unsafe { std::ffi::CStr::from_ptr(cstr) }.to_string_lossy().into_owned()
}

/// "[first-responder-class]" — the window's first responder's class name.
fn first_responder_desc(this: *mut AnyObject) -> String {
    let window: *mut AnyObject = unsafe { msg_send![this, window] };
    if window.is_null() {
        return "<no-window>".into();
    }
    let first_responder: *mut AnyObject = unsafe { msg_send![window, firstResponder] };
    class_name_of(first_responder)
}

/// Install the keyDown: gate for the content view that actually hosts
/// `webview`. Call once after the webview is built and attached (e.g. in
/// TheiaWindow::new): climbs WKWebView → composition surface NSView → …
/// until the GPUIView content view, then swizzles THAT instance's class.
pub fn install_for(webview: &wry::WebView) {
    use wry::WebViewExtMacOS as _;
    if std::env::var_os("THEIA_GPUI_KEY_GATE").is_some_and(|v| v == "0") {
        eprintln!("[key-gate] disabled (THEIA_GPUI_KEY_GATE=0) — arrow-key re-entry may reproduce");
        return;
    }
    let wk = webview.webview();
    // Climb from just above the WKWebView (the composition surface NSView)
    // up to the GPUIView content view that actually hosts it.
    let mut view: *mut AnyObject = unsafe { msg_send![&*wk, superview] };
    let mut gpui_view: *mut AnyObject = std::ptr::null_mut();
    let mut chain = String::new();
    while !view.is_null() {
        let name = class_name_of(view);
        if name == "GPUIView" {
            gpui_view = view;
            break;
        }
        if !chain.is_empty() {
            chain.push_str(" → ");
        }
        chain.push_str(&name);
        view = unsafe { msg_send![view, superview] };
    }
    let Some(view) = (unsafe { gpui_view.as_ref() }) else {
        eprintln!("[key-gate] no GPUIView above the webview (chain: {chain}) — keyboard gate NOT installed");
        return;
    };
    let class: &AnyClass = view.class();
    let Some(method) = class.instance_method(sel!(keyDown:)) else {
        eprintln!(
            "[key-gate] {} has no keyDown: — keyboard gate NOT installed",
            class.name().to_string_lossy()
        );
        return;
    };
    let original = method.implementation();
    if ORIGINAL_KEY_DOWN.set(original).is_err() {
        return; // already installed
    }
    let gate: KeyDownFn = gated_key_down;
    let gate: Imp = unsafe { std::mem::transmute(gate) };
    let _previous = unsafe { method.set_implementation(gate) };

    // Gate performKeyEquivalent: as well — the MAIN garbage channel (see
    // gated_perform_key_equivalent docs).
    if let Some(method) = class.instance_method(sel!(performKeyEquivalent:)) {
        let original = method.implementation();
        if ORIGINAL_PERFORM_KEY_EQUIV.set(original).is_ok() {
            let gate: KeyEquivFn = gated_perform_key_equivalent;
            let gate: Imp = unsafe { std::mem::transmute(gate) };
            let _previous = unsafe { method.set_implementation(gate) };
            eprintln!(
                "[key-gate] {} keyDown: + performKeyEquivalent: gated (chain: WKWebView → {chain} → GPUIView; first-responder only — drops/declines webview key re-entry)",
                class.name().to_string_lossy()
            );
        }
    }
}
