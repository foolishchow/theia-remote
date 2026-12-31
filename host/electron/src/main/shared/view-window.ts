/**
 * view-window.ts — the ONE window scaffold (BaseWindow + one full-bleed
 * WebContentsView) shared by all three of this host's windows.
 *
 * WHY SHARED: the three windows (Theia / server list / server form) belong to
 * two different planes (see src/main/README-ish headers: `theia/` = the
 * artifact session surface, `servers/` = host chrome), so no plane can own this
 * — it is a MECHANISM both planes consume, which is exactly what `shared/` is
 * for. Before this file the same 25-line scaffold was copied three times, and
 * the "a closed BaseWindow does NOT destroy its view's webContents — the page
 * lingers as a live CDP target" bug had to be fixed separately in two of them
 * (both `root-caused 2026-12-17`). One copy, one fix.
 *
 * WHAT IT OWNS: window chrome (size / min size / title / icon / title bar /
 * parent), the view mount + resize layout, the destroy-with-the-window
 * discipline, and view replacement (a switch = a brand-new renderer).
 *
 * WHAT IT DOES NOT OWN: anything the caller says. Titles, log lines, window
 * identity (`[theia] window 1440x900`, `[servers] window 380x520`, …), which
 * document to load, and every handler that gives the window its meaning stay
 * with the window that has the consumer. The scaffold logs NOTHING on purpose:
 * the probe asserts on those lines.
 */
import { BaseWindow, WebContentsView } from 'electron';
import type { WebContents } from 'electron';
import { log } from './log';
import { quietChrome, revealWindow } from './quiet';

/** A fresh webContents paints default WHITE until its first frame — against
 *  the dark IDE that reads as a flash. All three windows are chrome. */
const CHROME_BG = '#1e1e1e';

export interface ViewWindowChrome {
    width: number;
    height: number;
    /** placement (omitted = the platform centres the window). The Theia windows
     *  pass a cascade step so a second window does not land exactly on the
     *  first. */
    x?: number;
    y?: number;
    minWidth?: number;
    minHeight?: number;
    /** size the CONTENT, not the outer frame (a view sized to the outer height
     *  runs past the visible area behind the title bar and clips the bottom
     *  row — measured on the form window) */
    useContentSize?: boolean;
    title: string;
    icon?: string;
    /** the host draws no title bar; the page content provides the drag region */
    titleBarStyle?: 'hiddenInset';
    /** child window (floats above its parent, dies with it) */
    parent?: BaseWindow;
}

export interface ViewSpec {
    /** the renderer's preload (the ONLY bridge it gets) */
    preload: string;
    /** `false` = keep answering while occluded. Required for host chrome that
     *  is typed into while the IDE pane covers it (Electron otherwise freezes
     *  or times out the hidden renderer — measured). */
    backgroundThrottling?: boolean;
    /** a local file (host chrome, file://) or an origin URL (the artifact
     *  pane, `<uid>.localhost`) */
    load: { file: string } | { url: string };
    /** last hook before the first load: UA hygiene, diagnostics, capability
     *  declarations that must exist before any page script runs */
    prepare?: (wc: WebContents) => void;
    /** the load failed (the caller owns the wording — the probe reads it) */
    onLoadError?: (error: unknown) => void;
}

export interface ViewWindow {
    readonly window: BaseWindow;
    /** the live view (replaced wholesale by `replaceView`) */
    readonly view: WebContentsView;
    /** tear the current renderer down and mount a brand-new one (a switch =
     *  a new session: new document, no stale hash, no history) */
    replaceView(next: ViewSpec): void;
    /** close the window (its renderer is destroyed by the closed handler) */
    destroy(): void;
}

export function createViewWindow(chrome: ViewWindowChrome, spec: ViewSpec): ViewWindow {
    // quietChrome() is EMPTY unless THEIA_REMOTE_QUIET is set: a normal run keeps
    // the default (visible on creation). A quiet run creates the window hidden and
    // unfocusable, then shows it INACTIVE after the first mount — see quiet.ts.
    const window = new BaseWindow({ ...chrome, ...quietChrome() });

    const layout = (view: WebContentsView): void => {
        const { width, height } = window.getContentBounds();
        view.setBounds({ x: 0, y: 0, width, height });
    };

    const mount = (next: ViewSpec): WebContentsView => {
        const mounted = new WebContentsView({
            webPreferences: {
                preload: next.preload,
                ...(next.backgroundThrottling === false ? { backgroundThrottling: false } : {}),
            },
        });
        mounted.setBackgroundColor(CHROME_BG);
        window.contentView.addChildView(mounted);
        layout(mounted);
        next.prepare?.(mounted.webContents);
        // THE OTHER DIRECTION of the discipline in the 'closed' handler below.
        // A view's webContents can die WITHOUT the page asking to close: CDP's
        // Target.closeTarget, `webContents.destroy()`, a renderer swap. Electron
        // then fires `destroyed` and leaves the BaseWindow standing — an EMPTY
        // window (measured 2026-12-17: the CDP target vanished, the window stayed
        // up, `closed` never fired). A window whose document is gone has nothing
        // to show. Deferred one macrotask (a timer, NOT setImmediate: closing from
        // inside the `destroyed` event hangs the app — measured), because a SWITCH
        // destroys the old webContents on purpose and by then `view` is the new one.
        // (The page's own `window.close()` does NOT come through here: Chromium
        // routes it to CloseContents, which closes the window itself — but only for
        // a page with a single navigation entry. The workbench has history, so it
        // can never close itself; the titlebar X and this handler are the paths.)
        mounted.webContents.on('destroyed', () => {
            setTimeout(() => {
                if (!window.isDestroyed() && view === mounted && mounted.webContents.isDestroyed()) {
                    window.close();
                }
            });
        });
        // DevTools for a window this host OWNS. The page cannot ask for them (no
        // `electronTheiaCore` bridge — the artifact ships none on purpose, see
        // theia/window.ts's UA note) and Chromium's own F12 / Ctrl+Shift+I never
        // reach a BaseWindow's WebContentsView without an accelerator, so the host
        // wires the chord itself. ⌥⌘I on macOS (Electron/Chrome's default),
        // Ctrl+Shift+I elsewhere, plus F12 there. DETACHED on purpose: a docked
        // devtools panel would fight the fixed `setBounds` layout in `layout()`.
        mounted.webContents.on('before-input-event', (event, input) => {
            if (input.type !== 'keyDown' || input.isAutoRepeat) {
                return;
            }
            // `code`, not `key`: on macOS Option is a COMPOSER — Option+I is the
            // circumflex dead key, so `input.key` arrives as 'ˆ' (or 'Dead'), never
            // 'i'. The physical key code is layout- and modifier-independent, which
            // is the only thing a chord can match on. (`key` stays as a fallback for
            // a non-mac layout that reports an empty code.)
            const key = input.key.toLowerCase();
            const letter = input.code === 'KeyI' || key === 'i';
            const chord = process.platform === 'darwin'
                ? input.meta && input.alt && letter
                : (input.control && input.shift && letter) || input.key === 'F12';
            if (!chord) {
                // Diagnostic for exactly this chord: it tells "the handler never
                // fired" (no line at all) apart from "it fired with a key we did
                // not match" (line below), which is what a composer does to
                // Option+I. Silent for every other key.
                if (process.platform === 'darwin' ? input.meta && input.alt : input.control && input.shift) {
                    log(`[devtools] chord ignored: key=${JSON.stringify(input.key)} code=${input.code}`);
                }
                return;
            }
            const contents = mounted.webContents;
            if (contents.isDestroyed()) {
                return;
            }
            // Swallow it: the page has no binding for this chord, and letting it
            // through would let a focused input insert a character.
            event.preventDefault();
            if (contents.isDevToolsOpened()) {
                contents.closeDevTools();
                log('[devtools] closed');
            } else {
                contents.openDevTools({ mode: 'detach' });
                log('[devtools] opened (detached)');
            }
        });
        if ('file' in next.load) {
            void mounted.webContents.loadFile(next.load.file);
        } else {
            void mounted.webContents.loadURL(next.load.url).catch(e => next.onLoadError?.(e));
        }
        return mounted;
    };

    let view = mount(spec);
    revealWindow(window); // no-op in a normal run (the window is already shown)

    window.on('resize', () => layout(view));
    window.on('closed', () => {
        // A closed BaseWindow does NOT take its WebContentsView's webContents
        // down: the page lingers as a live CDP target (measured on the list and
        // form windows, root-caused 2026-12-17). Destroy it with the window.
        try {
            view.webContents.close();
        } catch { /* already gone (at 'closed' contentView access throws) */ }
    });

    return {
        window,
        get view() { return view; },
        replaceView(next: ViewSpec): void {
            const old = view;
            try {
                window.contentView.removeChildView(old);
                old.webContents.close(); // destroys the renderer: its pipes die with it
            } catch { /* already gone */ }
            view = mount(next);
        },
        destroy(): void {
            try {
                window.close();
            } catch { /* already gone */ }
        },
    };
}
