/**
 * ServerModifyWindow — the add / edit / remove window (owner call 2026-12-16,
 * renamed from "machine form" 2026-12-17 to match the Server terminology):
 * add / edit / remove live in their OWN window — the list stays a switcher plus
 * entry points.
 *
 * WHO THIS SERVES: host chrome (the same user as the list window). This module
 * owns the window + its context (which machine, which mode); the VERBS
 * (validate / persist / remove) stay in main.ts — they are policy over the
 * fleet.
 *
 * The window is a CHILD of the LIST window (the activity that opens it — floats
 * above it, dies with it; never an orphan dialog on another space). One window
 * at a time; a stale open window (another open-form click) is replaced, so the
 * context is always fresh. Resizable — the fields column scrolls, the actions
 * stay anchored.
 */
import type { BaseWindow } from 'electron';
import { createViewWindow, type ViewWindow } from '../shared/view-window';
import type { FormContext } from './form';
import { log } from '../shared/log';

export interface ServerModifyWindowContext {
    appName: string;
    icon: string;
    page: string;
    preload: string;
    /** the window this one is a child of (the list window — the activity that
     *  opens it); evaluated at OPEN time, so it tracks the current list window
     *  even after the user closed + reopened it. */
    parent: () => BaseWindow | undefined;
}

let vw: ViewWindow | undefined;
let modifyContext: FormContext | undefined;

export const getModifyWindow = (): BaseWindow | undefined => vw?.window;
export const getModifyContext = (): FormContext | undefined => modifyContext;

/** Open the modify window for a mode (main.ts resolves the edit entry from the
 *  fleet — this module never reads it). Replaces any stale open window, so the
 *  context is always fresh. */
export function openServerModifyWindow(ctx: ServerModifyWindowContext, mode: 'add' | 'edit', entry?: FormContext['entry']): void {
    closeServerModifyWindow(); // one at a time — always fresh state
    modifyContext = mode === 'edit' ? { mode, entry } : { mode };
    const parent = ctx.parent();
    vw = createViewWindow({
        width: 460,
        height: 400,
        useContentSize: true, // 460×400 of CONTENT — a view sized to the OUTER height runs past the visible area behind the title bar and the bottom (the actions row) gets clipped — measured
        minWidth: 420,
        minHeight: 320,
        ...(parent ? { parent } : {}), // a CHILD of the LIST window: on top of it, minimized/hidden with it, closed with it
        title: mode === 'edit' ? `${ctx.appName} — edit ${entry!.name}` : `${ctx.appName} — add server`,
        icon: ctx.icon,
    }, {
        preload: ctx.preload,
        backgroundThrottling: false, // same as the list: typed into while covered by the IDE pane
        load: { file: ctx.page },
    });
    const created = vw;
    created.window.on('closed', () => {
        if (vw === created) {
            vw = undefined;
            modifyContext = undefined;
        }
    });
    log(`[server-modify] window opened (${mode}${entry ? ` — ${entry.name}` : ''})`);
}

/** Close the modify window (Cancel / after a successful verb — the page asks
 *  main.ts, which calls this). */
export function closeServerModifyWindow(): void {
    vw?.destroy();
}
