/**
 * contract/index.ts — the names the shell and the artifact agree on.
 *
 * WHY THIS DIRECTORY EXISTS: the shell and the artifact are two codebases that
 * share one in-page channel. Without a declared surface, a name can drift
 * silently on one side and the other just stops seeing it — so every name that
 * crosses the boundary is declared here and the files that use them import from
 * here. The gate that enforces it is `scripts/check-contract.mjs` (bare
 * literals) plus its completeness half (every name the artifact reads must
 * exist here).
 *
 * THERE IS NO HASH OF THIS SURFACE AND NO VERSION OF IT. One host serves every
 * artifact version it can load, so a version axis between them is the one thing
 * that cannot exist: the host declares what it has, the artifact reads by
 * presence, and undeclared means stock behaviour. A key would encode the
 * opposite promise ("this shell does not support that frontend") — a refusal the
 * product does not have.
 *
 * WHAT IS DELIBERATELY NOT HERE: `ipc.ts`, `ipc-transport.ts`, `vhost.ts`,
 * `menu.ts` — the implementations. Their behaviour is not the contract; the
 * names and shapes they speak are.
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
 * TOMBSTONE — `HOST_ENVIRONMENT` (origin / csp / titleBar / engine) is deleted.
 * It existed only as hash input for `ecore`; nothing in the artifact ever read
 * it. An unused declaration is not a contract, it is a lie about one.
 */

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
