// host-window-service.ts — make new-window requests survive hosts that
// (the host- family: a `__theiaHostCapabilities` face — see host-capabilities.ts).
// cannot open windows, by degrading them to in-place reloads.
//
// The seam: browser-window-module binds
//   bind(DefaultWindowService).toSelf()
//   bind(WindowService).toService(DefaultWindowService)
//   bind(FrontendApplicationContribution).toService(DefaultWindowService)
// so every workbench consumer holds a redirect to the CONCRETE class —
// rebinding that identifier (host-adaptation-module.ts) swaps the implementation
// under all of them. Upstream's own flavor swap is the same play on the same
// base: the electron window module binds ElectronWindowService, also a
// DefaultWindowService subclass (so the base's property injections
// corePreferences / contributions / logger survive a subclass binding).
//
// Who calls openNewWindow (frontend census, 1.76 — re-checked on 1.78,
// unchanged: WorkspaceService.openNewWindow is still the only
// external-agnostic caller; ai-mcp / welcome-widget / http-open-handler
// all pass { external: true }): exactly ONE external-
// agnostic caller — WorkspaceService.openNewWindow, the workspace-switch
// family (Open Workspace from File... / Open Recent / File > Open Workspace),
// which builds the URL as location.href + new fragment — plus this class's
// own openNewDefaultWindow ('#!empty' = File > New Window). Everything else
// passes { external: true } (http-open-handler, about-dialog, ...) and is
// OUT OF SCOPE here: external links are the HOST's jurisdiction, because a
// null return cannot distinguish "denied" from "the host opened it
// elsewhere" (an OS-browser bridge answers Deny after opening the system
// browser — the page still sees null, correctly).
//
// Two layers, one override:
// 1. HOST DECLARATION (proactive): a single-window host declares
//      window.__theiaHostCapabilities = { ..., windows: 'single' }
//    at document start of every navigation (host.rs init script — the same
//    object and the same discipline as the ctxmenu 'v1' declaration the
//    native menu bridge uses; exact-match semantics, re-read per call, never
//    latched). Declared → we never attempt window.open at all: the switch
//    happens in place.
// 2. SOUND PROBE (reactive): an undeclared host gets the stock attempt — but
//    made decidable. Stock opens with 'noopener' and discards the return;
//    'noopener' makes the return null BY SPEC even when the window opened,
//    so no caller can ever tell "opened" from "denied". That is what killed
//    the stock fallback ("Fall back to reloading the current window in case
//    the browser has blocked the new window" — dead code, its null return
//    discarded), and a naive null probe on top of stock misreads OPENED as
//    denied — empirically: a gesture-less window.open in headless Chrome
//    opened a real popup, still returned null, and a null probe on top of it
//    double-opened (popup plus in-place reload of the original, whose
//    background-tab boot then stalled at requestAnimationFrame). So we drop
//    'noopener': the return is then a real verdict — WindowProxy = opened
//    (we sever the opener ourselves, w.opener = null, which is what
//    'noopener' does), null = denied (popup blocker; webview host without a
//    new-window handler) → THROW, and the stock catch does the rest. The
//    throw keeps stock's logger.error: that edge is a genuine failure of the
//    expected path.
//
// The declared path deliberately does NOT throw — it is the single-window
// host's NORMAL path, and the stock catch would log an error on every
// workspace switch before reloading.
//
// Same-document guard: only location.href + fragment variants switch in
// place (the only shape both non-external callers produce). A fragment-less
// URL must NOT take this path — reloading without a fragment would fall
// back to the RECENTS workspace at boot (doGetDefaultWorkspaceUri) and
// silently switch the user's workspace. Anything unexpected falls through
// to the stock attempt, probe still armed.
//
// Consequence for File > New Window ('#!empty'): in a single-window host it
// empties THIS window — the fragment is the explicit empty-workbench marker
// (doGetDefaultWorkspaceUri clears it and boots the empty state) — instead
// of opening a second one. One rule, no special cases: this host has one
// window; everything that would open another happens here.

import { injectable } from '@theia/core/shared/inversify';
import { DefaultWindowService } from '@theia/core/lib/browser/window/default-window-service';
import { NewWindowOptions } from '@theia/core/lib/common/window';
import type { HostCapabilities } from './host-capabilities';

declare global {
    // Shape-identical to the declaration in host-context-menu-renderer.ts and
    // host-appearance.ts: TS requires duplicate global property declarations to
    // match, and each file must carry it (esbuild compiles the graph per-file;
    // skipLibCheck hides but does not heal a mismatch). The shape itself lives
    // in host-capabilities.ts.
    interface Window {
        __theiaHostCapabilities?: HostCapabilities;
    }
}

@injectable()
export class HostWindowService extends DefaultWindowService {

    /** Re-read per call, never latched — same discipline as the menu renderer. */
    protected get singleWindowHost(): boolean {
        return window.__theiaHostCapabilities?.windows === 'single';
    }

    override openNewWindow(url: string, options?: NewWindowOptions): undefined {
        if (options?.external) {
            return super.openNewWindow(url, options);   // external: host jurisdiction, stock verbatim
        }
        if (this.singleWindowHost && this.switchInPlace(url)) {
            return undefined;   // host declared single-window — never attempt
        }
        // No 'noopener' here — it nulls the return even on success, making
        // open-vs-denied undecidable (see header). The opener is severed
        // manually below instead, which is what 'noopener' would have done.
        let opened: Window | null;
        try {
            opened = window.open(url);
        } catch {
            opened = null;   // some webview hosts throw synchronously on window.open
        }
        if (opened) {
            try { opened.opener = null; } catch { /* already severed */ }
            return undefined;
        }
        // The one thing stock got wrong: a denied open is silent. Throw so the
        // caller's designed fallback ("...in case the browser has blocked the
        // new window") finally fires.
        throw new Error(`host denied the new window: ${url}`);
    }

    /**
     * Re-render THIS window at the target's fragment: the fragment carries
     * the next workspace (or the '!empty' marker), and the boot re-reads it
     * (doInit → hash → workspace root / empty workbench). Returns false —
     * leaving the stock attempt armed — for anything that is not a plain
     * location.href + fragment variant.
     */
    private switchInPlace(url: string): boolean {
        let target: URL;
        try {
            target = new URL(url, window.location.href);   // base: openNewDefaultWindow passes a bare '#!empty'
        } catch {
            return false;
        }
        const sameDocument = target.origin === window.location.origin
            && target.pathname === window.location.pathname
            && target.search === window.location.search
            && target.hash.length > 1;   // '' would reload to the RECENTS workspace (doGetDefaultWorkspaceUri)
        if (!sameDocument) {
            return false;
        }
        window.location.hash = target.hash;   // fragment-only assignment does NOT reload…
        window.location.reload();              // …so force it: the boot must re-read the fragment
        return true;
    }
}
