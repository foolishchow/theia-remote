/**
 * window.ts — TheiaWindow: the artifact pane in its own top-level window.
 *
 * WHO THIS SERVES: the artifact page. The window is a frame around it and
 * nothing else — the boot/switch POLICY (which target, when to open, when to
 * close) stays in main.ts. 1440x900, `hiddenInset` (the artifact's own top panel
 * is the drag region — host-window-drag.ts), normal title bar retired.
 *
 * NO TCP ORIGIN (P-020): the pane's origin is the machine's vhost
 * `<uid>.localhost` (theia/vhost.ts answers it through http interception). The
 * fixed-port listener of the relay era is gone; the shell binds no port at all.
 *
 * REGISTRY, NOT A SINGLETON (W1 of the multi-window line): a window's identity
 * is its synthetic `id` — NOT the webContents id, because `replaceView` swaps
 * the renderer on every switch (a webContents id is per-DOCUMENT, and keying by
 * it would lose the window on the first switch). `activeTheiaWindow()` is the
 * window host chrome acts on (today: the only one that exists; with multiple
 * windows it becomes the last FOCUSED IDE window — the same pointer the menu
 * bar follows). Everything else is already per-window by construction: the two
 * data planes resolve their machine from the request / dial URL (vhost uid,
 * `ipc-transport.getTarget`), never from a shared pointer.
 *
 * Closing this window = DISCONNECT (owner call 2026-12-17): the renderer's pipes
 * die with it; `current` and the config stay — a row click / dock activation
 * reopens (see main.ts switchTo / activate).
 */
import { shell } from 'electron';
import type { BaseWindow, WebContentsView } from 'electron';
import { createViewWindow, type ViewSpec, type ViewWindow } from '../shared/view-window';
import { capabilitiesJs } from './capabilities';
import type { EdgeTarget, MachineRef } from '../shared/target';
import { log } from '../shared/log';
import { windowWorkArea } from '../shared/display';

export interface TheiaWindowContext {
    /** the product name (UA strip + window title) — one source of truth (main.ts) */
    appName: string;
    icon: string;
    /** the artifact's preload (the native-menu IPC channel + the transport) */
    preload: string;
    /** the page's half of the menu bar is gone (navigation / renderer death /
     *  switch). The BAR is host chrome and belongs to servers/menu.ts, so this
     *  window ASKS; main.ts wires the two. The webContents id names WHICH pane
     *  (with two windows open, "the" page is ambiguous). */
    onPageMenuClear: (reason: string, webContentsId: number) => void;
}

/** What ONE window shows: the pane's origin and the machine behind it. Passed in
 *  at mount time (open or switch) — deliberately NOT a mutable field on the
 *  shared context: that made "which machine is this window on" a piece of
 *  window state hiding in a host-wide object. */
export interface TheiaPane {
    /** the machine's `<uid>.localhost` vhost origin (theia/vhost.ts answers it) */
    url: string;
    /** the machine this pane serves (the host's `EdgeTarget`, not the display
     *  projection: main.ts keeps its own session pointer in sync from it) */
    session?: EdgeTarget;
}

/** One Theia window: the frame, its live pane, and the machine it shows. */
export interface TheiaWindow {
    /** host-side identity (see the header: stable across remounts) */
    readonly id: number;
    readonly vw: ViewWindow;
    /** the machine this window is on (undefined only before a session binds) */
    session?: EdgeTarget;
}

const windows = new Map<number, TheiaWindow>();
let nextWindowId = 1;
/** The window host chrome acts on (W1: the only one; multi-window: last focused). */
let activeId: number | undefined;

const lastWindowId = (): number | undefined => [...windows.keys()].pop();

/** The window host chrome acts on (title / menu / popup anchor). */
export const activeTheiaWindow = (): TheiaWindow | undefined =>
    activeId === undefined ? undefined : windows.get(activeId);

/** Which of MY windows owns this webContents (undefined = not a pane of mine).
 *  This is the ownership test every page-originated message must pass — a
 *  secondary window / a dead renderer must not write the global menu bar. */
export const theiaWindowOf = (webContentsId: number): TheiaWindow | undefined => {
    for (const win of windows.values()) {
        if (!win.vw.view.webContents.isDestroyed() && win.vw.view.webContents.id === webContentsId) {
            return win;
        }
    }
    return undefined;
};

export const getTheiaWindow = (): BaseWindow | undefined => activeTheiaWindow()?.vw.window;
export const getTheiaView = (): WebContentsView | undefined => activeTheiaWindow()?.vw.view;
/** The pane that owns a webContents (the sender's own view — bounds, popup anchor). */
export const theiaViewOf = (webContentsId: number): WebContentsView | undefined =>
    theiaWindowOf(webContentsId)?.vw.view;
/** Every live Theia window (oldest first). The fleet-view read side: who shows
 *  which machine, and how many windows are open. */
export const theiaWindows = (): TheiaWindow[] => [...windows.values()];

/** Make `id` the window host chrome acts on. Driven by FOCUS (main.ts wires the
 *  window's `focus` event here): the bar follows the document the user is in. */
export function activateTheiaWindow(id: number): void {
    if (windows.has(id)) {
        activeId = id;
    }
}

/** The title for the window: the app name + the session target. Kept in ONE
 *  place so main.ts's boot / switch / rename paths and this module never
 *  drift. */
export function theiaWindowTitle(ctx: TheiaWindowContext, session: MachineRef): string {
    return `${ctx.appName} — ${session.name} (${session.host}:${session.port})`;
}

// ---------------------------------------------------------------------------
// New windows and external links (protocol §6a; every call site was
// inventoried before this hook was written)
//
// Everything the page can do to make a window lands on ONE Electron hook,
// because the artifact has exactly four `window.open` call sites:
//
//   A1 DefaultWindowService.openNewWindow    — the general verb (9 callers)
//   A2 DefaultSecondaryWindowService         — `secondary-window.html`, DESIGNED
//   A3 xterm's OSC link provider             — window.open() THEN location.href
//   A4 our own HostWindowService             — degraded to a reload by
//                                              `windows:'single'` (capabilities.ts)
//
// The split that matters is `{ external: true }` (HttpOpenHandler, the about
// dialog, MCP OAuth, the plugin `vscode.env.openExternal` bridge) versus the
// workspace-switch family. That flag is ARTIFACT-INTERNAL — this hook only ever
// gets a URL — so the verdict is by URL, and §6a states the host's obligations
// in exactly those terms.
//
// Deny-by-default is not enough, for two concrete reasons:
//   * §6's secondary window IS a `window.open` (same-origin, pathname
//     `secondary-window.html`) — the shell has always allowed it by NOT having a
//     handler at all, so a naive deny kills a designed feature.
//   * xterm's terminal links start with an EMPTY `window.open()` and only then
//     navigate the child, so the URL is not in `details` at all.
// Hence three outcomes: allow (secondary window), adopt (blank window, decide on
// its first navigation), deny (everything else, external ones handed to the OS).
const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:']);
const SECONDARY_WINDOW_PATHNAME = '/secondary-window.html';
/** An adopted blank window that never navigates is a leak: close it. */
const BLANK_WINDOW_TTL_MS = 3000;
/** Test apparatus: a probe must not launch a real browser on the test machine. */
const SUPPRESS_EXTERNAL = process.env.THEIA_REMOTE_NO_OPEN_EXTERNAL === '1';

/** The host's answer to "the page wants a new window at `url`". */
type Verdict = 'allow' | 'deny';

function openInSystemBrowser(url: string): void {
    log(`[external] open in system browser — ${url}`);
    if (SUPPRESS_EXTERNAL) {
        log('[external] suppressed (THEIA_REMOTE_NO_OPEN_EXTERNAL=1)');
        return;
    }
    void shell.openExternal(url).catch((e: unknown) => {
        log(`[external] failed — ${e instanceof Error ? e.message : String(e)}`);
    });
}

function parseUrl(url: string, base: string): URL | undefined {
    try {
        return new URL(url, base);
    } catch {
        return undefined;
    }
}

function originOf(url: string): string | undefined {
    return parseUrl(url, url)?.origin;
}

/** The verdict for a `window.open` the page issued. Logs every outcome: the
 *  probe asserts these lines verbatim (E8-E10). */
function adjudicateNewWindow(wc: Electron.WebContents, url: string): Verdict {
    // A3: the page opened a BLANK window and will navigate it next. The URL is
    // not knowable here; the child's first navigation is (see did-create-window).
    if (url === 'about:blank') {
        log('[external] blank window — adopted, the next navigation decides');
        return 'allow';
    }
    const target = parseUrl(url, wc.getURL());
    if (!target) {
        log(`[external] denied a new window with an unparsable url — ${url.slice(0, 80)}`);
        return 'deny';
    }
    const own = originOf(wc.getURL());
    if (own !== undefined && target.origin === own) {
        // §6: the ONE same-origin window the artifact may legitimately ask for.
        if (target.pathname.endsWith(SECONDARY_WINDOW_PATHNAME)) {
            log('[external] allowed the secondary window (protocol §6)');
            return 'allow';
        }
        // Everything else same-origin = a second workbench on the same machine,
        // which is exactly what `windows:'single'` exists to prevent (§6a).
        log(`[external] denied a same-origin new window — ${target.pathname} (one machine = one window)`);
        return 'deny';
    }
    if (EXTERNAL_SCHEMES.has(target.protocol)) {
        openInSystemBrowser(target.toString());
        return 'deny';
    }
    log(`[external] denied a new window — ${url.slice(0, 80)}`);
    return 'deny';
}

/** The pane's wire hygiene and diagnostics. Runs on EVERY mount (open and
 *  switch) — the new renderer needs all of it again. */
function preparePane(ctx: TheiaWindowContext, wc: Electron.WebContents, titleLabel: string): void {
    // UA hygiene — this is what gives the pane its TITLE BAR. Electron's default
    // UA carries `Electron/<ver>`, and Theia's frontend sniffs it (`isElectron`)
    // to switch into VS Code's native-titlebar mode: it hides the workbench
    // title bar + in-page menu bar and expects the HOST to supply a native menu.
    // This host supplies no Theia electron bridge (no `electronTheiaCore`
    // preload, and the artifact ships no ElectronMainMenuFactory), so the sniffed
    // path leaves a workbench with no title bar at all — the opposite of the
    // web/gpui forms, whose plain-browser UA gets the in-page one. Strip the
    // tokens and the page renders the browser path: same DOM as web/gpui.
    // The app token is DERIVED from ctx.appName: hardcoding it would silently
    // stop matching the day the product is renamed, and a UA that still carries
    // the app token puts the workbench straight back into the empty-title-bar
    // state. `app.setName` also feeds the Dock name, About panel and window
    // title, so there is exactly one place the product name lives.
    wc.setUserAgent(
        wc.getUserAgent()
            .replace(/\s*Electron\/\S+/, '')
            .replace(new RegExp(`\\s*${ctx.appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/\\S+`, 'i'), ''),
    );
    // diagnostic: forward renderer console → stdout (the workbench reports
    // plugin/frontend errors here, not in the main process).
    wc.on('console-message', (_e, _level, message, line, sourceId) => {
        log(`[renderer] ${message} (${sourceId}:${line})`);
    });
    // A RELOAD is a new document too (G2.7 reloads the pane): its menu revision
    // restarts at 1, so the bar must drop the dead document's half or it would
    // reject every push from the new one as out-of-order.
    wc.on('did-start-navigation', (_e, url, _inPlace, isMainFrame) => {
        if (isMainFrame) {
            ctx.onPageMenuClear(`navigating to ${String(url).slice(0, 64)}`, wc.id);
        }
    });
    // The renderer died (crash or a destroyed view): its menu half is dead with
    // it. ONE handler for both the bar's state and the diagnostic.
    wc.on('render-process-gone', (_e, details) => {
        log(`[menubar] workbench renderer gone (${details.reason}) — menu cleared`);
        ctx.onPageMenuClear('renderer gone', wc.id);
        log(`[renderer] GONE: ${details.reason}`);
    });
    wc.on('dom-ready', () => {
        void wc.executeJavaScript(capabilitiesJs(titleLabel)).catch(e => {
            log(`capability injection failed: ${e instanceof Error ? e.message : String(e)}`);
        });
    });
    // New windows (W5): one hook, three outcomes — see the block above.
    wc.setWindowOpenHandler(({ url }) => ({ action: adjudicateNewWindow(wc, url) }));
    // The adopted BLANK window (A3): its first navigation carries the real URL.
    // Every other allowed window (the secondary one) is left completely alone.
    wc.on('did-create-window', (child, details) => {
        if (details.url !== 'about:blank') {
            log(`[external] child window allowed — ${String(details.url).slice(0, 64)}`);
            return;
        }
        child.hide();   // adopted, not shown: it only exists to carry one URL
        const close = (why: string): void => {
            log(`[external] closing the adopted blank window (${why})`);
            if (!child.isDestroyed()) {
                child.destroy();
            }
        };
        const watchdog = setTimeout(() => close(`no navigation within ${BLANK_WINDOW_TTL_MS}ms`), BLANK_WINDOW_TTL_MS);
        child.on('closed', () => clearTimeout(watchdog));
        child.webContents.on('will-navigate', (event, url) => {
            event.preventDefault();
            clearTimeout(watchdog);
            const target = parseUrl(url, wc.getURL());
            if (target && EXTERNAL_SCHEMES.has(target.protocol)) {
                openInSystemBrowser(target.toString());
            } else {
                log(`[external] blank window refused a non-external navigation — ${url.slice(0, 80)}`);
            }
            close('navigated');
        });
    });
    // A pane is a SESSION: renderer-initiated navigation away from our own
    // origin would replace the workbench with someone else's page. `loadURL`
    // (boot, switch) does not fire this — only the page can.
    wc.on('will-navigate', (event, url) => {
        const target = parseUrl(url, wc.getURL());
        const own = originOf(wc.getURL());
        if (!target || (own !== undefined && target.origin === own)) {
            return;   // in-app navigation: the page's business
        }
        event.preventDefault();
        if (EXTERNAL_SCHEMES.has(target.protocol)) {
            openInSystemBrowser(target.toString());
        } else {
            log(`[external] refused to navigate the workbench away — ${url.slice(0, 80)}`);
        }
    });
}

const paneSpec = (ctx: TheiaWindowContext, pane: TheiaPane): ViewSpec => ({
    preload: ctx.preload,
    load: { url: pane.url },
    prepare: wc => preparePane(ctx, wc, pane.session?.name ?? ''),
    onLoadError: e => log(`IDE load failed: ${e instanceof Error ? e.message : String(e)}`),
});

/** Open a Theia window on `pane`. The [theia] log lines are the size/title
 *  evidence (CDP cannot read a BaseWindow's bounds). The caller owns the menu
 *  bar: applyMenu runs in main.ts, not here. */
const THEIA_WINDOW_SIZE = { width: 1440, height: 900 } as const;

/** Where the Nth window goes: centred, then CASCADED by one step per open
 *  window. Without the step the second window lands exactly on the first and the
 *  user cannot even see that there are two (the OS hides one completely). The
 *  clamp keeps every window inside the work area on a screen that is smaller
 *  than 1440x900. */
function cascadePlacement(): { x: number; y: number; width: number; height: number } {
    // Which screen: the primary display by default. `THEIA_REMOTE_DISPLAY`
    // exists so the gate can drive real windows without taking the keyboard
    // from whoever is sitting at the machine (see shared/display.ts).
    const area = windowWorkArea(THEIA_WINDOW_SIZE.width, THEIA_WINDOW_SIZE.height);
    // Shrunk, not clamped: the placement below already does this, and the window
    // size follows the placement — otherwise a window asked onto a smaller
    // display would hang off its edge and the operator would call the whole
    // feature a lie.
    const width = Math.min(THEIA_WINDOW_SIZE.width, area.width);
    const height = Math.min(THEIA_WINDOW_SIZE.height, area.height);
    if (width !== THEIA_WINDOW_SIZE.width || height !== THEIA_WINDOW_SIZE.height) {
        log(`[display] window shrunk to ${width}x${height} to fit the chosen display`);
    }
    const step = 28 * windows.size;
    const clamp = (v: number, base: number, room: number): number =>
        Math.round(Math.max(base, Math.min(v, base + room)));
    return {
        x: clamp(area.x + (area.width - width) / 2 + step, area.x, area.width - width),
        y: clamp(area.y + (area.height - height) / 2 + step, area.y, area.height - height),
        width,
        height,
    };
}

export function openTheiaWindow(ctx: TheiaWindowContext, pane: TheiaPane): TheiaWindow {
    const id = nextWindowId++;
    const title = pane.session ? theiaWindowTitle(ctx, pane.session) : ctx.appName;
    const vw = createViewWindow({
        ...cascadePlacement(),
        minWidth: 900,
        minHeight: 600,
        title,
        icon: ctx.icon,
        titleBarStyle: 'hiddenInset',
    }, paneSpec(ctx, pane));
    // The REQUESTED size — the probes assert this line and the window only
    // differs from it when THEIA_REMOTE_DISPLAY sent the window to a display
    // that cannot hold it, in which case `[display] window shrunk to …` is
    // logged right before this line. Two lines, one story, no silent resize.
    log('[theia] window 1440x900');
    if (pane.session) {
        log(`[theia] title ${title}`);
    }
    const win: TheiaWindow = { id, vw, session: pane.session };
    windows.set(id, win);
    activeId = id;
    vw.window.on('closed', () => {
        // close = DISCONNECT: the renderer's pipes die with it; `current` and
        // the config stay — a row click reopens (main.ts switchTo).
        // 'closed' fires async: only clear the ref if it is still THIS window
        // (a close-then-open in one tick would otherwise clobber the new one).
        if (windows.get(id) === win) {
            windows.delete(id);
        }
        // ONE line per window, not per teardown: with several windows open the
        // interesting event is which viewer went away (a machine is a resource;
        // closing its viewer does not disconnect it).
        log('[theia] window closed');
        if (activeId === id) {
            activeId = lastWindowId();
        }
    });
    return win;
}

/** Close EVERY Theia window (fleet empty / teardown). Refs drop BEFORE the
 *  close event (the handlers are idempotent); the CALLER clears the page's menu
 *  half first (see main.ts returnToOnboarding — clearing after the close would
 *  race a push). */
export function closeTheiaWindow(): void {
    if (windows.size === 0) {
        return;
    }
    for (const win of [...windows.values()]) {
        windows.delete(win.id);
        win.vw.destroy();
    }
    activeId = undefined;
}

/** Tear the pane down and mount a brand-new one (a switch = a new session, new
 *  document, no stale hash, no history). The old renderer dies here; its menu
 *  half dies FIRST — clearing after the close would race the new page's first
 *  push. */
export function remountTheiaView(ctx: TheiaWindowContext, pane: TheiaPane): void {
    const win = activeTheiaWindow();
    if (!win) {
        return;
    }
    // the OLD renderer's half dies first: clearing after the remount would race
    // the new page's first push.
    ctx.onPageMenuClear('switch', win.vw.view.webContents.id);
    win.vw.replaceView(paneSpec(ctx, pane));
    win.session = pane.session;
}
