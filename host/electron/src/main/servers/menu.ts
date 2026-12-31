/**
 * menu.ts (servers) — HOST CHROME'S HALF OF THE MENU BAR, and the bar itself.
 *
 * WHO THIS SERVES: the user facing the fleet. `appMenu` (the platform app slot),
 * `Edit` (the copy/paste accelerators the machine form's inputs need while no
 * page owns the bar) and `Servers` (the fleet radio group + the actions) are the
 * host's own chrome — the same consumer as the server list window, and it exists
 * with zero machines too (onboarding).
 *
 * THE BAR IS A PROCESS-GLOBAL SINGLE VALUE, so it has exactly ONE writer: this
 * file. Host chrome takes a FIXED slot ahead of the page's half; the page's half
 * arrives over theia-host-ipc (parsed by theia/menu.ts — the wire belongs to the
 * page, the ordering belongs here) and is CACHED **PER WINDOW**, so any host-side
 * rebuild — switch, refused switch, fleet change, focus change — re-merges the
 * right document's half instead of dropping it or showing the wrong window's.
 *
 * "The page's half is gone" (navigation / renderer death / switch) is the page's
 * event but the bar's state, so the caller that knows (theia/window.ts) ASKS:
 * `clearPageMenu`. Asking is not owning.
 */
import { Menu } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';
import type { MachineRef } from '../shared/target';
import { log } from '../shared/log';

/** Debug aid (env-gated): the leaf command ids currently in the menu. */
export function pageLeafIds(items: MenuItemConstructorOptions[]): string[] {
    const out: string[] = [];
    for (const it of items) {
        if (Array.isArray(it.submenu)) {
            out.push(...pageLeafIds(it.submenu as MenuItemConstructorOptions[]));
        } else if (typeof it.id === 'string') {
            out.push(it.id);
        }
    }
    return out;
}

/** The host-chrome half of the bar, rebuilt fresh by the caller (targets /
 *  current change with every switch). */
export interface MenuParts {
    appMenu: MenuItemConstructorOptions[];
    serversMenu: MenuItemConstructorOptions[];
    /** WHOSE page half the bar carries = the last focused IDE window. The
     *  application menu is process-global; the page half is per-document, so
     *  this is the pointer that decides which document's menus the user sees. */
    activeWindowId: number | undefined;
    /** Toggle devtools on the FOCUSED window (the host resolves which one; the
     *  menu is process-global). Omitted = no item installed. */
    onToggleDevTools?: () => void;
}

/** The host's own top-level menus. On macOS slot 0 IS the application menu
 *  (Electron rewrites its label to the app name), so `appMenu` must stay first;
 *  Windows/Linux have no such slot and simply start with `Servers`. */
export function appMenuTemplate(): MenuItemConstructorOptions[] {
    if (process.platform !== 'darwin') {
        return [];
    }
    return [{ role: 'appMenu' }];
}

/** The host's Edit fallback — installed ONLY while no page menu owns the bar.
 *  Why: on macOS the copy/paste ACCELERATORS exist only as menu items with
 *  roles (the renderer does not get the keys for free); the workbench's own
 *  Edit carries the roles through ELECTRON_ROLES, but in the onboarding phase
 *  (and the gap during a switch) no page has ever pushed — without this
 *  fallback, Cmd+C/V are dead in the machine form's inputs exactly where a user
 *  pastes a token. Dropped the moment the page's half arrives (the page's Edit
 *  takes over — never two Edit menus in the bar). */
function editMenuTemplate(): MenuItemConstructorOptions[] {
    return [{
        label: 'Edit',
        submenu: [
            { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
            { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        ],
    }];
}

/** The Servers menu — host chrome, not the page's business (the page knows
 *  nothing about machines). Pure: the caller passes the fleet, the current name
 *  and the callbacks. Structure (owner call 2026-12-16, trimmed 2026-12-17):
 *  Open Server List (show/recreate the list window), then the two verbs, then
 *  New Server…. NOTHING below that — the per-machine Edit entry that used to sit
 *  here is gone : every row of the list window carries its own
 *  ✎, so the menu was a second door to one room. Same reason there is no
 *  `Close “X” Window` entry: closing is the titlebar X (and the host verb
 *  `session:close`, which the list/apparatus use), not a menu row.
 *
 *  TWO VERBS (owner call 2026-12-17): `Switch To ▸` replaces the CURRENT
 *  window's document; `Open in New Window ▸` opens another window for a
 *  machine that is not shown anywhere. Both land in one place: the machine the
 *  focused window already shows is **DISABLED**, not a checked-but-clickable
 *  radio — "you are here" is a state, not an action (it used to be a radio that
 *  silently no-opped). The radio TYPE stays so the dot still marks the current
 *  machine (owner call: option R — two affordances, one source `currentName`).
 *  `Open in New Window ▸` is only honest AFTER the window registry (W1/W2):
 *  with a module-level singleton a second "open" orphans the first window.
 *  A machine shown by ANOTHER window stays ENABLED in both submenus — the
 *  callback focuses that window instead of duplicating the view (one machine,
 *  one window; the menu only greys the machine the bar's owner is on). */
export function serversMenuTemplate(
    targets: MachineRef[],
    currentName: string,
    onPick: (name: string) => void,
    onAdd: () => void,
    onOpenList: () => void,
    onOpenNew: (name: string) => void,
): MenuItemConstructorOptions[] {
    // Label = the NAME only (owner call 2026-12-17: no IP in the menu) — the
    // address stays reachable in the strip's hover tooltip.
    //
    // `enabled: false` on the current machine is the WHOLE rule (one predicate,
    // one source): Switch To and the future Open submenu cannot disagree, and a
    // focus change just rebuilds the bar with the disabled item following it.
    const radio: MenuItemConstructorOptions[] = targets.map(t => ({
        label: t.name,
        type: 'radio' as const,
        checked: t.name === currentName,
        enabled: t.name !== currentName,
        click: () => onPick(t.name),
    }));
    const openInNew: MenuItemConstructorOptions[] = targets.map(t => ({
        label: t.name,
        // Same predicate as the switch group: the machine the focused window is
        // already on cannot be "opened again" (one machine = one window). A
        // machine shown by ANOTHER window stays enabled — clicking it focuses
        // that window instead of creating a duplicate view (owner call
        // 2026-12-17: the callback decides, the menu only greys the here-machine).
        enabled: t.name !== currentName,
        click: () => onOpenNew(t.name),
    }));
    const items: MenuItemConstructorOptions[] = [
        {
            // NOT CmdOrCtrl+L: Theia binds it to Expand Line Selection, and a
            // host menu accelerator steals the key from the page.
            label: 'Open Server List',
            accelerator: 'CmdOrCtrl+Shift+L',
            click: onOpenList,
        },
        { type: 'separator' as const },
        {
            label: 'Switch To',
            submenu: radio.length > 0
                ? radio
                : [{ label: 'No servers', enabled: false }],
        },
        {
            label: 'Open in New Window',
            submenu: openInNew.length > 0
                ? openInNew
                : [{ label: 'No servers', enabled: false }],
        },
        { type: 'separator' as const },
        { label: 'New Server…', click: onAdd },
    ];
    return [{ label: 'Servers', submenu: items }];
}

/** One window's page half, in Electron's shape (theia/menu.ts translated it;
 *  this is the cache that survives host-side rebuilds).
 *
 *  PER WINDOW, not per app: a page menu belongs to a DOCUMENT, and a second
 *  Theia window is a second document (its own container, its own revisions).
 *  Keyed by the Theia window's host id (NOT the webContents id — a switch
 *  remounts the pane and the id would point at a dead document). */
interface PageHalf {
    template: MenuItemConstructorOptions[];
    revision: number;
}
const pageHalves = new Map<number, PageHalf>();
const EMPTY_HALF: PageHalf = { template: [], revision: 0 };
const pageHalfOf = (windowId: number | undefined): PageHalf =>
    windowId === undefined ? EMPTY_HALF : pageHalves.get(windowId) ?? EMPTY_HALF;

/** A closed window's half goes with it (its document is gone for good; window
 *  ids are never reused, so nothing would ever overwrite the entry). */
export function forgetPageMenu(windowId: number): void {
    pageHalves.delete(windowId);
}

let lastBarSignature: string | undefined;

/** ONE place that writes the application menu.
 *
 *  Order is `[appMenu, Servers, ...page]`: host chrome first, in a fixed slot —
 *  the switcher must not drift right as plugins add top-level menus, and on
 *  macOS slot 0 is the app-name slot.
 *
 *  With no page template (boot, or the gap during a switch) the bar is app +
 *  Servers + the Edit ROLES fallback. A stale page File/Edit menu would address
 *  a renderer that no longer exists. */
export function applyMenu(parts: MenuParts): void {
    const page = pageHalfOf(parts.activeWindowId);
    const template = withDevToolsItem([
        ...parts.appMenu,
        ...parts.serversMenu,
        // the roles fallback, ONLY while no page menu owns the bar (see
        // editMenuTemplate): keyboard copy/paste for the machine form's inputs
        // in the onboarding phase and the gaps during switches.
        ...(page.template.length === 0 ? editMenuTemplate() : []),
        ...page.template,
    ], parts.onToggleDevTools);
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    // The merge contract, as measured evidence: the label sequence of the bar
    // that is actually installed. Logged only when it changes — the probe reads
    // this line to prove host chrome and workbench coexist in one menu.
    const signature = template.map(i => String(i.label ?? i.role ?? '')).join(',');
    if (signature !== lastBarSignature) {
        lastBarSignature = signature;
        log(`[menubar] bar [${signature}]`);
        if (process.env.THEIA_REMOTE_MENUBAR_DUMP === '1') {
            log(`[menubar] dump: active=${parts.activeWindowId ?? 'none'} ${submenuGreys(parts)}`);
        }
    }
}

/** Host-owned additions to a PAGE menu — today exactly one: developer tools in
 *  `View`. Three reasons it lives here and not in the page half:
 *
 *  1. The host owns the window, so it owns the debugger. The artifact ships no
 *     electron bridge on purpose (see theia/window.ts's UA note), so the page
 *     cannot reach `openDevTools` even if it wanted to.
 *  2. A MENU ACCELERATOR is handled by the platform menu layer BEFORE the
 *     webContents sees the key. That is the only chord path that cannot be
 *     swallowed — `before-input-event` in shared/view-window.ts is the same
 *     toggle for windows that have no menu half yet (onboarding, list, form).
 *  3. It goes INTO the page's own `View` menu, not a new top-level one: the bar
 *     signature is pinned by the probe (G2.22 reads `[menubar] bar [...]`), and
 *     `View` is where a user looks. A duplicate would appear only if the
 *     artifact ever pushes its own `Toggle Developer Tools`; it pushes none
 *     (measured: no `devTools` command in the bundle).
 *
 *  Separator included so the host row never reads as part of the page's View
 *  group. */
const DEVTOOLS_ACCELERATOR = 'Alt+CmdOrCtrl+I';

function withDevToolsItem(
    template: MenuItemConstructorOptions[],
    onToggle: (() => void) | undefined,
): MenuItemConstructorOptions[] {
    if (!onToggle) {
        return template;
    }
    return template.map(top => {
        if (top.label !== 'View' || !Array.isArray(top.submenu)) {
            return top;
        }
        return {
            ...top,
            submenu: [
                ...(top.submenu as MenuItemConstructorOptions[]),
                { type: 'separator' as const },
                {
                    label: 'Toggle Developer Tools',
                    accelerator: DEVTOOLS_ACCELERATOR,
                    click: () => onToggle(),
                },
            ],
        };
    });
}

/** Debug aid (env-gated): which machine each submenu greys out. Two submenus, one
 *  predicate ("the machine THIS window is on") — printed together so a drift
 *  between them is visible in one line instead of two screenshots. */
function submenuGreys(parts: MenuParts): string {
    const out: string[] = [];
    const servers = parts.serversMenu[0]?.submenu;
    if (!Array.isArray(servers)) {
        return '';
    }
    for (const top of servers as MenuItemConstructorOptions[]) {
        if (!Array.isArray(top.submenu) || typeof top.label !== 'string') {
            continue;
        }
        const grey = (top.submenu as MenuItemConstructorOptions[])
            .filter(c => c.enabled === false)
            .map(c => String(c.label ?? ''));
        out.push(`${top.label.replace(/\s+/g, '').toLowerCase()}=[${grey.join(',')}]`);
    }
    return out.join(' ');
}

/** Boot / switch / renderer death: drop THAT window's page half. Host-driven on
 *  purpose — at switch time the old renderer is already dead and cannot say
 *  goodbye. `windowId` omitted = the active window (the bar's owner). */
export function clearPageMenu(parts: MenuParts, reason: string, windowId?: number): void {
    const id = windowId ?? parts.activeWindowId;
    if (id !== undefined) {
        pageHalves.delete(id);
    }
    applyMenu(parts);
    log(`[menubar] cleared (${reason}) — app + Servers + Edit(roles) until the new page pushes`);
}

/** Adopt one page push (already parsed + translated) and rebuild. Revision
 *  discipline: a RELOAD is a new document (its menu revision restarts at 1) —
 *  without this the host would reject every push from the new document as
 *  out-of-order and keep showing the dead one's. */
export function adoptPageMenu(
    parts: MenuParts,
    items: MenuItemConstructorOptions[],
    rev: number | undefined,
    windowId: number,
): void {
    const half = pageHalfOf(windowId);
    if (rev !== undefined && rev < half.revision) {
        log(`[menubar] out-of-order push rev ${rev} < ${half.revision} ignored`);
        return;
    }
    pageHalves.set(windowId, { template: items, revision: rev !== undefined ? rev : half.revision + 1 });
    applyMenu(parts);
    const leaves: string[] = [];
    const collect = (items2: MenuItemConstructorOptions[]): void => {
        for (const it of items2) {
            if (Array.isArray(it.submenu)) {
                collect(it.submenu as MenuItemConstructorOptions[]);
            } else if (typeof it.label === 'string' && it.label) {
                leaves.push(it.label);
            }
        }
    };
    collect(items);
    log(`[menubar] ${items.length} top-level [${items.map(i => String(i.label ?? '')).join(',')}] · ${leaves.length} leaf/leaves from window ${windowId} (rev ${pageHalfOf(windowId).revision})`);
    if (process.env.THEIA_REMOTE_MENUBAR_DUMP === '1') {
        log(`[menubar] ids: ${pageLeafIds(items).slice(0, 12).join(' ')}`);
    }
}
