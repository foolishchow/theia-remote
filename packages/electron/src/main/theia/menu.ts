/**
 * menu.ts (theia) — THE PAGE'S HALF OF THE MENU BAR: the wire it pushes and the
 * Electron dialect it has to be translated into.
 *
 * WHO THIS SERVES: the artifact page. Its `menubar <json>` push is the input,
 * its accelerator glyphs are the dialect problem, and its commands are what the
 * leaves run. The BAR itself (what is installed, in what order, when the page's
 * half is dropped) is HOST CHROME and lives in servers/menu.ts — one writer,
 * because the application menu is a process-global single value.
 *
 * WHY THE TRANSLATION IS HOST-SIDE: Theia formats accelerators for DISPLAY and
 * switches dialect on `environment.electron.is()` (a UA sniff) — with the token
 * present it emits ASCII (`Cmd+Shift+P`), without it macOS GLYPHS (`⌘⇧P`). This
 * host STRIPS the token from the pane's UA (that is what gives the pane its
 * title bar — see theia/window.ts), so the page sends glyphs, which Electron's
 * accelerator parser cannot read: it silently drops them and the menu shows no
 * shortcut at all. The host is the only side that knows which dialect its own
 * menu renderer speaks. Same job as gpui's menu_bridge.rs, which turns the same
 * glyphs into NSMenu key equivalents.
 *
 * This module is PURE (parse + translate); it holds no bar state.
 */
import type { MenuItemConstructorOptions, WebContents } from 'electron';
import { log } from '../shared/log';
import { CB_MENUBAR_SELECT, VERB_MENUBAR } from '../../contract/index';

/** Native editing verbs: the OS handles them, no page round-trip. */
const ELECTRON_ROLES: Record<string, string> = {
    'core.undo': 'undo',
    'core.redo': 'redo',
    'core.cut': 'cut',
    'core.copy': 'copy',
    'core.paste': 'paste',
    'core.selectAll': 'selectAll',
};

const ELECTRON_ACCELERATOR_KEYS: Record<string, string> = {
    '⌘': 'Cmd', '⌥': 'Alt', '⌃': 'Ctrl', '⇧': 'Shift',
    '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down',
    '⌫': 'Backspace', '⌦': 'Delete', '⏎': 'Enter', '↩': 'Enter',
    '⎋': 'Esc', '⇥': 'Tab', '␣': 'Space', '⌧': 'Delete',
};

/** Theia accelerator → Electron accelerator (see the header for why). */
export function toElectronAccelerator(raw: string | undefined): string | undefined {
    if (!raw) {
        return undefined;
    }
    // Two shapes reach here: juxtaposed glyphs (`⌘⇧K`) and ASCII with `+`
    // separators (`Cmd+Shift+K`, what an Electron-UA page would send).
    const pieces = raw.includes('+') ? raw.split('+') : Array.from(raw);
    const parts = pieces
        .map(piece => piece.trim())
        .filter(Boolean)
        .map(piece => Array.from(piece).map(ch => ELECTRON_ACCELERATOR_KEYS[ch] ?? ch).join(''));
    return parts.length > 0 ? parts.join('+') : undefined;
}

/** The page's menu tree → Electron's shape. Leaves carry the command id so the
 *  host can report the click back into the page (execution stays page-side). */
export function toElectronMenuItems(items: unknown, webContents: WebContents): MenuItemConstructorOptions[] {
    if (!Array.isArray(items)) {
        return [];
    }
    const out: MenuItemConstructorOptions[] = [];
    for (const raw of items) {
        const item = raw as {
            sep?: boolean; label?: string; id?: string; enabled?: boolean;
            toggled?: boolean; key?: string[]; children?: unknown;
        };
        if (item?.sep) {
            out.push({ type: 'separator' });
            continue;
        }
        const children = Array.isArray(item?.children) ? toElectronMenuItems(item.children, webContents) : undefined;
        if (children && children.length > 0) {
            out.push({ label: item.label ?? '', submenu: children });
            continue;
        }
        if (typeof item?.id !== 'string') {
            continue; // display-only leftovers (group nodes) — nothing to run
        }
        const id = item.id;
        const role = ELECTRON_ROLES[id];
        out.push({
            // Electron's own item id: keeps the command id visible to
            // getMenuItemById() and to the probe's dump, without changing
            // dispatch (which goes through `click`).
            id,
            label: item.label ?? '',
            enabled: item.enabled !== false,
            type: item.toggled ? 'checkbox' : 'normal',
            checked: !!item.toggled,
            accelerator: item.key?.length ? toElectronAccelerator(item.key.join(' ')) : undefined,
            // DISPLAY ONLY. The page owns the binding (its keybinding service is
            // the single source of truth); letting the OS register a second one
            // would fire the command twice on every keystroke.
            registerAccelerator: false,
            // Native editing goes to the OS when the command is one of the six
            // edit verbs and carries no page-side context — same rule as
            // Theia's own ElectronMainMenuFactory.roleFor.
            ...(role ? { role: role as MenuItemConstructorOptions['role'] } : {}),
            click: role ? undefined : () => {
                void webContents.executeJavaScript(`window.${CB_MENUBAR_SELECT}?.(${JSON.stringify(id)})`)
                    .catch(e => log(`[menubar] exec ${id} failed: ${e instanceof Error ? e.message : String(e)}`));
            },
        });
    }
    return out;
}

/** Parse one `menubar <json>` push off the pane's channel. The revision
 *  DISCIPLINE (ordering against what the bar already shows) belongs to the bar
 *  — this only answers "what does the wire say?". */
export function parseMenuBarPush(
    text: string,
    webContents: WebContents,
): { items: MenuItemConstructorOptions[]; rev?: number } | { error: string } {
    const payload = text.slice(VERB_MENUBAR.length);
    try {
        const spec = JSON.parse(payload) as { v?: number; rev?: number; items?: unknown };
        if (spec?.v !== 1) {
            return { error: `[menubar] unsupported wire version ${String(spec?.v)} — ignored` };
        }
        return {
            items: toElectronMenuItems(spec.items, webContents),
            rev: typeof spec.rev === 'number' ? spec.rev : undefined,
        };
    } catch (e) {
        return { error: `[menubar] malformed spec: ${e instanceof Error ? e.message : String(e)}` };
    }
}
