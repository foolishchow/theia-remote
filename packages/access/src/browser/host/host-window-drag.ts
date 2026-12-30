// *****************************************************************************
// host-window-drag.ts — make the workbench's OWN title strip the window's drag
// region, for hosts that run their window without a native title bar.
//
// Why this face exists: a host may open its window frameless (Electron
// `titleBarStyle: 'hiddenInset'` in packages/electron, owner call 2026-12-16).
// On macOS the ONLY drag mechanism for such a window is
// `-webkit-app-region` in web content — Electron's `titleBarOverlay` only
// exposes the CSS env vars there, it does not drag (checked against Electron
// #29253). Theia itself expects exactly this split: its stock bundle.css ships
// the no-drag OPT-OUT for the quick-input overlay (`.quick-input-widget`)
// while never adding a drag — the drag surface is the WINDOW OWNER's to
// declare, the interactive opt-outs are the artifact's.
//
// The channel is the family's (ctxmenu / windows / menubar / appearance): the
// host declares
//     window.__theiaHostCapabilities.windowDrag  (presence, never a version)
// at document start of every navigation. Undeclared → this contribution does
// NOTHING — the page stays byte-identical to stock (the property is inert in
// a plain browser and unimplemented in wry, so those hosts never declare).
// The host declares, never injects CSS: the selector knowledge lives HERE,
// with the artifact that owns the node.
//
// What becomes draggable: the shell's TOP PANEL, reached through the typed
// API (`app.shell.topPanel`), not a hardcoded selector. In a menubar host the
// panel is the empty themed strip above the workbench (host-menu-bar.ts keeps
// the DOM menu bar out of it); in a stock-shaped host the panel carries the
// DOM menu bar, whose items opt out with a descendant no-drag rule — a single
// node style cannot express that for the bar's dynamic items, hence a
// <style> element carrying the panel's runtime id.
//
// Read ONCE, at onStart — the same lifecycle slot where host-menu-bar.ts
// reads `menubar` (stock appendMenu is onStart-driven,
// browser-menu-plugin.js). Unlike ctxmenu/menubar there is no per-use
// re-check to do: a window's title-bar shape is not runtime state, and a
// host that changes it reloads the document (the declaration rides every
// navigation anyway).
// *****************************************************************************

import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { FrontendApplication } from '@theia/core/lib/browser/frontend-application';
import type { HostCapabilities } from './host-capabilities';

declare global {
    // Same rule as host-context-menu-renderer.ts / host-window-service.ts:
    // every reader carries the declaration, and all of them must resolve to the
    // same type (host-capabilities.ts).
    interface Window {
        __theiaHostCapabilities?: HostCapabilities;
    }
}

/** The DOM menu bar's widget class — Lumino's, stable across Theia's own CSS.
 *  Only relevant for a host that declares windowDrag but keeps the DOM menubar
 *  (no `menubar` declaration): its items must stay clickable. */
const DOM_MENU_BAR_SELECTOR = '.lm-MenuBar';

@injectable()
export class HostWindowDragContribution implements FrontendApplicationContribution {

    onStart(app: FrontendApplication): void {
        if (!window.__theiaHostCapabilities?.windowDrag) {
            return; // undeclared = stock: nothing applied, byte-identical page
        }
        const panelId = app.shell.topPanel.node.id;
        const style = document.createElement('style');
        style.id = 'theia-host-window-drag';
        style.textContent = `#${panelId}{-webkit-app-region:drag}`
            + `\n#${panelId} ${DOM_MENU_BAR_SELECTOR}{-webkit-app-region:no-drag}`;
        document.head.appendChild(style);
    }
}
