/**
 * ipc.ts (servers) — HOST CHROME'S IPC SURFACE: the server list window's verbs
 * and the machine form window's verbs.
 *
 * WHO THIS SERVES: the two host-chrome windows. Both documents are LOCAL FILES
 * (file://) driven over IPC — host chrome, never an HTTP surface (see main.ts
 * header). Registration happens at module scope, before any view loads, so each
 * page's first call cannot race its handler.
 *
 * Everything stateful (the fleet, `current`, the windows) stays in main.ts and
 * reaches here as the deps object — this module owns REGISTRATION, not state.
 * The artifact page's channel is a different plane: see theia/ipc.ts.
 */
import { ipcMain } from 'electron';
import { log } from '../shared/log';
import type { MachineRef } from '../shared/target';
import type { FormContext } from './form';

/** The list window's state shape — ALSO the payload of the `session:state`
 *  push. One declaration: the push and the reply cannot drift. */
export interface SessionState {
    current: string;
    targets: MachineRef[];
    /** machines that ALREADY have an IDE window (names only — the list needs to
     *  know who is on screen elsewhere so a row can say "shown by another window"
     *  and a plain click can go there instead of pretending to switch). One
     *  machine = one window, so this is at most one entry per machine. */
    windows: string[];
    /** the #empty state's small print — the one place the config path is
     *  user-visible */
    configFile: string;
}

/** What a switch request DID (main.ts owns the decision; the chrome only relays).
 *  `focused`/`noop` are NOT failures: the user asked to go to a machine that is
 *  already on screen. Only `refused` (wrong pair) is worth an error line. */
export type SwitchOutcome = 'switched' | 'focused' | 'noop' | 'refused';

export interface ServersIpcDeps {
    sessionState: () => SessionState;
    switchTo: (name: string) => Promise<SwitchOutcome>;
    /** open a SECOND window on `name`. true = a window was created; false = the
     *  machine was already on screen (focused) or the server is the wrong pair. */
    openMachine: (name: string) => Promise<boolean>;
    /** close the window that shows `name` (the VIEWER goes; the machine stays). */
    closeWindow: (name: string) => void;
    /** open the machine form window: ('add') or ('edit', name). The form is a
     *  SEPARATE window, not a state of the list document. */
    openForm: (mode: 'add' | 'edit', name?: string) => void;
    /** the form window's context: which mode, which machine. */
    formInitial: () => FormContext;
    /** add or update (per the window's mode): validate at the WRITE boundary →
     *  persist → push. Reply {error?} — an error keeps the window open. */
    formSubmit: (raw: unknown) => Promise<{ error?: string }>;
    /** the form's Test: the brand fetch, as advice (never a gate). */
    formTest: (raw: unknown) => Promise<{ ok: boolean; detail: string }>;
    /** the read-only identity of one machine (R-7.1): its three keys, or why
     *  they cannot be read. One GET /brand, no writes, no state. */
    formIdentity: (raw: unknown) => Promise<{ ok: boolean; keys?: Record<string, string>; detail: string }>;
    /** edit mode only: remove THIS machine from the config. */
    formRemove: () => { error?: string };
    /** close the form window (Cancel / after a successful verb). */
    closeForm: () => void;
}

export function registerServersIpc(deps: ServersIpcDeps): void {
    // ---- the list window's surface (session-preload.js exposes exactly these).
    // Host chrome reads the fleet and asks for switches — nothing else crosses
    // this boundary.
    ipcMain.handle('session:state', () => deps.sessionState());
    ipcMain.handle('session:open-form', (_event, payload: unknown) => {
        const p = payload as { mode?: unknown; name?: unknown };
        if (p?.mode === 'add') {
            deps.openForm('add');
        } else if (p?.mode === 'edit' && typeof p.name === 'string') {
            deps.openForm('edit', p.name);
        } else {
            log(`[server-modify] malformed open-form payload ${JSON.stringify(payload)}`);
        }
    });
    ipcMain.handle('session:switch', async (_event, name: unknown): Promise<{ state: SessionState; error?: string }> => {
        if (typeof name !== 'string' || !name) {
            return { state: deps.sessionState(), error: 'switch request without a target' };
        }
        const known = deps.sessionState().targets.some(t => t.name === name);
        const outcome = await deps.switchTo(name);
        const current = deps.sessionState().current;
        if (outcome === 'refused' && known && name !== current) {
            // A REFUSAL (brand mismatch): the session deliberately stayed put, and
            // the chrome must say so instead of silently keeping the old highlight.
            return { state: deps.sessionState(), error: `refused ${name} — not this pair's edge (brand mismatch); still on ${current}` };
        }
        return { state: deps.sessionState() };
    });
    // The same verb, second window: this is the ONLY non-menu way to ask for a
    // second view (Cmd+click on a row is the future third), so the test apparatus
    // drives this too.
    ipcMain.handle('session:open', async (_event, name: unknown): Promise<{ state: SessionState; error?: string; opened?: boolean }> => {
        if (typeof name !== 'string' || !name) {
            return { state: deps.sessionState(), error: 'open request without a target' };
        }
        const known = deps.sessionState().targets.some(t => t.name === name);
        const opened = await deps.openMachine(name);
        const current = deps.sessionState().current;
        if (!opened && known && name !== current) {
            // a REFUSAL (brand mismatch): no window was created and nothing moved
            return { state: deps.sessionState(), error: `refused ${name} — not this pair's edge (brand mismatch); still on ${current}` };
        }
        return { state: deps.sessionState(), opened };
    });

    // Closing a window is a host-chrome verb, not a page one: a window is not a
    // verb of the machine, and the apparatus cannot reach a BaseWindow over CDP.
    ipcMain.handle('session:close', (_event, name: unknown): { state: SessionState } => {
        if (typeof name === 'string' && name) {
            deps.closeWindow(name);
        }
        return { state: deps.sessionState() };
    });

    // ---- the machine form window's surface (server-modify-preload.js exposes
    // exactly these). The form is its OWN window with its own preload.
    ipcMain.handle('form:initial', () => deps.formInitial());
    ipcMain.handle('form:submit', (_event, entry: unknown) => deps.formSubmit(entry));
    ipcMain.handle('form:test', (_event, entry: unknown) => deps.formTest(entry));
    ipcMain.handle('form:identity', (_event, entry: unknown) => deps.formIdentity(entry));
    ipcMain.handle('form:remove', () => deps.formRemove());
    ipcMain.on('form:close', () => deps.closeForm());
}
