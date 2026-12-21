/**
 * capabilities.ts — the §10 host-capability declarations injected into the
 * artifact pane on every dom-ready (the host-declared adaptation surface;
 * undeclared = stock behavior).
 *
 * Kept in its own file because it is a CONTRACT SURFACE, not window code: each
 * block here names a face the artifact implements (packages/access/src/browser/
 * host/*), and reading the host's whole declaration in one place is what makes
 * "did we declare X?" answerable without reading the window module.
 *
 * NOTE on `workbench.fontAliasing`: deliberately NOT declared. The artifact
 * registers it as a real preference (the user may set it in their own
 * settings.json), but on this product's target displays the DEFAULT rendering
 * (subpixel, the heavier look) is the one the owner picked — the grayscale
 * 'antialiased' look reads thinner; undeclared = the platform default wins.
 */
import { APPEARANCE_SINK, CAPABILITIES_GLOBAL, HOST_ENVIRONMENT } from '../../contract/index';

/** The declaration block for ONE window. `titleLabel` = the machine's name (the
 *  human label the server list shows), or '' when the window shows no machine. */
export const capabilitiesJs = (titleLabel: string) => `(function () {
    var caps = window.${CAPABILITIES_GLOBAL} = Object.assign(window.${CAPABILITIES_GLOBAL} || {}, {
        // ENVIRONMENT FACTS (contract/index.ts): the artifact depends on these
        // as much as on the names above, so changing one must move ecore.
        // engine is checked against the installed Electron at build time.
        // (No backticks in this block: the whole thing is a template literal.)
        origin: '${HOST_ENVIRONMENT.origin}',
        csp: '${HOST_ENVIRONMENT.csp}',
        titleBar: '${HOST_ENVIRONMENT.titleBar}',
        engine: '${HOST_ENVIRONMENT.engine}',
        appearance: { version: 1, prefs: { 'editor.fontSize': 15 } },
        // The application menu bar is drawn by THIS host (macOS system bar /
        // in-window bar), so the artifact must not add its DOM menu bar.
        // Clearing on switch is host-driven — see servers/menu.ts.
        menubar: 'v1',
        // Right-click menus are drawn by THIS host (native Menu.popup), the
        // artifact only serializes the tree and reports index paths back.
        ctxmenu: 'v1',
        // The host window runs titleBarStyle 'hiddenInset' — no native title
        // bar, so the ARTIFACT's own title strip (the top panel) is the drag
        // region. The host DECLARES, never injects CSS: the selector knowledge
        // lives with the artifact (packages/access/src/browser/host/host-window-drag.ts).
        windowDrag: 'v1',
        // ONE window per machine: the artifact degrades every new-window request
        // that is NOT an external link into an in-place reload (File > New Window
        // empties this window, Open Workspace switches it) — see
        // packages/access/src/browser/host/host-window-service.ts. External links
        // still go through window.open BY DESIGN (the artifact hands them to the
        // host, it does not try to open them); the host adjudicates them in
        // theia/window.ts (setWindowOpenHandler) and protocol §6a says why.
        windows: 'single',
        // WHICH MACHINE this window shows. The artifact's own title strip
        // (packages/access/src/browser/host/title-bar.ts) prefixes the label to
        // the window title, so a frameless window still answers "where am I".
        // A FUNCTION of the session, not a constant: one machine = one window,
        // and the label differs per window of the same host process. Undeclared
        // (any other host shape) = the artifact's own template text only.
        title: { version: 1, label: ${JSON.stringify(titleLabel)} },
        updateAppearance: function (prefs) {
            var c = window.${CAPABILITIES_GLOBAL};
            if (c.${APPEARANCE_SINK}) { c.${APPEARANCE_SINK}(prefs); return; }
            c.appearance = c.appearance || { version: 1 };
            c.appearance.prefs = Object.assign(c.appearance.prefs || {}, prefs);
        }
    });
    caps.updateAppearance(caps.appearance.prefs);
})();`;
