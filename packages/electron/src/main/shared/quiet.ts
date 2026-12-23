/**
 * quiet.ts — let the probes drive a REAL host on a machine somebody is using.
 *
 * The desktop probe opens real windows for minutes. `THEIA_REMOTE_QUIET=1`
 * (together with `THEIA_REMOTE_DISPLAY=secondary`, shared/display.ts) keeps them
 * out of the operator's way: they appear on the chosen screen, they never take
 * the keyboard, and the Dock icon is hidden.
 *
 * WHAT IT DOES NOT CHANGE: every gate drives the app over CDP — DOM focus, page
 * clicks, keystrokes into the page — so a window that is not the OS's active
 * window measures the same. The one thing quiet mode does change is OS focus,
 * and no gate asserts that on purpose: which window has the keyboard is the
 * operator's business, not the protocol's.
 *
 * WHY NOT `show: false`: a window that is never shown is not painted, and the
 * probe asserts pixels and geometry (screenshots, rects, tree rows). "Visible on
 * the second screen, never focused" is the shape that keeps both true.
 */
import type { BaseWindow } from 'electron';

const raw = (process.env.THEIA_REMOTE_QUIET ?? '').trim().toLowerCase();

/** On unless it is explicitly turned off — an empty value means "asked for it". */
export const QUIET = raw === '' ? (process.env.THEIA_REMOTE_QUIET !== undefined) : !['0', 'false', 'off', 'no'].includes(raw);

/** The window options a quiet run needs at CREATION time: `show: false` so the
 *  window does not flash into focus before the first frame, and `focusable:
 *  false` so a later `focus()` cannot pull the keyboard out of whatever the
 *  person at the machine is typing into. */
export const quietChrome = (): { show?: false; focusable?: false } => (QUIET ? { show: false, focusable: false } : {});

/** Show a window. Quiet = visible but not activated. */
export function revealWindow(win: Pick<BaseWindow, 'show' | 'showInactive'>): void {
    if (QUIET) {
        win.showInactive();
        return;
    }
    win.show();
}

/** Bring a window forward. Quiet = visible, still not activated (see QUIET). */
export function focusWindow(win: Pick<BaseWindow, 'focus' | 'showInactive'>): void {
    if (QUIET) {
        win.showInactive();
        return;
    }
    win.focus();
}

/** One line at boot so a quiet run is identifiable from its own log — otherwise
 *  "why did my window not come to the front" has no answer in the output. */
export const QUIET_LOG = '[quiet] windows are shown without activation (THEIA_REMOTE_QUIET) — no focus, no Dock icon';
