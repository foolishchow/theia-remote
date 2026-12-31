// ipc-connection-source.ts — WS-over-host-IPC transport (SPIKE, Mile A:
// "WS 改走 Electron IPC,7777 origin 不动"). The host declares a byte duplex
// (`window.__theiaHostTransport`, contextBridge face, present before any page
// script); this module makes the artifact's engine.io dial ride it INSTEAD of a
// real WebSocket over TCP.
//
// DESIGN (why this is small): engine.io-client 6 treats `transports: [cls]` as
// an array of transport IMPLEMENTATIONS, and its built-in WS transport exposes
// `createSocket(uri)` as its construction point — so we register a transport
// whose "socket" is a shim that DUCK-TYPES the WebSocket interface. Everything
// above the shim (engine.io protocol: OPEN/CLOSE/ping/pong packets, socket.io
// reconnection, INITIAL_CONNECT negotiation, frontendId exchange) is STOCK
// code running untouched; everything below it (the WS client protocol: HTTP
// upgrade handshake, RFC 6455 framing with client masking) is implemented by
// the shim over the host's byte pipe. The main process stays a DUMB BYTE
// RELAY — it reuses the exact head-rewrite + relay discipline of the TCP plane
// (Authorization replaced at the head, never forwarded from the page; §9
// credential-at-the-shell) with the input leg swapped from a TCP socket to IPC.
//
// CARRIER QUESTION (open for the Action, not settled here): the declaration
// rides `window.__theiaHostTransport` because a contextBridge global is
// guaranteed present BEFORE any page script — while `__theiaHostCapabilities`
// arrives via main's executeJavaScript on dom-ready, which races this
// module's rebind (the ConnectionSource dial happens around app start). Two
// carriers exist by need, not by accident: pre-boot faces need the
// preload-time channel. Whether the protocol folds them into one declared
// surface is a §10 decision for the real Action.
//
// WHAT MILE A DOES NOT CHANGE: the page still loads from the shell's http
// origin (localhost:7777 — statics + REST still TCP); the TCP WS upgrade path
// in the shell stays wired (any OTHER real-WS client still works). Mile B
// (session-scoped http-scheme interception + virtual hosts) is what retires
// the listener — it depends on this transport existing first.

import { io } from 'socket.io-client';
import { transports } from 'engine.io-client';
import { AccessConnectionSource, carryFromSignal } from './connection-source';
import type { WebSocketConnectionSource } from '@theia/core/lib/browser/messaging/ws-connection-source';

/** The host-declared byte duplex (theia-preload.js face). `open` resolves a
 *  channel id; bytes flow both ways; close tears it down.
 *
 *  NO `version`: one host serves every artifact version it can load, so the
 *  declaration is read by PRESENCE. A version field would be a number the other
 *  side has to match — and there is nothing to match against. */
interface HostTransport {
    open(url: string, handlers: { onData: (bytes: Uint8Array) => void; onClose: () => void }): Promise<number>;
    send(id: number, bytes: Uint8Array): void;
    close(id: number): void;
}

function hostTransport(): HostTransport {
    const host = (globalThis as { __theiaHostTransport?: HostTransport }).__theiaHostTransport;
    if (!host) {
        throw new Error('__theiaHostTransport not declared (host precondition)');
    }
    return host;
}

// --- the WebSocket shim: the WS client protocol over the host byte pipe ------

const enum Opcode {
    Continuation = 0x0,
    Text = 0x1,
    Binary = 0x2,
    Close = 0x8,
    Ping = 0x9,
    Pong = 0xA,
}

const CRLFCRLF = new Uint8Array([13, 10, 13, 10]);
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const utf8 = (s: string): Uint8Array => textEncoder.encode(s);
const utf8Decode = (b: Uint8Array): string => textDecoder.decode(b);

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
    if (a.length === 0) { return b; }
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
    outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
        for (let j = 0; j < needle.length; j++) {
            if (haystack[i + j] !== needle[j]) { continue outer; }
        }
        return i;
    }
    return -1;
}

/** A minimal RFC 6455 CLIENT: emits masked frames, parses unmasked ones,
 *  answers server pings with pongs, and performs the HTTP upgrade handshake
 *  itself (the shell relay rewrites the Authorization line on the way to the
 *  server — same discipline as the TCP plane, so the page still holds no
 *  credential). This class duck-types the WebSocket surface engine.io's WS
 *  transport touches: onopen/onmessage/onclose/onerror, binaryType, send,
 *  close. */
class IpcWebSocketShim {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    readonly url: string;
    binaryType: 'blob' | 'arraybuffer' = 'arraybuffer'; // engine.io assigns this from its socket's binaryType
    readyState: number = IpcWebSocketShim.CONNECTING;
    onopen: ((ev: unknown) => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onclose: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;

    private readonly host: HostTransportV1;
    private channel = -1;
    private dead = false;
    private sentClose = false;
    private rx = new Uint8Array(0);
    private handshakeDone = false;
    /** fragmented inbound frame assembly (engine.io never fragments, but the
     *  wire allows it — assemble rather than drop) */
    private fragment: { opcode: number; payload: Uint8Array } | null = null;
    /** strict-FIFO send queue: an async payload (Blob) must not reorder the
     *  frames behind it (EIO relies on transport write order) */
    private sendQueue: Promise<void> = Promise.resolve();

    constructor(url: string, host: HostTransportV1) {
        this.url = url;
        this.host = host;
        host.open(url, {
            onData: bytes => this.onRx(bytes),
            onClose: () => this.shutdown('host channel closed'),
        }).then(id => {
            this.channel = id;
            if (this.dead || this.sentClose) {
                host.close(id);
                return;
            }
            this.enqueueSend(() => this.handshakeHead(url));
        }).catch(() => this.shutdown('open refused'));
    }

    /** engine.io writes the ENCODED packet (string, or binary payload) —
     *  callers only invoke this while the transport is writable (after
     *  onopen), matching real WebSocket semantics. */
    send(data: unknown): void {
        this.enqueueSend(() => this.frameClientPacket(data));
    }

    close(): void {
        if (this.sentClose) { return; }
        this.sentClose = true;
        if (this.readyState === IpcWebSocketShim.OPEN && this.channel >= 0 && !this.dead) {
            try {
                this.enqueueSend(() => this.frame(Opcode.Close, new Uint8Array(0)));
            } catch { /* best effort — the FIN below still tears down */ }
        }
        this.shutdown('client closed');
    }

    // --- outbound ------------------------------------------------------------

    private enqueueSend(build: () => Uint8Array | Promise<Uint8Array>): void {
        this.sendQueue = this.sendQueue.then(async () => {
            if (this.channel < 0 || this.dead) { return; }
            this.host.send(this.channel, await build());
        }).catch(() => { /* one failed frame must not poison the queue */ });
    }

    private handshakeHead(url: string): Uint8Array {
        const u = new URL(url);
        const keyBytes = crypto.getRandomValues(new Uint8Array(16));
        const key = btoa(String.fromCharCode(...keyBytes));
        return utf8(`GET ${u.pathname}${u.search} HTTP/1.1\r\n`
            + `Host: ${u.host}\r\n`
            + `Upgrade: websocket\r\n`
            + `Connection: Upgrade\r\n`
            + `Sec-WebSocket-Key: ${key}\r\n`
            + `Sec-WebSocket-Version: 13\r\n`
            + '\r\n');
    }

    private async frameClientPacket(data: unknown): Promise<Uint8Array> {
        if (typeof data === 'string') {
            return this.frame(Opcode.Text, utf8(data));
        }
        if (data instanceof Blob) {
            return this.frame(Opcode.Binary, new Uint8Array(await data.arrayBuffer()));
        }
        if (data instanceof ArrayBuffer) {
            return this.frame(Opcode.Binary, new Uint8Array(data));
        }
        if (ArrayBuffer.isView(data)) {
            const view = data as Uint8Array;
            return this.frame(Opcode.Binary, new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)));
        }
        return this.frame(Opcode.Text, utf8(String(data)));
    }

    /** client frames are MASKED (RFC 6455 §5.3) */
    private frame(opcode: Opcode, payload: Uint8Array): Uint8Array {
        const mask = crypto.getRandomValues(new Uint8Array(4));
        const len = payload.length;
        const header: number[] = [0x80 | opcode]; // FIN + opcode
        if (len < 126) {
            header.push(0x80 | len);
        } else if (len < 0x10000) {
            header.push(0x80 | 126, (len >> 8) & 0xff, len & 0xff);
        } else {
            header.push(0x80 | 127);
            let rest = len;
            for (let i = 7; i >= 0; i--) { header.push(Math.floor(rest / 2 ** (8 * i)) & 0xff); }
        }
        const out = new Uint8Array(header.length + 4 + len);
        out.set(header, 0);
        out.set(mask, header.length);
        for (let i = 0; i < len; i++) {
            out[header.length + 4 + i] = payload[i] ^ mask[i & 3];
        }
        return out;
    }

    // --- inbound -------------------------------------------------------------

    private onRx(chunk: Uint8Array): void {
        if (this.dead) { return; }
        this.rx = concat(this.rx, chunk);
        if (!this.handshakeDone) {
            const end = indexOfBytes(this.rx, CRLFCRLF);
            if (end < 0) {
                if (this.rx.length > 0x10000) { this.fail('runaway handshake head'); }
                return;
            }
            const head = utf8Decode(this.rx.subarray(0, end));
            if (!/^HTTP\/1\.1 101/.test(head.split('\r\n')[0] ?? '')) {
                this.fail(`handshake refused (${(head.split('\r\n')[0] ?? '').trim()})`);
                return;
            }
            this.handshakeDone = true;
            this.readyState = IpcWebSocketShim.OPEN;
            this.rx = this.rx.subarray(end + 4);
            this.onopen?.({ type: 'open' });
        }
        for (;;) {
            const f = this.parseFrame();
            if (!f) { return; }
            if (f.opcode === Opcode.Continuation) {
                if (this.fragment) { this.fragment.payload = concat(this.fragment.payload, f.payload); }
            } else {
                if (!f.fin) { this.fragment = { opcode: f.opcode, payload: f.payload }; continue; }
                this.deliver(f.opcode, f.payload);
            }
            if (f.fin && this.fragment && f.opcode === Opcode.Continuation) {
                const { opcode, payload } = this.fragment;
                this.fragment = null;
                this.deliver(opcode, payload);
            }
        }
    }

    private deliver(opcode: Opcode, payload: Uint8Array): void {
        switch (opcode) {
            case Opcode.Text:
                this.onmessage?.({ data: utf8Decode(payload) });
                return;
            case Opcode.Binary:
                // honor the binaryType engine.io assigned (blob in browser EIO)
                this.onmessage?.({ data: this.binaryType === 'blob' ? new Blob([payload]) : payload.slice().buffer });
                return;
            case Opcode.Ping:
                this.enqueueSend(() => this.frame(Opcode.Pong, payload));
                return;
            case Opcode.Pong:
                return;
            case Opcode.Close:
                this.enqueueSend(() => this.frame(Opcode.Close, payload)); // echo the close frame (politeness)
                this.shutdown('server closed');
                return;
            default:
                return;
        }
    }

    private parseFrame(): { opcode: Opcode; fin: boolean; payload: Uint8Array } | null {
        const b = this.rx;
        if (b.length < 2) { return null; }
        const fin = (b[0] & 0x80) !== 0;
        const opcode = (b[0] & 0x0f) as Opcode;
        const masked = (b[1] & 0x80) !== 0; // server frames must be unmasked; tolerate either
        let len = b[1] & 0x7f;
        let off = 2;
        if (len === 126) {
            if (b.length < off + 2) { return null; }
            len = (b[off] << 8) | b[off + 1];
            off += 2;
        } else if (len === 127) {
            if (b.length < off + 8) { return null; }
            len = 0;
            for (let i = 0; i < 8; i++) { len = len * 256 + b[off + i]; }
            off += 8;
        }
        let mask: Uint8Array | null = null;
        if (masked) {
            if (b.length < off + 4) { return null; }
            mask = b.subarray(off, off + 4);
            off += 4;
        }
        if (len > 0x2000000 || b.length < off + len) { return null; } // 32 MiB sanity cap
        let payload = b.subarray(off, off + len);
        if (mask) {
            const un = new Uint8Array(len);
            for (let i = 0; i < len; i++) { un[i] = payload[i] ^ mask[i & 3]; }
            payload = un;
        }
        this.rx = b.subarray(off + len);
        return { opcode, fin, payload };
    }

    // --- lifecycle ----------------------------------------------------------

    private fail(reason: string): void {
        this.onerror?.({ message: reason });
        this.shutdown(reason);
    }

    private shutdown(_reason: string): void {
        if (this.dead) { return; }
        this.dead = true;
        this.readyState = IpcWebSocketShim.CLOSED;
        if (this.channel >= 0) {
            try { this.host.close(this.channel); } catch { /* already gone */ }
        }
        this.onclose?.({ type: 'close', reason: _reason });
    }
}

/** The engine.io transport: the built-in WS transport with the CONSTRUCTION
 *  point swapped for the shim. `name` stays 'websocket' (inherited) — so the
 *  EIO handshake query still says `transport=websocket` and the server's wire
 *  sees exactly what the TCP plane would have delivered. */
class IpcWebSocketTransport extends transports.websocket {
    protected createSocket(uri: string): unknown {
        return new IpcWebSocketShim(uri, hostTransport());
    }
}

/** The `__from__`-carrying ConnectionSource for hosts that declared the IPC
 *  byte pipe: identical to AccessConnectionSource except the socket.io client
 *  is built with OUR transport implementation instead of the real WebSocket.
 *  All socket.io options are mirrored from the stock createWebSocket (see
 *  ws-connection-source.ts) — this is the same dial with a different leg 1. */
export class AccessIpcConnectionSource extends AccessConnectionSource {
    protected override createWebSocket(url: string): ReturnType<WebSocketConnectionSource['createWebSocket']> {
        return io(carryFromSignal(url), {
            path: this.createSocketIoPath(url),
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 10000,
            reconnectionAttempts: Infinity,
            transports: [IpcWebSocketTransport],
        }) as unknown as ReturnType<WebSocketConnectionSource['createWebSocket']>;
    }
}
