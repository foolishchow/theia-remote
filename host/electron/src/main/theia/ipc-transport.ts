/**
 * ipc-transport.ts — the WS-over-IPC byte relay: the artifact's RPC plane rides
 * an IPC duplex instead of a TCP WebSocket (see theia-preload.js and
 * packages/access/src/browser/transport/ipc-connection-source.ts). Mile A
 * landed this; P-020 retired the TCP leg it replaced.
 *
 * THE MAIN PROCESS IS A DUMB BYTE RELAY — the same discipline the retired TCP
 * plane had, with the input leg swapped from an accepted socket to an IPC
 * channel per webContents:
 *
 *   - the RENDERER speaks the WS client protocol (handshake + RFC 6455
 *     framing): its first bytes are the upgrade head, exactly like a browser
 *     WS would send them;
 *   - THIS side rewrites the head the same way the TCP plane does
 *     (Authorization REPLACED, never forwarded from the page — §9: the
 *     credential lives at the shell and never reaches the renderer);
 *   - everything after the head is relayed byte-for-byte both ways with no
 *     parsing (server wire identical to the TCP form).
 *
 * Session identity: the target is captured AT OPEN (one channel = one
 * session), which mirrors the TCP plane's rule that already-built pipes keep
 * their stream across a switch — a switch reloads the page, which kills this
 * channel (renderer gone) and the new page opens a new channel for the new
 * target.
 */
import { ipcMain, type WebContents } from 'electron';
import * as net from 'net';
import type { EdgeTarget } from '../shared/target';
import { log } from '../shared/log';
import { TRANSPORT_CLOSED, TRANSPORT_CLOSE, TRANSPORT_DATA, TRANSPORT_OPEN, TRANSPORT_SEND } from '../../contract/index';

export interface IpcTransportDeps {
    /** The dial URL NAMES ITS OWN MACHINE (Mile B, ticket ④): its hostname is
     *  the machine's uid vhost (`<uid>.localhost`) — resolve the server from
     *  the URL, not from any shared mutable pointer. */
    getTarget: (url: string) => EdgeTarget | undefined;
    authorizationOf: (target: EdgeTarget) => string | undefined;
}

interface Relay {
    id: number;
    webContents: WebContents;
    target: EdgeTarget;
    upstream: net.Socket;
    headDone: boolean;
    headBuf: Buffer[];
    up: number;
    down: number;
    closed: boolean;
}

/** Rebuild the renderer's handshake head with the server credential injected.
 *  Header semantics (the retired TCP plane's discipline, kept verbatim):
 *  every line is replayed verbatim except Authorization, which is REPLACED
 *  (never forwarded from the page — the page cannot be a credential
 *  principal). The request line's path is PREFIXED with the server's own
 *  mount pathname (upstreamPrefix — the TCP plane's reconstructRequestHead
 *  had this; the pane's origin is the vhost, whose path space is root, so
 *  the prefix must be restored here for a pathname-mounted server). */
function rewriteAuthorization(head: Buffer, authorization: string | undefined, upstreamPrefix = ''): Buffer {
    const lines = head.toString('latin1').split('\r\n'); // the head is ASCII; latin1 keeps bytes 1:1
    // request line: "GET /socket.io/?… HTTP/1.1" → "GET <prefix>/socket.io/?… HTTP/1.1"
    const firstSpace = lines[0].indexOf(' ');
    const secondSpace = lines[0].indexOf(' ', firstSpace + 1);
    if (upstreamPrefix && secondSpace > 0) {
        const path = lines[0].slice(firstSpace + 1, secondSpace);
        lines[0] = lines[0].slice(0, firstSpace + 1) + upstreamPrefix + path + lines[0].slice(secondSpace);
    }
    const kept = lines.filter((line, i) => i === 0 || !/^authorization:/i.test(line));
    const withAuth = authorization ? [...kept, `Authorization: ${authorization}`] : kept;
    return Buffer.from(withAuth.join('\r\n') + '\r\n\r\n', 'latin1');
}

export function registerIpcTransport(deps: IpcTransportDeps): void {
    let nextId = 1;
    const relays = new Map<number, Relay>();

    const finish = (r: Relay, why: string): void => {
        if (r.closed) { return; }
        r.closed = true;
        relays.delete(r.id);
        try { r.upstream.destroy(); } catch { /* already gone */ }
        if (!r.webContents.isDestroyed()) {
            r.webContents.send(TRANSPORT_CLOSED, r.id);
        }
        log(`[ipc-transport] #${r.id} closed (${why}; ↑${r.up} ↓${r.down} bytes) → edge ${r.target.name} ${r.target.host}:${r.target.port}`);
    };

    ipcMain.handle(TRANSPORT_OPEN, (event, url: string) => {
        const target = deps.getTarget(String(url));
        if (!target) {
            throw new Error('no session target (onboarding)');
        }
        const r: Relay = {
            id: nextId++,
            webContents: event.sender,
            target,
            upstream: net.connect(target.port, target.host),
            headDone: false,
            headBuf: [],
            up: 0,
            down: 0,
            closed: false,
        };
        relays.set(r.id, r);
        r.upstream.on('error', e => finish(r, `edge error ${e.message}`));
        r.upstream.on('close', () => finish(r, 'edge closed'));
        r.upstream.on('data', (chunk: Buffer) => {
            if (r.closed) { return; }
            r.down += chunk.length;
            if (!r.webContents.isDestroyed()) {
                r.webContents.send(TRANSPORT_DATA, r.id, chunk);
            } else {
                finish(r, 'renderer gone');
            }
        });
        r.webContents.once('destroyed', () => finish(r, 'renderer gone'));
        log(`[ipc-transport] #${r.id} open ${String(url).slice(0, 96)} → edge ${target.name} ${target.host}:${target.port} (token ${target.token ? 'injected' : 'OFF'})`);
        return r.id;
    });

    ipcMain.on(TRANSPORT_SEND, (_event, id: number, bytes: Uint8Array) => {
        const r = relays.get(id);
        if (!r || !(bytes instanceof Uint8Array)) { return; }
        const chunk = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (!r.headDone) {
            r.headBuf.push(chunk);
            const all = Buffer.concat(r.headBuf);
            const end = all.indexOf('\r\n\r\n');
            if (end < 0) {
                if (all.length > 0x10000) { finish(r, 'runaway handshake head'); }
                return;
            }
            const head = rewriteAuthorization(all.subarray(0, end), deps.authorizationOf(r.target), r.target.pathname);
            r.headDone = true;
            r.headBuf = [];
            r.up += head.length;
            r.upstream.write(head);
            const rest = all.subarray(end + 4);
            if (rest.length > 0) {
                r.up += rest.length;
                r.upstream.write(rest);
            }
            return;
        }
        r.up += chunk.length;
        r.upstream.write(chunk);
    });

    ipcMain.on(TRANSPORT_CLOSE, (_event, id: number) => {
        const r = relays.get(id);
        if (!r) { return; }
        // the renderer already gave up; end() (FIN) lets the close frame
        // flush if it was queued — but nothing waits on it.
        try { r.upstream.end(); } catch { /* already gone */ }
        finish(r, 'renderer closed');
    });
}
