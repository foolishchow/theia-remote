/**
 * contract/index.ts — the names the shell and the artifact agree on, and the
 * environment facts they depend on.
 *
 * WHY THIS DIRECTORY EXISTS: `ecore` is the hash of this surface, and a change
 * to it means "this shell does not support that frontend" — a hard refusal.
 * That is only honest if the surface is complete, so every name that crosses
 * the boundary is declared here and the files that use them import from here.
 * A bare literal outside this directory is a name that can change without
 * moving `ecore`, which is exactly the failure this file prevents. The gate
 * that enforces it is `scripts/check-contract.mjs` (bare literals) plus its
 * completeness half (every name the artifact reads must exist here).
 *
 * WHAT IS DELIBERATELY NOT HERE: `ipc.ts`, `ipc-transport.ts`, `vhost.ts`,
 * `menu.ts` — the implementations. Their behaviour is not the contract; the
 * names and shapes they speak are. Hashing whole implementations would make a
 * comment edit look like an incompatibility.
 */

/** The declaration object the shell writes into the pane (`window.__theiaHostCapabilities`). */
export const CAPABILITIES_GLOBAL = '__theiaHostCapabilities';

/** The appearance sink the artifact registers on that object. */
export const APPEARANCE_SINK = '__handleAppearance';

/** Capability keys — one per face the artifact implements
 *  (`packages/access/src/browser/host/*`). Undeclared = stock behaviour. */
export const CAPABILITY_KEYS = {
    appearance: 'appearance',
    menubar: 'menubar',
    ctxmenu: 'ctxmenu',
    windowDrag: 'windowDrag',
    windows: 'windows',
    title: 'title',
    updateAppearance: 'updateAppearance',
} as const;

/**
 * ENVIRONMENT FACTS. `ecore` collects names, but the artifact also depends on
 * facts that are not names: the pane's origin shape, whether a CSP is injected,
 * whether the window has a native title bar, and which renderer engine runs the
 * bundle. Upgrading Electron can remove an API an old frontend calls, and
 * `ecore` would never move if these were left undeclared. They are declared
 * here so that changing any of them moves `ecore` — and `package.mjs` checks
 * `engine` against the installed Electron at build time, so the declaration
 * cannot drift from what actually ships.
 */
export const HOST_ENVIRONMENT = {
    /** `http://<uid>.localhost/` — Chromium treats *.localhost as a secure
     *  context; there is no listening socket. See main/theia/vhost.ts. */
    origin: 'vhost-uid',
    /** The host injects no Content-Security-Policy of its own. */
    csp: 'none',
    /** `titleBarStyle: 'hiddenInset'` — no native title bar, so the artifact's
     *  top strip is the drag region (declared as `windowDrag: 'v1'`). */
    titleBar: 'hiddenInset',
    /** Renderer engine major. `package.mjs` refuses to ship when this disagrees
     *  with the installed Electron — an undeclared engine bump would silently
     *  break old frontends. */
    engine: 'electron-36',
} as const;

/** Main ← page: the line-oriented channel the preload forwards `window.ipc` onto. */
export const IPC_CHANNEL = 'theia-host-ipc';

/** The page-side verb the preload exposes (`wry`'s face; Electron has no such global). */
export const IPC_GLOBAL = 'window.ipc';

/** Verbs on that channel. The trailing space is part of the wire format: the
 *  line is `<verb><json>` and the parser slices by verb length. */
export const VERB_MENUBAR = 'menubar ';
export const VERB_CTXMENU = 'ctxmenu ';
export const VERB_CTXMENU_CLOSE = 'ctxmenu-close ';

/** Main → page callbacks, evaluated in the pane. */
export const CB_NATIVE_MENU_SELECT = '__theiaNativeMenuSelect';
export const CB_NATIVE_MENU_CLOSED = '__theiaNativeMenuClosed';
/** Produced by BOTH ipc.ts and menu.ts — two producers, one name. */
export const CB_MENUBAR_SELECT = '__theiaMenuBarSelect';

/** The byte duplex: `window.__theiaHostTransport` (WS over IPC, no socket in the pane). */
export const TRANSPORT_GLOBAL = '__theiaHostTransport';
export const TRANSPORT_OPEN = 'theia-transport:open';
export const TRANSPORT_SEND = 'theia-transport:send';
export const TRANSPORT_CLOSE = 'theia-transport:close';
export const TRANSPORT_DATA = 'theia-transport:data';
export const TRANSPORT_CLOSED = 'theia-transport:closed';

/** Every literal that must not appear bare outside this directory.
 *  Plain literals on purpose: `scripts/check-contract.mjs` reads this list with
 *  a regex (it cannot import TypeScript), and a list it can read is a list it
 *  can enforce. Keep it in step with the declarations above — the gate also
 *  checks the other direction (every name the artifact reads must be here). */
export const CONTRACT_NAMES = [
    '__theiaHostCapabilities',
    '__handleAppearance',
    'appearance',
    'menubar',
    'ctxmenu',
    'windowDrag',
    'windows',
    'title',
    'updateAppearance',
    'theia-host-ipc',
    'window.ipc',
    'menubar ',
    'ctxmenu ',
    'ctxmenu-close ',
    '__theiaNativeMenuSelect',
    '__theiaNativeMenuClosed',
    '__theiaMenuBarSelect',
    '__theiaHostTransport',
    'theia-transport:open',
    'theia-transport:send',
    'theia-transport:close',
    'theia-transport:data',
    'theia-transport:closed',
] as const;
