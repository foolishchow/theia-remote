#!/usr/bin/env node
/**
 * mem-curve.mjs — the WebContent memory-curve measurement rig (README §meas).
 *
 * ONE question, hands-off: does the WebContent process RSS plateau or grow
 * linearly across runtime switches? The rig orchestrates the whole topology,
 * samples RSS every few seconds, and prints the curve + a per-switch summary:
 *
 *   1. cargo build the gpui host (skip: THEIA_GPUI_MEM_SKIP_BUILD=1)
 *   2. node examples/backend/src/host.mjs        — machine-a…e :3001-3005
 *   3. run the host binary with THEIA_GPUI_AUTO_SWITCH=<secs> (host.rs's
 *      toggle rig — same path as the sidebar: switch_backend → page reload)
 *   4. sample: host RSS / WebContent / Networking / GPU / each runtime +
 *      its plugin hosts, every THEIA_GPUI_MEM_SAMPLE_SECS
 *   5. correlate: [switch] lines from the host's stderr are wall-stamped;
 *      each sample row carries the switch count at sample time
 *
 * Readout: the `wc` (WebContent) column across `sw` (switch count) is the
 * verdict input — flat-top after the first switch(es) = high-water plateau;
 * steady MB-per-switch = a real per-reload leak. The `304` counter proves the
 * relay's revalidation caching carried the run (304s/static hits).
 *
 * WebKit helper DISCOVERY (the macOS subtlety): WKWebView's XPC services
 * (WebContent / Networking / GPU) are spawned VIA LAUNCHD — PPID=1, never
 * children of the host process — so a process-tree walk finds nothing. They
 * are resolved by CONNECTION instead: the webview's Networking process is the
 * only thing besides the host that holds TCP to the relay (:7888), and the
 * helpers of one webview share one spawn instant (lstart) — so the group =
 * every WebKit XPC helper with that same lstart (Safari's helpers carry
 * their own instants). Resolved once and cached: helpers live as long as the
 * webview (a page reload keeps them), re-resolved only if a tracked pid
 * vanishes. Backends + plugin hosts, by contrast, ARE real children — plain
 * pgrep -P trees.
 *
 * Self-contained BY DESIGN: node stdlib only. Cleanup is child.kill(SIGTERM)
 * all the way down (host.mjs forwards to its backends; host death reaps the
 * WebKit helpers) — no pkill, ever.
 *
 * Env knobs (all optional):
 *   THEIA_GPUI_MEM_SWITCH_SECS  (default 25)  auto-switch interval
 *   THEIA_GPUI_MEM_ROUNDS       (default 14)  switches before the tail
 *   THEIA_GPUI_MEM_SAMPLE_SECS  (default 5)   sampling period
 *   THEIA_GPUI_MEM_BACKENDS     (default 5)   fleet size (config.mjs aligned)
 *   THEIA_GPUI_MEM_SKIP_BUILD   (default off) 1 = reuse target/debug binary
 *
 * Prereq: examples/gpui-webview/dist/.unpacked/<ui dir> exists (copy-dist)
 * (scripts/copy-dist.mjs) and the runtime/relay ports (3001-300N, 7888/7889)
 * are free.
 */
import { spawn, execSync } from 'node:child_process';
import * as net from 'node:net';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const CRATE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(CRATE, '../..');
const HOST_BIN = path.join(CRATE, 'target/debug/gpui-webview-host');
const FRONTEND_DIR = path.join(CRATE, 'dist/.unpacked/ui');

const SWITCH_SECS = Number(process.env.THEIA_GPUI_MEM_SWITCH_SECS || 25);
const ROUNDS = Number(process.env.THEIA_GPUI_MEM_ROUNDS || 14);
const SAMPLE_SECS = Number(process.env.THEIA_GPUI_MEM_SAMPLE_SECS || 5);
const SKIP_BUILD = process.env.THEIA_GPUI_MEM_SKIP_BUILD === '1';
// runtime fleet size (must match the machine count in examples/backends.json)
const NB = Number(process.env.THEIA_GPUI_MEM_BACKENDS || 5);

// runtime ports :3001..:300N + relay entry/http
const PORTS = [...Array(NB).keys()].map(i => 3001 + i).concat([7888, 7889]);
const bePort = i => 3001 + i;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const MB = kb => Math.round(kb / 1024);

/** TCP port occupied? (connect attempt — NEVER kill whatever holds it:
 *  a live demo looks exactly like a stray process from the outside.) */
const portBusy = port => new Promise(resolve => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
});

/** Wait until a port answers TCP (any status). */
async function waitPort(port, timeoutMs) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (await portBusy(port)) return;
        await sleep(500);
    }
    throw new Error(`port :${port} never answered within ${Math.round(timeoutMs / 1000)}s`);
}

const childrenOf = pid => {
    try {
        return execSync(`pgrep -P ${pid}`, { encoding: 'utf8' })
            .trim().split('\n').filter(Boolean).map(Number);
    } catch { return []; } // pgrep exit 1 = no children
};

/** BFS descendants (pid excluded) — works for backends/plugin hosts (real
 *  children), NOT for the WebKit XPC helpers (launchd-owned, see header). */
function descendants(pid) {
    const out = [];
    const q = [pid];
    while (q.length) {
        for (const c of childrenOf(q.shift())) { out.push(c); q.push(c); }
    }
    return out;
}

const lstartOf = pid => {
    try {
        return execSync(`ps -o lstart= -p ${pid}`, { encoding: 'utf8' }).trim();
    } catch { return null; }
};

/** Every WebKit XPC helper on the system, grouped by spawn instant:
 *  Map<lstart, { wc: [pid], net: [pid], gpu: [pid] }>. */
function webkitGroupsByBirth() {
    const groups = new Map();
    let out = '';
    try {
        out = execSync('ps -axo pid=,lstart=,args=', { encoding: 'utf8' });
    } catch { return groups; }
    for (const line of out.split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(.+?)\s+\/(.*)$/);
        if (!m) continue;
        const [, pidS, lstart, args] = m;
        const cls = args.includes('WebKit.WebContent.xpc') ? 'wc'
            : args.includes('WebKit.Networking.xpc') ? 'net'
            : args.includes('WebKit.GPU.xpc') ? 'gpu'
            : null;
        if (!cls) continue;
        const g = groups.get(lstart) ?? { wc: [], net: [], gpu: [] };
        g[cls].push(Number(pidS));
        groups.set(lstart, g);
    }
    return groups;
}

/** Resolve THE webview's helper group: the only established TCP to the relay
 *  that isn't the host's own listener is the webview's Networking; its
 *  lstart pins the group. Returns null while no connection is up (e.g. a
 *  reload's dead instant) — caller retries next sample. */
function resolveWebkitGroup(hostPid) {
    let conns = '';
    try {
        conns = execSync('lsof -nP -i TCP:7888', { encoding: 'utf8' });
    } catch { return null; }
    const groups = webkitGroupsByBirth();
    for (const line of conns.split('\n')) {
        if (!line.includes('ESTABLISHED')) continue;
        const pid = Number(line.trim().split(/\s+/)[1]);
        if (!pid || pid === hostPid) continue;
        const birth = lstartOf(pid);
        const g = birth && groups.get(birth);
        if (g && g.wc.length) return g; // a WebKit helper group, not a stray client
    }
    return null;
}

// --- the measurement ---------------------------------------------------------
const switches = [];       // { wall, line } per [switch]
let http200 = 0, http304 = 0;
const samples = [];        // one row per sample

let hostProc = null, backendsProc = null;
let webkit = null;        // cached helper group (see header)
const T0 = Date.now();
const stamp = s => `[mem-curve +${String(Math.round((Date.now() - T0) / 1000)).padStart(4)}s] ${s}`;

try {
    // 0. preflight: artifact + free ports
    if (!fs.existsSync(path.join(FRONTEND_DIR, 'index.html'))) {
        throw new Error(`frontend artifact missing: ${FRONTEND_DIR} — run scripts/copy-dist.mjs first`);
    }
    for (const p of PORTS) {
        if (await portBusy(p)) throw new Error(`port :${p} already in use — stop whatever holds it (never auto-killed)`);
    }
    console.log(stamp(`preflight ok (frontend artifact, ports ${PORTS.join('/')} free)`));

    // 1. build the host binary (fresh binary = fresh cache-header code)
    if (!SKIP_BUILD) {
        console.log(stamp('cargo build…'));
        execSync('cargo build', { cwd: CRATE, stdio: 'inherit' });
    } else if (!fs.existsSync(HOST_BIN)) {
        throw new Error(`no binary at ${HOST_BIN} and THEIA_GPUI_MEM_SKIP_BUILD=1`);
    }

    // 2. backends (examples/backend owns the spawn; we only own its lifetime)
    console.log(stamp(`starting backends (machine-a..${String.fromCharCode(96 + NB)} :3001-${3000 + NB})…`));
    backendsProc = spawn(process.execPath, [path.join(REPO, 'examples/backend/src/host.mjs')], {
        cwd: REPO, stdio: ['ignore', 'inherit', 'inherit'],
    });
    for (let i = 0; i < NB; i++) {
        await waitPort(bePort(i), 180_000); // first cold machines unpack their app copy
    }
    const backends = childrenOf(backendsProc.pid).filter(p => p !== process.pid);
    if (backends.length !== NB) throw new Error(`expected ${NB} backend children of host.mjs, found ${backends.length}`);
    console.log(stamp(`backends up (${backends.join(', ')})`));

    // 3. the gpui host with the auto-switch rig on
    console.log(stamp(`starting host: THEIA_GPUI_AUTO_SWITCH=${SWITCH_SECS}s, ${ROUNDS} rounds, sample every ${SAMPLE_SECS}s`));
    hostProc = spawn(HOST_BIN, [], {
        cwd: CRATE,
        env: { ...process.env, THEIA_GPUI_AUTO_SWITCH: String(SWITCH_SECS) },
        stdio: ['ignore', 'ignore', 'pipe'],
    });
    hostProc.stderr.setEncoding('utf8');
    let stderrBuf = ''; // a [switch] line can split across chunk boundaries
    hostProc.stderr.on('data', chunk => {
        stderrBuf += chunk;
        const lines = stderrBuf.split('\n');
        stderrBuf = lines.pop();
        for (const line of lines) {
            if (line.includes('[switch]')) {
            switches.push({ wall: Date.now(), line });
            console.log(`  ${line}`); // the anchor lines, surfaced for the record
        }
            if (line.includes('[http]') && line.includes(' static ')) http200++;
            if (line.includes('[http]') && line.includes('static304')) http304++;
        }
    });
    hostProc.on('exit', code => console.log(stamp(`host exited (${code})`)));
    await waitPort(7888, 60_000);
    console.log(stamp('host up — window open on screen; sampling starts'));

    // 4. sample until ROUNDS switches + a settling tail
    for (;;) {
        const t = Math.round((Date.now() - T0) / 1000);
        // helper group: resolve once, re-resolve only if its pids vanished
        if (!webkit || !webkit.wc.some(p => lstartOf(p))) {
            const g = resolveWebkitGroup(hostProc.pid);
            if (g) {
                webkit = g;
                console.log(stamp(`webkit helpers resolved: wc=${g.wc.length} net=${g.net.length} gpu=${g.gpu.length} (${g.wc.join(',')})`));
            }
        }
        const phs = backends.map(p => descendants(p));
        const pids = [
            hostProc.pid, ...(webkit?.wc ?? []), ...(webkit?.net ?? []), ...(webkit?.gpu ?? []),
            ...backends, ...phs.flat(),
        ];
        // one ps for the whole set: pid+rss (ucomm dropped — XPC ucomm is
        // truncated past 16 chars; classification happened upstream)
        let rows = [];
        try {
            rows = execSync(`ps -o pid=,rss= ${pids.map(p => `-p ${p}`).join(' ')}`, { encoding: 'utf8' })
                .split('\n').map(l => l.trim()).filter(Boolean)
                .map(l => l.split(/\s+/).map(Number))
                .filter(([pid, rss]) => pid && rss);
        } catch { /* all pids raced out — keep prior sample's shape */ }
        const rssOf = pid => {
            const r = rows.find(([p]) => p === pid);
            return r ? r[1] : 0;
        };
        const sum = list => list.reduce((s, p) => s + rssOf(p), 0);
        const s = {
            t, sw: switches.length,
            host: MB(rssOf(hostProc.pid)),
            wc: MB(sum(webkit?.wc ?? [])),
            net: MB(sum(webkit?.net ?? [])),
            gpu: MB(sum(webkit?.gpu ?? [])),
            be: backends.map(p => MB(rssOf(p))),  // per-runtime RSS
            ph: phs.map(l => MB(sum(l))),         // per-runtime plugin hosts
        };
        samples.push(s);
        console.log(row(s));
        // tail anchored to the ROUNDS-TH switch (not the latest): later
        // switches keep firing (the host's rig doesn't know ROUNDS), so a
        // latest-anchored tail shorter than the interval would never expire
        if (switches.length >= ROUNDS && Date.now() - switches[ROUNDS - 1].wall > 15_000) break;
        await sleep(SAMPLE_SECS * 1000);
    }
} finally {
    console.log(stamp('teardown…'));
    try { hostProc?.kill('SIGTERM'); } catch { /* already gone */ }
    try { backendsProc?.kill('SIGTERM'); } catch { /* already gone */ }
    await sleep(3000);
}

// --- readout -------------------------------------------------------------------
function row(s) {
    const n = (v, w) => String(v).padStart(w);
    const tag = i => String.fromCharCode(65 + i); // A, B, C…
    const be = s.be.map((v, i) => `be${tag(i)}=${n(v, 3)}M`).join(' ');
    const ph = s.ph.map((v, i) => `ph${tag(i)}=${n(v, 3)}M`).join(' ');
    return `t=${n(s.t, 4)}s sw=${n(s.sw, 2)} host=${n(s.host, 4)}M wc=${n(s.wc, 4)}M net=${n(s.net, 3)}M gpu=${n(s.gpu, 3)}M ${be} ${ph}`;
}

console.log('\n=== WebContent curve by switch count (first sample at each count) ===');
const bySwitch = new Map();
for (const s of samples) if (!bySwitch.has(s.sw)) bySwitch.set(s.sw, s);
for (const [sw, s] of [...bySwitch.entries()].sort((a, b) => a[0] - b[0])) {
    console.log(`sw=${String(sw).padStart(2)}  wc=${s.wc}M  host=${s.host}M  net=${s.net}M  gpu=${s.gpu}M  (t=${s.t}s)`);
}
const slope = (from, to) => {
    if (!from || !to || to.sw <= from.sw) return null;
    const per = (to.wc - from.wc) / (to.sw - from.sw);
    return `${from.wc}M @sw${from.sw} → ${to.wc}M @sw${to.sw} = ${per >= 0 ? '+' : ''}${per.toFixed(1)}MB/switch`;
};
const first = samples.find(s => s.sw >= 1);
const last = samples.at(-1);
const halfSw = Math.ceil((last?.sw ?? 0) / 2);
const mid = samples.find(s => s.sw >= halfSw);
console.log(`\nwc growth full-run: ${slope(first, last) ?? '(not enough switches)'}`);
console.log(`wc growth 2nd half: ${slope(mid, last) ?? '(not enough switches)'} — ~0 here + nonzero full-run = early-spike plateau; both similar = linear`);
console.log(`static: ${http200} × 200 / ${http304} × 304 (revalidation caching ${http304 > 0 ? 'ACTIVE' : 'not hit — check [http] lines'})`);
console.log(`switches: ${switches.length}`);
