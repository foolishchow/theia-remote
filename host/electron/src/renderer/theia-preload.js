/**
 * theia-preload.js — the artifact page's ONLY channelS from this host: the
 * native-menu `window.ipc` verb and the WS-over-IPC byte duplex
 * `window.__theiaHostTransport` (spike, Mile A — see the bottom half).
 *
 * The artifact's native context-menu bridge (packages/access
 * host-context-menu-renderer.ts) takes the native path only when BOTH hold,
 * re-checked per render:
 *   window.__theiaHostCapabilities?.ctxmenu            ← declared by main (presence)
 *   typeof window.ipc?.postMessage === 'function'      ← this file
 *
 * `window.ipc` is wry's face; Electron has no such global, so this preload
 * gives the page exactly that one verb and nothing else. contextIsolation
 * stays ON: the page receives the function, never `ipcRenderer` — a channel,
 * not an escape hatch (same discipline as session-preload.js, which serves the
 * list window instead).
 *
 * The capability declaration itself is NOT here: it rides main.ts's
 * executeJavaScript on `dom-ready` together with the appearance declaration,
 * because `__theiaHostCapabilities` is a merge slot the page also writes
 * (`updateAppearance`) — a contextBridge object is frozen, a main-world
 * property is not.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ipc', {
    /** page → host, plain string (the wire is line-oriented, same as wry). */
    postMessage: message => ipcRenderer.send('theia-host-ipc', String(message)),
});

// SPIKE (WS-over-IPC, Mile A) — the byte duplex the artifact's IPC transport
// (packages/access ipc-connection-source.ts) dials instead of a real
// WebSocket. PRESENT BEFORE ANY PAGE SCRIPT (contextBridge), which is the
// whole reason this is a separate global and not a __theiaHostCapabilities
// entry: the ConnectionSource rebind happens around app start, before
// main's dom-ready executeJavaScript could have merged the capabilities
// object. A channel, not an escape hatch: open/send/close + two events, and
// the bytes stay opaque to the preload world.
//
// NO `version` FIELD. The artifact reads this by PRESENCE: one host serves
// every artifact version it can load, so a version would be a number the other
// side has to match, and there is nothing to match against.
const transportChannels = new Map();
contextBridge.exposeInMainWorld('__theiaHostTransport', {
    open: (url, handlers) => ipcRenderer.invoke('theia-transport:open', url).then(id => {
        transportChannels.set(id, handlers);
        return id;
    }),
    send: (id, bytes) => ipcRenderer.send('theia-transport:send', id, bytes),
    close: id => ipcRenderer.send('theia-transport:close', id),
});
ipcRenderer.on('theia-transport:data', (_e, id, bytes) => {
    transportChannels.get(id)?.onData(new Uint8Array(bytes));
});
ipcRenderer.on('theia-transport:closed', (_e, id) => {
    const handlers = transportChannels.get(id);
    if (handlers) {
        transportChannels.delete(id);
        handlers.onClose();
    }
});
