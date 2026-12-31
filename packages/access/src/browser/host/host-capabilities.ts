// *****************************************************************************
// host-capabilities.ts — the SHAPE of the host-declaration channel, in one
// place.
//
// `window.__theiaHostCapabilities` is the host's only inbound channel: the
// host injects it at document start of every navigation and may re-run the
// same snippet at any time. Every host-adaptation face reads it (context-menu
// renderer, menu bar, window service, appearance, window drag) and TypeScript
// requires the duplicate `Window` property declarations in those files to
// resolve to the SAME type — so the literal lives here and every consumer keeps carrying
// its own
//     __theiaHostCapabilities?: HostCapabilities;
// (the declaration stays per-file on purpose: esbuild compiles the graph per
// file, and skipLibCheck hides but does not heal a mismatch).
//
// PRESENCE, NEVER VERSION. One host serves every artifact version it can load,
// so the declaration cannot carry a version: there is no "the shell must speak
// v1 for this artifact to work". Declared = the host has this face; undeclared =
// stock behaviour.
// *****************************************************************************

/** The `appearance` block: what this host wants the workbench to look like. */
export interface HostAppearanceDeclaration {
    /** Incremental preference payload; `null` clears a key set earlier. Keys:
     *  three Theia preferences (colorTheme / editor.fontSize / editor.fontFamily,
     *  written to Session scope) + two UI keys Theia 1.76/1.78 do not have —
     *  `workbench.fontAliasing` and `workbench.fontFamily` — which the
     *  artifact registers itself and consumes directly as CSS (see
     *  host-appearance.ts). */
    prefs?: Record<string, unknown>;
}

export interface HostCapabilities {
    /** Native context menu bridge (the menu-over-IPC protocol). */
    ctxmenu?: boolean;
    /** 'single' = the host cannot open a second window (switch in place). */
    windows?: string;
    /** Native application menu bar (the menubar-over-IPC protocol).
     *  Declaring it means the host draws the top-level menu itself, so the
     *  artifact adds no DOM menu bar to the shell (host-menu-bar.ts). */
    menubar?: boolean;
    /** The host window runs WITHOUT a native title bar (frameless /
     *  hiddenInset): the artifact's own title strip (the shell's top panel)
     *  becomes the window drag region (host-window-drag.ts). Undeclared =
     *  stock — the page stays byte-identical. */
    windowDrag?: boolean;
    /** Workbench appearance (see host-appearance.ts). */
    appearance?: HostAppearanceDeclaration;
    /**
     * HOST-DEFINED — part of the host's own injection snippet. Hands a payload
     * to the artifact's handler when one is installed, and otherwise falls back
     * to writing `appearance.prefs`, which the artifact reads once ready. The
     * two branches encode the two phases (pre-ready / ready), so re-running the
     * snippet works at any moment without a readiness probe.
     */
    updateAppearance?(prefs: Record<string, unknown>): void;
    /**
     * ARTIFACT-DEFINED — installed only after `preferences.ready`, so its
     * presence means "supported AND ready" (the artifact→host handshake; hosts
     * gate their own appearance UI on it).
     */
    __handleAppearance?(prefs: Record<string, unknown>): void;
}
