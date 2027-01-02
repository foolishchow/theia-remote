/**
 * session-preload.js — the bridge between the server list window (session.html)
 * and the host's main process. Host chrome ↔ host, over IPC.
 *
 * Why IPC and not HTTP: the list is the HOST's UI, and the shell's HTTP origin
 * belongs to the artifact (the vhost serving face) + the server. Routing
 * chrome through that origin would put shell routes in front of the artifact's
 * serving path and hand the list a document that has to navigate on every
 * click — a navigating document paints white between pages, and an error in
 * the middle leaves a blank page. IPC has neither property: the document loads
 * once and every state change is a message.
 *
 * contextIsolation keeps this surface honest: the page gets exactly the four
 * verbs below (no `require`, no `ipcRenderer`), and the artifact page — a
 * different webContents on a different origin — shares nothing with it.
 *
 * The machine form's verbs (add/edit/remove/test) are NOT here: the form is
 * its OWN window with its own preload (server-modify-preload.js). This
 * surface is the switcher's: read the state, ask for a switch, ask main to
 * open the form, subscribe to pushes.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('theiaSession', {
    /** { current: '<name>', targets: [{ name, host, port }] } */
    state: () => ipcRenderer.invoke('session:state'),

    /** Ask for a switch; resolves to { state, error? } — `state` is the
     *  AUTHORITATIVE post-switch state (the renderer repaints from it, so the
     *  highlight can never drift from what the host actually serves). */
    switchTo: prefix => ipcRenderer.invoke('session:switch', prefix),

    /** Ask for a SECOND window on this machine; resolves to { state, error?,
     *  opened? }. `opened:false` without an error = the machine was already on
     *  screen and main focused that window instead (one machine, one window). */
    openInNewWindow: prefix => ipcRenderer.invoke('session:open', prefix),

    /** Close the window that shows this machine (the viewer goes; the machine
     *  stays). The menu's `Close “X” Window` calls the same verb in main. */
    closeWindow: prefix => ipcRenderer.invoke('session:close', prefix),

    /** Ask MAIN to open the machine form window: openForm('add') or
     *  openForm('edit', name) — the form is a separate BrowserWindow
     *  (server-modify.html), never a state of this document. */
    openForm: (mode, name) => ipcRenderer.invoke('session:open-form', { mode, name }),

    /** Subscribe to state pushes (menu / test apparatus / a refused switch /
     *  a machine added-edited-removed in the form window). */
    onState: callback => {
        ipcRenderer.on('session:state', (_event, state) => callback(state));
    },
});
