/**
 * ServerListWindow — the server list window: its own top-level window, one row
 * per server (name + address, click = switch, ✎ = edit), the EMPTY FACE
 * (onboarding) when there are none.
 *
 * WHO THIS SERVES: host chrome — the user facing the fleet. This module owns the
 * window lifecycle; the policy (what a row click DOES, when the window should
 * exist) stays in main.ts.
 *
 * ONE instance, ON DEMAND (owner call 2026-12-17, revised): the list window does
 * NOT open by default at boot — a session boot opens ONLY the Theia window; this
 * window opens on demand (menu Open Server List / dock activation) and in the
 * EMPTY phase (zero servers = the onboarding face = the only way in). A user
 * close only takes it down until the next Open Server List / dock activation.
 *
 * Normal title bar — the drag-CSS machinery the in-window column needed
 * (hiddenInset, traffic lights over the content, -webkit-app-region) retired with
 * the promotion to a real window. The [servers] log line is the SIZE evidence
 * (CDP cannot read a BaseWindow's bounds).
 */
import type { BaseWindow, WebContentsView } from 'electron';
import { createViewWindow, type ViewWindow } from '../shared/view-window';
import { log } from '../shared/log';
import { centredPlacement } from '../shared/display';
import { focusWindow, revealWindow } from '../shared/quiet';

export interface ServerListWindowContext {
    appName: string;
    icon: string;
    /** the list document (session.html — a LOCAL FILE, see main.ts header) */
    page: string;
    preload: string;
}

let vw: ViewWindow | undefined;

export const getListWindow = (): BaseWindow | undefined => vw?.window;
export const getListWebView = (): WebContentsView | undefined => vw?.view;

/** Create the list window (one instance — the activate/menu callers can race the
 *  boot path; an existing window is a no-op). Resizable — a long fleet scrolls,
 *  the footer stays anchored. */
export function createServerListWindow(ctx: ServerListWindowContext): void {
    if (vw) {
        return;
    }
    vw = createViewWindow({
        width: 380,
        height: 520,
        // Same screen as the IDE window (see shared/display.ts): host chrome
        // that lands on another display than the pane it manages is a window
        // the user has to go looking for.
        ...centredPlacement(380, 520),
        minWidth: 320,
        minHeight: 400,
        title: `${ctx.appName} — Servers`,
        icon: ctx.icon,
    }, {
        preload: ctx.preload,
        // host chrome keeps answering while the IDE window covers it: an
        // occluded default view gets its renderer frozen/timed-out by Electron
        // (the G6.2 flake — row clicks + form typing die mid-evaluate under the
        // 1440x900 pane). Measured: freeze/dismissal.
        backgroundThrottling: false,
        load: { file: ctx.page },
    });
    const created = vw;
    created.window.on('closed', () => {
        if (vw === created) {
            vw = undefined;
        }
    });
    log('[servers] window 380x520');
}

/** Show + focus the list window (menu Open Server List / dock activation) —
 *  recreated if the user closed it. */
export function showServerListWindow(ctx: ServerListWindowContext): void {
    if (!vw) {
        createServerListWindow(ctx);
        return;
    }
    revealWindow(vw.window);
    focusWindow(vw.window);
}
