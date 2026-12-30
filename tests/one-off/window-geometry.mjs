// One-off evidence run for multi-window acceptance A-015 (cascade placement).
// NOT part of the green line and NOT a probe: it has no gates, it is not in
// AGENTS' green-line list, and nothing depends on it. It exists because the
// acceptance's planned evidence was "open two windows and look" — this does the
// looking with numbers, and it is the only way to read a BaseWindow's bounds
// (CDP has no Browser.getWindowForTarget in Electron; the main process does
// have a Node inspector).
//
// Run: node tests/one-off/window-geometry.mjs   (needs the demo fleet up:
//      node examples/backend/src/host.mjs)
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const BIN = path.join(ROOT, 'node_modules/.bin/electron');
const PROFILE = '/tmp/window-geometry-profile';
const CDP = 9445;
const INSPECT = 9341;
const RQ = "process.getBuiltinModule('module')"
    + `.createRequire('${ROOT}/packages/electron/package.json')('electron')`;
fs.rmSync(PROFILE, { recursive: true, force: true });

const log = [];
const child = spawn(BIN, [
    '--no-sandbox',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=CalculateNativeWinOcclusion',
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${CDP}`,
    `--inspect=${INSPECT}`,
    path.join(ROOT, 'packages/electron'),
], {
    env: {
        ...process.env,
        THEIA_REMOTE_BACKENDS_FILE: path.join(ROOT, 'examples/backends.json'),
        THEIA_REMOTE_TEST_BOOT_LIST: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
});
for (const s of [child.stdout, child.stderr]) {
    s.setEncoding('utf8');
    s.on('data', c => String(c).split('\n').forEach(l => l && log.push(l)));
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 90_000, step = 500) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
        try { const v = await fn(); if (v) return v; } catch { /* keep polling */ }
        await wait(step);
    }
    return false;
};

const out = {};
try {
    const browser = await until(() => puppeteer.connect({ browserURL: `http://127.0.0.1:${CDP}` }), 60_000);
    if (!browser) throw new Error('CDP never came up');
    const mainEval = async expression => {
        const list = await (await fetch(`http://127.0.0.1:${INSPECT}/json/list`)).json();
        const ws = new WebSocket(list[0].webSocketDebuggerUrl);
        await new Promise(r => ws.on('open', r));
        const reply = await new Promise((resolve, reject) => {
            ws.on('message', m => { const msg = JSON.parse(String(m)); if (msg.id === 1) resolve(msg); });
            ws.on('error', reject);
            ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
        });
        ws.close();
        return reply.result?.result?.value;
    };
    const windows = async () => JSON.parse(await mainEval(
        `JSON.stringify(${RQ}.BaseWindow.getAllWindows().map(w => ({ id: w.id, title: w.getTitle(), bounds: w.getBounds() })))`) || '[]');

    await until(async () => (await browser.pages()).find(p => p.url().includes('.localhost')), 120_000);
    await wait(4000);
    const first = (await windows()).find(w => w.title.includes('machine-a'));
    out.first = first && { id: first.id, title: first.title, bounds: first.bounds };

    const side = await until(async () => (await browser.pages()).find(p => p.url().includes('session.html')), 60_000);
    if (!side) throw new Error('no session/sidebar page');
    // the work area the SHELL sees, read right before the open: the placement
    // rule is clamp(centre + 28 * <Theia windows already open>), and the primary
    // display can move between opens on a multi-monitor desk, so this is the
    // only fair baseline
    out.workArea = JSON.parse(await mainEval(`JSON.stringify(${RQ}.screen.getPrimaryDisplay().workArea)`) || 'null');
    out.openReply = (await side.evaluate(() => window.theiaSession.openInNewWindow('machine-b')))?.opened;

    const second = await until(async () => (await windows()).find(w => w.title.includes('machine-b')), 120_000);
    if (!second) throw new Error('second window never appeared');
    out.second = { id: second.id, title: second.title, bounds: second.bounds };
    out.delta = {
        x: out.second.bounds.x - out.first.bounds.x,
        y: out.second.bounds.y - out.first.bounds.y,
    };
    // reproduce the documented rule from the work area (independent of the
    // shell's own code: the acceptance's wording, not an import)
    const a = out.workArea;
    const W = 1440, H = 900;
    const w = Math.min(W, a.width), h = Math.min(H, a.height);
    const clamp = (v, base, room) => Math.round(Math.max(base, Math.min(v, base + room)));
    out.expected = {
        x: clamp(a.x + (a.width - w) / 2 + 28 * 1, a.x, a.width - w),
        y: clamp(a.y + (a.height - h) / 2 + 28 * 1, a.y, a.height - h),
    };
    out.matches = out.second.bounds.x === out.expected.x && out.second.bounds.y === out.expected.y;
    const inside = b => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
    out.clampedInside = inside(out.second.bounds) && inside(out.first.bounds);
    out.notOnTopOfFirst = out.second.bounds.x !== out.first.bounds.x || out.second.bounds.y !== out.first.bounds.y;
    console.log(JSON.stringify(out, null, 2));
} catch (e) {
    console.log('ERROR', e?.message ?? e, JSON.stringify(out, null, 2));
} finally {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
    await wait(2500);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
    process.exit(0);
}
