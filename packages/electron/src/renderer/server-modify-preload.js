/**
 * server-modify-preload.js — the bridge for the ServerModifyWindow
 * (server-modify.html, a separate BrowserWindow): add / edit / remove one
 * machine. Host chrome ↔ host, over IPC — same discipline as
 * session-preload.js (contextIsolation, exactly the five verbs below, no
 * `require`, no `ipcRenderer`).
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('theiaForm', {
    /** What this window was opened for: { mode: 'add' } or
     *  { mode: 'edit', entry: { name, host, port, pathname?, token } }.
     *  Main owns the window and its context; the page asks on load. */
    initial: () => ipcRenderer.invoke('form:initial'),

    /** Submit the entry → { error? }. Main re-validates at the WRITE
     *  boundary (same rules as the file face) and persists on success; an
     *  error keeps this window open for correction. On success the PAGE
     *  closes itself (main already wrote + pushed the new state). */
    submit: entry => ipcRenderer.invoke('form:submit', entry),

    /** The brand fetch as ADVICE ({ ok, detail }: '✓ ready' /
     *  '✗ ecore … ≠ pair …' / '✗ unreachable') — proves nothing about
     *  the token (/brand is pre-auth), never blocks submit. */
    test: entry => ipcRenderer.invoke('form:test', entry),

    /** Read-only identity of one machine (R-7.1): { ok, keys?: {deps, ecore,
     *  edgecore, code}, detail } — one GET /brand, no writes, no state. */
    identity: entry => ipcRenderer.invoke('form:identity', entry),

    /** Edit mode only: remove THIS machine from the config → { error? }. */
    remove: () => ipcRenderer.invoke('form:remove'),

    /** Close this window (Cancel, or after a successful submit/remove). */
    close: () => ipcRenderer.send('form:close'),
});
