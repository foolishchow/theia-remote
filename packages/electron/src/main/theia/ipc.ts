/**
 * ipc.ts (theia) — THE ARTIFACT PAGE'S IPC SURFACE: its one channel, and the
 * two native menu bridges that ride it.
 *
 * WHO THIS SERVES: the artifact page. Everything here starts with a message the
 * page sent (`theia-host-ipc`, line-oriented strings — no objects, no closures
 * over IPC, exactly like the wry host it mirrors):
 *
 *   'menubar <json>'      the page's menu model, pushed by command id
 *   'ctxmenu <json>'      {id, x, y, items} — pop a native menu
 *   'ctxmenu-close <id>'  take it down early
 *
 * and everything the host sends back goes into that same page
 * (`__theiaNativeMenuSelect`, `__theiaNativeMenuClosed`, `__theiaMenuBarSelect`).
 * EXECUTION STAYS PAGE-SIDE, exactly as in gpui: the host receives display data
 * (label / enabled / toggled / key / children) plus opaque index paths, and
 * reports the path back into the SAME tree — the runnable closures never leave
 * the session, so the command still runs in the page that owns it.
 *
 * The bar's STATE is host chrome (servers/menu.ts) — this module only forwards
 * the adopted template, because the bar has exactly one writer.
 */
import { ipcMain, Menu } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import { parseMenuBarPush, toElectronAccelerator } from './menu';
import type { TheiaWindow } from './window';
import { log } from '../shared/log';
import { CB_NATIVE_MENU_CLOSED, CB_NATIVE_MENU_SELECT, IPC_CHANNEL, VERB_CTXMENU, VERB_CTXMENU_CLOSE, VERB_MENUBAR } from '../../contract/index';

export interface TheiaIpcDeps {
    /** Which of MY panes owns this webContents (undefined = not a pane of mine:
     *  a closed window, a remounted-away document, or a secondary document).
     *  Both ownership tests below (the menu bar's sole writer, and the context
     *  menu's popup anchor) go through this ONE lookup — the pane that sent the
     *  message is the pane it is about. */
    theiaWindowOf: (webContentsId: number) => TheiaWindow | undefined;
    /** hand an adopted page menu to the bar (servers/menu.ts owns the state).
     *  The window id (not the webContents id) names WHOSE half it is: a switch
     *  remounts the pane, so the webContents id changes while the window — and
     *  therefore the bar slot — does not. */
    adoptPageMenu: (items: MenuItemConstructorOptions[], rev: number | undefined, windowId: number) => void;
}

// ---- the native context menu bridge (page side: packages/access
// host-context-menu-renderer.ts). The Electron twin of
// examples/gpui-webview/src/menu_bridge.rs: same wire, different drawer
// (Electron's Menu.popup instead of NSMenu via wry). ------------------------

interface CtxMenuItem {
    sep?: boolean;
    label?: string;
    enabled?: boolean;
    toggled?: boolean;
    /** display-only accelerator hints, e.g. ['Ctrl+C'] */
    key?: string[];
    children?: CtxMenuItem[];
}

interface CtxMenuSpec {
    id: string;
    x: number;
    y: number;
    items: CtxMenuItem[];
}

/** Menus currently popped, by page-assigned id (`ctxmenu-close` needs them).
 *  The popping WINDOW is stored with the menu: a multi-window host must close
 *  the popup on the window that owns it, and the id alone cannot say which. */
const openMenus = new Map<string, { menu: Menu; window: Electron.BaseWindow | undefined }>();

function countMenuItems(items: CtxMenuItem[]): number {
    return items.reduce((n, item) => n + (item.sep ? 0 : 1) + countMenuItems(item.children ?? []), 0);
}

/** Pop the native menu the page described. Coordinates: Theia reports CLIENT
 *  coordinates inside its own viewport; `popup()` takes window-content ones, so
 *  the IDE view's origin is added. */
function popContextMenu(spec: CtxMenuSpec, webContents: Electron.WebContents, deps: TheiaIpcDeps): void {
    const evalInPage = (js: string): void => {
        void webContents.executeJavaScript(js).catch(e => {
            log(`native menu eval failed: ${e instanceof Error ? e.message : String(e)}`);
        });
    };
    const build = (items: CtxMenuItem[], prefix: number[]): MenuItemConstructorOptions[] =>
        items.map((item, index) => {
            if (item.sep) {
                return { type: 'separator' as const };
            }
            const itemPath = [...prefix, index];
            if (item.children && item.children.length > 0) {
                return { label: item.label ?? '', submenu: build(item.children, itemPath) };
            }
            return {
                label: item.label ?? '',
                enabled: item.enabled !== false,
                type: item.toggled ? ('checkbox' as const) : ('normal' as const),
                checked: !!item.toggled,
                accelerator: toElectronAccelerator(item.key?.[0]),
                // Display-only: Electron would otherwise REGISTER the key and
                // steal it from the page, giving one command two owners (Theia's
                // keybinding service already binds it). Same rule as gpui.
                registerAccelerator: false,
                click: () => evalInPage(
                    `window.${CB_NATIVE_MENU_SELECT} && window.${CB_NATIVE_MENU_SELECT}(${JSON.stringify(spec.id)}, ${JSON.stringify(itemPath)})`,
                ),
            };
        });
    const template = build(spec.items, []);
    const accelerators = template
        .flatMap(item => (item.submenu as MenuItemConstructorOptions[] | undefined) ?? [item])
        .map(item => item.accelerator)
        .filter((a): a is string => typeof a === 'string');
    // The SENDER's own pane/window — never a module-level "the" view: with two
    // windows open that would pop the menu at the wrong place (or over the
    // wrong window).
    const win = deps.theiaWindowOf(webContents.id);
    const origin = win?.vw.view.getBounds();
    // A SECOND line, on purpose, and it must come FIRST: the line below is
    // asserted verbatim by the probe (G2.21 takes the LAST `[ctxmenu]` line), and
    // window identity is a different fact. This is what turns "the origin came
    // from the SENDER" from a code reading into an observation — two right-clicks
    // in two windows must report two DIFFERENT ids (the defect this replaces was a
    // module-level view, which reported the same one twice). `#0` = no window
    // claims that webContents, which is itself worth seeing.
    log(`[ctxmenu] #${win?.id ?? 0} origin=${Math.round(origin?.x ?? 0)},${Math.round(origin?.y ?? 0)}`);
    log(`[ctxmenu] ${spec.id} — ${countMenuItems(spec.items)} item(s), `
        + `${accelerators.length} with keys${accelerators.length ? ` (e.g. ${accelerators[0]})` : ''} `
        + `at ${Math.round(spec.x)},${Math.round(spec.y)}`);
    const menu = Menu.buildFromTemplate(template);
    openMenus.set(spec.id, { menu, window: win?.vw.window });
    menu.popup({
        window: win?.vw.window,
        frame: webContents.mainFrame,
        x: Math.round((origin?.x ?? 0) + spec.x),
        y: Math.round((origin?.y ?? 0) + spec.y),
        // Fires on every dismissal — after a click too. The page's session is
        // already retired by then (select sets finished), so `closed` is a no-op
        // there; what it still does is drop the page's session entry and reset
        // alt-pressed state. Same ordering gpui guarantees.
        callback: () => {
            openMenus.delete(spec.id);
            evalInPage(`window.${CB_NATIVE_MENU_CLOSED} && window.${CB_NATIVE_MENU_CLOSED}(${JSON.stringify(spec.id)})`);
        },
    });
}

/** `ctxmenu-close <id>`: the page ended the session (a new menu rendered, or the
 *  access was disposed) — take the native menu down. */
function closeContextMenu(id: string): void {
    const open = openMenus.get(id);
    if (open) {
        openMenus.delete(id);
        open.menu.closePopup(open.window);
    }
}

/** Register the pane's channel. Called at module scope in main.ts, before any
 *  view loads — the page's first push cannot race the handler. */
export function registerTheiaIpc(deps: TheiaIpcDeps): void {
    ipcMain.on(IPC_CHANNEL, (event, message: unknown) => {
        const text = String(message ?? '');
        if (text.startsWith(VERB_MENUBAR)) {
            // Ownership: the application menu is process-global, so only a live
            // workbench pane may write it. A secondary window (separate
            // webContents, own Theia container) or a document that has been
            // remounted away must not fight it for the bar — v1 rule, see the
            // known simplifications.
            const owner = deps.theiaWindowOf(event.sender.id);
            if (!owner) {
                log(`[menubar] stale push from wc ${event.sender.id} ignored (not a live pane)`);
                return;
            }
            const parsed = parseMenuBarPush(text, event.sender);
            if ('error' in parsed) {
                log(parsed.error);
                return;
            }
            deps.adoptPageMenu(parsed.items, parsed.rev, owner.id);
            return;
        }
        if (text.startsWith(VERB_CTXMENU)) {
            try {
                const spec = JSON.parse(text.slice(VERB_CTXMENU.length)) as CtxMenuSpec;
                if (typeof spec?.id === 'string' && Array.isArray(spec.items)) {
                    popContextMenu(spec, event.sender, deps);
                }
            } catch (e) {
                log(`[ctxmenu] malformed spec: ${e instanceof Error ? e.message : String(e)}`);
            }
            return;
        }
        if (text.startsWith(VERB_CTXMENU_CLOSE)) {
            closeContextMenu(text.slice(VERB_CTXMENU_CLOSE.length).trim());
        }
    });
}
