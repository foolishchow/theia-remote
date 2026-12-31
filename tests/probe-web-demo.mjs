/**
 * Gateway demo probe — the SAME-ORIGIN GATEWAY FORM's consistency test
 * (transport protocol §2 gateway form, P-012; B-5 mechanics under test).
 *
 *     node tests/probe-web-demo.mjs
 * Exit 0 = all gates pass. Prerequisite:
 *   npx tsc -p examples/web/tsconfig.json
 *
 * AS-RUN = §9-COMPLIANT (reworked 2026-12-14; slimmed 2026-12-16): the probe
 *   IS the operator, and there is no bare-TCP runtime anywhere in this run —
 *   that form has no legal shape (§9 裁定 1). Per machine the probe unpacks
 *   the ARTIFACT SOURCE's install tar (packages/theia/dist — the same source
 *   `examples/backend` reads; the SHELL's own dist is the slim consumption
 *   face manifest.json + frontend.tgz, and a stale shell dist now fails the boot
 *   brand check loudly instead of passing "consistently stale"),
 *   stamps a per-machine token + prefix + the selective-3 plugin surface into
 *   config/server.yaml, boots the server EDGE, waits for its pre-auth
 *   `GET /brand`, and publishes the manifest the router reads
 *   (`THEIA_REMOTE_BACKENDS_FILE`; the demo's `{machines:[...]}` shape) — i.e.
 *   it plays `examples/backend`'s role. The gateway host under test is a PURE
 *   ROUTER over those edges (boot-time brand check, token injection on both
 *   planes, never spawns, never supervises). This is TOPOLOGY-COMPLIANCE
 *   evidence (real shell + real edges); the backend-contract probe carries the
 *   product-level gates — see its header.
 *
 * What this probe locks (and what each family proves):
 *   G1  assembly load — the host logs the CURRENT manifest.json `code`
 *       (a pure consumer of the pair, same as the web/electron hosts).
 *   G2  gateway mechanics (protocol B-5, plain HTTP — no browser):
 *       root session index; tail-slash 301 WITH QUERY PRESERVED (the
 *       workspace rides in the query — losing it loses the session
 *       argument); prefix-scoped static serving (bundle.js inside
 *       /machine-a/…, the relative-resolution lock working FOR us);
 *       the slim shell face (G2.4a: dist = manifest.json + frontend.tgz,
 *       runtime/install tars live in the ARTIFACT SOURCE for the operator;
 *       slimmed 2026-12-16, §9 裁定 1) + assembly rejection of the one
 *       integrity face that remains (G2.4b ui tar tamper,
 *       pre-listen, reason distinguishable).
 *   G3  two prefixes, two sessions, two backends — /machine-a/ and
 *       /machine-b/ on ONE origin, two distinct runtime PIDs; each tree
 *       shows its OWN workspace marker (the runtime's LAUNCH workspace —
 *       §6a-2 process topology: backends are independently started
 *       processes, the router never spawns anything; the ?workspace=
 *       page query is retired with the lazy form); A's edit persists to
 *       A's disk only.
 *   G4  six functional gates over the gateway — boot/tree/edit+save/
 *       reread/terminal/search, all with NO auth env set (the origin gate
 *       was RETIRED 此前, and so was the artifact slot itself
 *       (2026-12-14): nothing in the artifact judges, so attach is
 *       unconditional; the relay's as-arrived Host
 *       replay (B-5) is still exercised as header hygiene (a rewriting
 *       proxy stays a shell bug regardless of the gate).
 *   G5  prefix affinity across reload — the affinity key is the PATH
 *       PREFIX, not the connection: reload keeps the SAME runtime PID
 *       (desktop semantics per prefix — the contrast with the
 *       per-connection web demo, probed there as G5 reconnect-new).
 *   G6  webview — markdown preview opens (vhost iframe <uuid>.webview.
 *       localhost:<port>, the B-5/P-012b vhost mechanism — requires the
 *       page to be opened via the localhost NAME, not an IP literal),
 *       asset-plane reverse proxy carries the iframe src + the preview
 *       renders the file content (the SEVENTH functional face, first
 *       live on the gateway form).
 *   G9  launcher-edge consumer (B-route wiring — the installable form
 *       as a runtime service, the server's FIRST consumer): the server's
 *       /brand answers PRE-AUTH while a bare request 401s (auth really
 *       on — otherwise the injection gates are vacuous), the router's
 *       BOOT brand check passes against its own pair, and BOTH planes
 *       carry the shell's token INJECTION (a REST leg through the router
 *       passes the authed server — 403 from the runtime's cookie face, not
 *       the server's 401 — and the cookie'd leg 200s; a signalled WS with
 *       a complete upgrade head dials through to 101). A reachable server with a
 *       WRONG `servercore` (fake, second router boot) is REFUSED: boot log
 *       + 502 on the prefix — §1a at runtime (miswire = explicit error,
 *       never silent RPC weirdness).
 *   G11 host appearance declaration (`__theiaHostCapabilities.appearance`):
 *       the host owns the workbench's look — it declares color theme / font
 *       size / font family at document start and may re-run the same snippet
 *       at any time. The artifact lands them in SESSION scope (in-memory,
 *       narrowest scope, never written to settings.json) and installs
 *       `__handleAppearance` only once its preference service is ready, so
 *       the host snippet's two branches cover the two phases and the
 *       handler's presence is the artifact->host handshake. Gates: declared →
 *       the real class/font land (hcLight, 20px, Menlo) + handshake;
 *       runtime re-declaration switches in place (same document); `null`
 *       clears ONE key (incremental) back to the user value; a theme LABEL
 *       is refused loudly (a silent fallback would look like a working
 *       write); a second client does NOT inherit (session, not disk); the
 *       declaration is read by PRESENCE — an unknown key in `prefs` is named
 *       and skipped while the known key in the same payload still lands.
 *
 *   (The former G10 — the B-route credential plane's three layers, exercised
 *    on an artifact-gated machine — is GONE with the plane itself: the
 *    artifact-side judgment slot retired 2026-12-14 (protocol §9 余量 ③), so
 *    there is no env-armed artifact gate left to demonstrate, and a
 *    `#credential=` link is no longer a way into a session. The shell plane is
 *    the login boundary: the ONLY credential on this wire is the server's Bearer,
 *    held by the router and never handed to a page.)
 *
 * Independence rule: this probe reproduces the protocol surface as
 * literals (no import of implementation or packages/protocol — same
 * principle as the other probes).
 */
import fs from 'node:fs';
import * as http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { randomBytes, createHash } from 'node:crypto';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST_JS = path.resolve(__dirname, '..', 'examples', 'web', 'lib', 'host.js');
const PKG_ROOT = path.resolve(__dirname, '..', 'packages', 'theia');

// --- 系统 Chrome 解析(puppeteer-core 化:本地浏览器,零下载)--------------------
// env 优先(THEIA_REMOTE_TEST_BROWSER / PUPPETEER_EXECUTABLE_PATH),其次平台
// 默认安装位;找不到 → 人话报错指路(不裸 ENOENT)。GHA runner = 预装 Chrome。
// 注:headless 用 Chrome 新模式(旧 'shell' 壳随 core 化退役)—— probe-shots
// 基线随本变更重拍,P-1.2 审计按新基线。
function resolveChrome() {
    const override = process.env.THEIA_REMOTE_TEST_BROWSER || process.env.PUPPETEER_EXECUTABLE_PATH;
    if (override) return override;
    const candidates = [
        ...(process.platform === 'darwin'
            ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : []),
        ...(process.platform === 'linux'
            ? ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'] : []),
        ...(process.platform === 'win32'
            ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
               'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'] : []),
    ];
    for (const p of candidates) { if (fs.existsSync(p)) return p; }
    console.error('[probe] 未找到 Chrome(puppeteer-core:用本地浏览器,不下载)—— 安装 Google Chrome 或设 THEIA_REMOTE_TEST_BROWSER=/path/to/chrome。');
    process.exit(1);
}
const DIST = path.join(__dirname, '..', 'examples', 'web', 'dist');
// the release set itself: the operator's face (install tars); the shells'
// slim dists are copies of its manifest.json + frontend.tgz only
const ARTIFACT_DIST = path.resolve(__dirname, '..', 'packages', 'theia', 'dist');
const PAIR_JSON = path.join(DIST, 'manifest.json');   // v2 delivery-set manifest (pair-dist §2.3)
const NEEDLE = 'SEPARATE-NEEDLE-9F3A';           // in every workspace's hello.ts (search face)
// EPHEMERAL gateway port by default: a fixed port (7779 was) gets poisoned by
// STALE TABS in the user's real Chrome — any localhost:7779 page left open by a
// previous run/debug session auto-reconnects its socket.io client to whatever
// binds the port next (another probe run), and those ghost ws-open lines carry
// STALE page URLs that fail G7's last-line check (found 2026-12-11; the probe's
// own leaked-browser bug of the same shape is fixed in cleanup()). Pin a port
// with THEIA_REMOTE_GATEWAY_PORT only when debugging the probe itself.
const freePort = () => new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
});
const PORT = Number(process.env.THEIA_REMOTE_GATEWAY_PORT || await freePort());
// localhost NAME (not 127.0.0.1): the webview vhost (*.webview.localhost)
// only resolves under the localhost-name form — B-5/P-012b.
const ORIGIN = `http://localhost:${PORT}`;
const PAGE_A = `${ORIGIN}/machine-a/`;
const PAGE_B = `${ORIGIN}/machine-b/`;
const WS_A = '/tmp/gw-a';
const WS_B = '/tmp/gw-b';
const SHOTS_DIR = path.join(__dirname, 'probe-shots');
const UI_TIMEOUT_MS = 60_000;
const TERM_PROOF_FILE = '/tmp/gateway-term-proof.txt';

// --- idempotent workspace fixtures (two DISTINGUISHABLE workspaces) ---------
function seedWorkspace(dir, markerFile, markerContent) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'README.md'),
        `# gateway demo workspace\n\n${markerContent}\n\nneedle body ${NEEDLE}\n`);
    fs.writeFileSync(path.join(dir, 'hello.ts'),
        `// ${markerContent}\nexport const needle = '${NEEDLE}';\n`);
    fs.writeFileSync(path.join(dir, markerFile), `export const marker = '${markerContent}';\n`);
    fs.writeFileSync(path.join(dir, 'src', 'nested.ts'), `export const nested = '${NEEDLE}';\n`);
}

const results = [];
function gate(name, pass, detail) {
    results.push(pass);
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
async function until(fn, deadlineMs, everyMs = 400) {
    const end = Date.now() + deadlineMs;
    let last;
    while (Date.now() < end) {
        last = await fn();
        if (last) return last;
        await new Promise(r => setTimeout(r, everyMs));
    }
    throw new Error(`condition not met within ${deadlineMs}ms (last=${last})`);
}
async function waitHttp(url, deadlineMs) {
    const end = Date.now() + deadlineMs;
    while (Date.now() < end) {
        try {
            const r = await fetch(url);
            if (r.status > 0) return true;
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 300));
    }
    throw new Error(`http not up: ${url}`);
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

/** All live runtime main.js PIDs (probe hygiene + affinity assertions). */
function backendPids() {
    // Only THIS probe's machine-a/b children: the runtime's argv carries its
    // workspace (/tmp/gw-a | /tmp/gw-b), so the pattern is exact even while
    // machine-l's child (and any other checkout's backends) are alive.
    return new Promise((resolve) => {
        const child = spawn('pgrep', ['-f', 'lib/backend/main[.]js /tmp/gw-[ab]']);
        let out = '';
        child.stdout.on('data', (d) => { out += String(d); });
        child.on('close', () => {
            resolve(out.trim().split('\n').filter(s => /^\d+$/.test(s.trim())).map(s => Number(s.trim())));
        });
        child.on('error', () => resolve([]));
    });
}

/** Open one independent session page (own browser context) on a PREFIX
 *  url; wait for the shell; the explorer tree is asserted by the
 *  caller (marker files differ per workspace). */
async function openSession(browserObj, url, beforeNavigate) {
    const context = await browserObj.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    if (beforeNavigate) {
        // document-start injection (the host's `__theiaHostCapabilities` slot):
        // must be registered BEFORE the first navigation, otherwise it lands
        // after the artifact has already read the declaration.
        await beforeNavigate(page);
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await until(() => page.evaluate(() => Boolean(window.theia && window.theia.container)), UI_TIMEOUT_MS);
    await until(() => page.evaluate(() => {
        const el = document.getElementById('theia-app-shell');
        return Boolean(el && el.isConnected && el.childElementCount > 0);
    }), UI_TIMEOUT_MS);
    // workspace-trust prompt: same backstop as the web demo probe (the
    // pre-decided settings may not have taken; click through if it shows)
    try {
        await until(() => page.evaluate(() => {
            const t = document.body.innerText || '';
            if (t.includes('README.md')) return 'tree';
            const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('Yes, I trust'));
            if (btn) { btn.click(); return 'clicked'; }
            return false;
        }), 45_000, 500);
    } catch { /* neither prompt nor tree — the tree gate reports */ }
    const sidebarOpen = () => page.evaluate(() => {
        const lsp = document.getElementById('theia-left-side-panel');
        return Boolean(lsp && lsp.getBoundingClientRect().width > 100);
    });
    if (!await sidebarOpen()) {
        await page.click('#shell-tab-explorer-view-container', { timeout: 10_000 });
    }
    return page;
}
async function treeShows(page, label) {
    return until(() => page.evaluate((l) => {
        const files = document.getElementById('files');
        return Boolean(files && (files.textContent || '').includes(l));
    }, label), UI_TIMEOUT_MS, 500).then(() => true).catch(() => false);
}
async function openTreeRow(page, label) {
    await until(() => page.evaluate((l) => {
        const files = document.getElementById('files');
        if (!files) return false;
        const node = Array.from(files.querySelectorAll('.theia-TreeNode')).find(n => (n.textContent || '').trim().startsWith(l));
        if (!node) return false;
        const r = node.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        const ev = { bubbles: true, cancelable: true, clientX: r.x + 10, clientY: r.y + Math.min(r.height / 2, 10) };
        node.dispatchEvent(new MouseEvent('mousedown', ev));
        node.dispatchEvent(new MouseEvent('mouseup', ev));
        node.dispatchEvent(new MouseEvent('click', ev));
        node.dispatchEvent(new MouseEvent('mousedown', ev));
        node.dispatchEvent(new MouseEvent('mouseup', ev));
        node.dispatchEvent(new MouseEvent('click', ev));
        node.dispatchEvent(new MouseEvent('dblclick', ev));
        return true;
    }, label), UI_TIMEOUT_MS);
}
async function editorText(page) {
    return page.evaluate(() => Array.from(document.querySelectorAll('.view-lines .view-line')).map(l => l.textContent || '').join('\n'));
}

// --- G2.4 helpers: assembly rejection against THIS host's load path --------
function runHostOnce() {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [HOST_JS, String(PORT + 100)], { stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        const timer = setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error('gateway host did not exit within 30s (no load-time rejection)'));
        }, 30_000);
        child.stderr.on('data', (d) => { err += String(d); });
        child.stdout.on('data', (d) => { err += String(d); });
        child.on('error', (e) => { clearTimeout(timer); reject(e); });
        child.on('exit', (code) => { clearTimeout(timer); resolve({ code, err }); });
    });
}
async function rejectGate(name, mutate, reason) {
    const restore = mutate();
    try {
        const { code, err } = await runHostOnce();
        const rejected = code !== 0;
        const reasonSeen = err.includes(reason);
        const preListen = !/web on http/.test(err);
        gate(name, rejected && reasonSeen && preListen,
            `exit=${code} reason=${reasonSeen ? reason : `NOT FOUND in: ${err.trim().slice(0, 160)}`}${preListen ? ' pre-listen' : ' LISTENED (late reject!)'}`);
    } finally {
        restore();
    }
}
const readPair = () => JSON.parse(fs.readFileSync(PAIR_JSON, 'utf8'));
const writePair = (p) => fs.writeFileSync(PAIR_JSON, JSON.stringify(p, null, 2));
// v2 rejection surface (pair-dist §2.3), SLIMMED 2026-12-16: the shell's
// face is manifest.json + frontend.tgz (§9 裁定 1 — a shell never runs a
// runtime), so the one integrity face is the ui tar. The platform and
// backend-tamper constructions retired with the consumption they tested.
const appendByte = (f) => {
    const orig = fs.readFileSync(f);
    fs.appendFileSync(f, '\n');
    return () => fs.writeFileSync(f, orig);
};

/** §1a step 5, reproduced as a LITERAL (independence rule: no import of the
 *  implementation). The party that SPAWNS the server verifies `server.sha256`
 *  against the archive's own manifest.json — under §9 the shells never spawn, so the
 *  DEPLOYER is the verifier. This probe plays the operator, so it verifies too:
 *  an as-run whose operator skips the check would be an unfaithful stand-in. */
const verifyEdgeBinary = (dir) => {
    const pair = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const entry = pair?.server?.entry;
    const expected = pair?.server?.sha256;
    if (!entry || !expected) throw new Error(`install copy ${dir} carries no launcher.entry/sha256 (§1a)`);
    const actual = 'sha256:' + createHash('sha256').update(fs.readFileSync(path.join(dir, entry))).digest('hex');
    if (actual !== expected) throw new Error(`LAUNCHER INTEGRITY FAILURE in ${dir}: ${entry} ${actual} != ${expected}`);
    return actual;
};

/** Run the reference DEPLOYER once (examples/backend/src/host.mjs) against a
 *  given dist/manifest and resolve with its exit code + combined output. Used by
 *  the spawn-side rejection gate: the refusal must happen in the operator, and
 *  it must happen BEFORE any server process exists. */
const runDeployerOnce = (dist, root, manifest) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.resolve(__dirname, '..', 'examples', 'backend', 'src', 'host.mjs')], {
        cwd: path.resolve(__dirname, '..', 'examples', 'backend'),
        env: {
            ...process.env,
            THEIA_REMOTE_DIST: dist,
            THEIA_REMOTE_UNPACKED_ROOT: path.join(root, 'unpacked'),
            THEIA_REMOTE_DATA_DIR: path.join(root, 'data'),
            THEIA_REMOTE_BACKENDS_FILE: manifest,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', d => { out += String(d); });
    child.stderr.on('data', d => { out += String(d); });
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }); });
});

/** PRE-FLIGHT: this probe IS the operator and it takes ports 3001/3002 for its
 *  OWN edges. A demo instance (examples/backend/src/host.mjs) — or a second
 *  probe — holding them turns the run into "somebody else's edges": gates pass
 *  against processes this run did not start, and teardown kills a bystander
 *  (measured 2026-12-15: a concurrent demo made G11.6 time out, and the probe's
 *  cleanup SIGKILLed the demo's five edges). Loud failure beats a false green. */
const assertPortsFree = async (ports) => {
    for (const port of ports) {
        const busy = await new Promise((resolve) => {
            const socket = net.connect({ host: '127.0.0.1', port });
            socket.once('connect', () => { socket.destroy(); resolve(true); });
            socket.once('error', () => { socket.destroy(); resolve(false); });
        });
        if (busy) {
            console.error(`[probe] port ${port} is ALREADY IN USE — stop the demo (node examples/backend/src/host.mjs) or another probe first.`);
            console.error('[probe] this probe deploys its own edges on 3001-3002; running against somebody else\'s edges would pass gates for the wrong processes.');
            process.exit(2);
        }
    }
};

// --- main -------------------------------------------------------------------

let host = null, browser = null;
const hostLog = [];
const backends = [];
const backendLog = [];
let launcher = null, host2 = null, fakeEdge = null;
const launcherLog = [], host2Log = [];
// browser MUST be closed explicitly — a leaked headless Chrome keeps its tabs
// alive, and their socket.io clients auto-reconnect to whatever binds :7779
// next (another probe run, any dev server): ghost ws-open lines with STALE
// page URLs poison G7's last-line check (found 2026-12-11: a zombie tab parked
// on a workspace-state hash kept re-dialing every subsequent gateway boot).
async function cleanup() {
    try { host?.kill('SIGKILL'); } catch { /* gone */ }
    for (const b of backends) { try { b.kill('SIGKILL'); } catch { /* gone */ } }
    try { await browser?.close(); } catch { /* gone */ }
    try { host2?.kill('SIGKILL'); } catch { /* gone */ }
    try { fakeEdge?.close(); } catch { /* gone */ }
    // the server SIGTERM is FORWARDED to its runtime child (graceful,
    // seconds); its exit propagates 1:1. If it outlives the cap, SIGKILL —
    // the child carries THEIA_PARENT_PID (checkParentAlive) as backstop.
    if (launcher && launcher.exitCode === null) {
        try { launcher.kill('SIGTERM'); } catch { /* gone */ }
        await until(() => launcher.exitCode !== null, 8000, 200).catch(() => {
            try { launcher.kill('SIGKILL'); } catch { /* gone */ }
        });
    }
}
process.on('exit', () => {
    // sync backstop only (async browser.close() can't complete here) — the
    // normal paths await cleanup() before process.exit
    try { host?.kill('SIGKILL'); } catch { /* gone */ }
    for (const b of backends) { try { b.kill('SIGKILL'); } catch { /* gone */ } }
    try { host2?.kill('SIGKILL'); } catch { /* gone */ }
    try { launcher?.kill('SIGKILL'); } catch { /* gone */ } // child self-exits via THEIA_PARENT_PID
    try { fakeEdge?.close(); } catch { /* gone */ }
});

async function main() {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    // §2.6 deployment-unit precondition: the gateway's OWN dist/ (copied
    // from the artifact delivery set) must exist — refresh it so a stale
    // copy never masquerades as a passing assembly (idempotent, seconds).
    spawnSync(process.execPath, [path.join(__dirname, '..', 'examples', 'web', 'scripts', 'copy-dist.mjs')], { stdio: 'inherit' });
    seedWorkspace(WS_A, 'marker-a.ts', 'GATEWAY-WORKSPACE-A');
    seedWorkspace(WS_B, 'marker-b.ts', 'GATEWAY-WORKSPACE-B');

    // --- §9 裁定 1 (P-018, 2026-12-14; slimmed 2026-12-16): a machine IS a
    //     server server. This probe is the operator, and it starts what the
    //     protocol allows: per machine, unpack the ARTIFACT SOURCE's install
    //     tar (packages/theia/dist — the operator's face; the shell's own
    //     dist is the slim manifest.json + frontend.tgz),
    //     stamp a per-machine token into server.yaml (the config file is the
    //     server's only secret carrier — never argv), boot the EDGE, and
    //     publish the demo manifest the router reads (`examples/backends.json`
    //     shape: { machines: [ {prefix, host, port, token} ] }). There is no
    //     bare-TCP runtime in this as-run: that form has no legal shape. ------
    const installTar = fs.readdirSync(ARTIFACT_DIST).find(f => /^theia-remote-server-.*\.tar\.gz$/.test(f));
    if (!installTar) { throw new Error(`no install tar in ${ARTIFACT_DIST} — make pack produces it`); }
    const MANIFEST_FILE = `/tmp/gw-backends-${process.pid}.json`;
    // FIXTURES ARE THIS PROBE'S GARBAGE: every run unpacks the server install tar
    // per machine (~255 MB each) under /tmp, and nothing else ever removes them —
    // measured 2026-12-22, a machine reached 100% disk with tens of GB of
    // `gw-server-*`/`ed-*` left behind by earlier runs. Every path carries the pid,
    // so the clean-up is exact rather than a wildcard.
    // THEIA_REMOTE_KEEP_FIXTURES=1 keeps them for a post-mortem.
    process.on('exit', () => {
        if (process.env.THEIA_REMOTE_KEEP_FIXTURES) {
            console.log(`[probe] fixtures kept: /tmp/gw-*-${process.pid}* (THEIA_REMOTE_KEEP_FIXTURES)`);
            return;
        }
        let names = [];
        try { names = fs.readdirSync('/tmp'); } catch { return; }
        for (const name of names) {
            if (!name.startsWith('gw-') || !name.includes(`-${process.pid}`)) continue;
            try { fs.rmSync(path.join('/tmp', name), { recursive: true, force: true }); } catch { /* in use */ }
        }
    });
    const machines = [];
    /** §9 裁定 2: one server = one session = one credential — minted per machine
     *  here (the demo's manifest carries demo literals instead; same contract). */
    const registerEdge = (prefix, port) => {
        const entry = {
            prefix,
            host: '127.0.0.1',
            port,
            token: `probe-edge-${prefix}-${randomBytes(6).toString('hex')}`,
        };
        machines.push(entry);
        return entry;
    };
    /** Write a manifest in the demo's shape ({machines:[...]}) — the SAME file
     *  the operator and all three shells read. */
    const writeManifest = (file, list) => fs.writeFileSync(file, JSON.stringify({ machines: list }, null, 2));
    const spawnEdge = async (prefix, workspace) => {
        const edge = machines.find(m => m.prefix === prefix);
        const dir = `/tmp/gw-edge-${process.pid}-${prefix}`;
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        spawnSync('tar', ['-xzf', path.join(ARTIFACT_DIST, installTar), '-C', dir], { stdio: 'inherit' });
        verifyEdgeBinary(dir); // §1a step 5 — the spawner verifies (this probe IS the operator)
        const yamlPath = path.join(dir, 'config', 'server.yaml');
        // The install yaml ships the FULL plugin set (97); the probe's UI gates
        // need only the selective-3 surface the bare-runtime as-run had — 97
        // plugins x N edges starves G4.5's search window (measured 2026-12-14).
        const SELECTIVE_3 = [
            'local-dir:./plugins/vscode.markdown-language-features',
            'local-dir:./plugins/vscode.markdown',
            'local-dir:./plugins/vscode.theme-defaults',
        ].join(',');
        fs.writeFileSync(yamlPath, fs.readFileSync(yamlPath, 'utf8')
            .replace('token: ""', `token: ${JSON.stringify(edge.token)}`)
            .replace('prefix: default', `prefix: ${prefix}`)
            .replace(/^  THEIA_DEFAULT_PLUGINS: .*$/m, `  THEIA_DEFAULT_PLUGINS: "${SELECTIVE_3}"`));
        const child = spawn(process.execPath, [
            path.join(dir, 'bin', 'theia-remote-server'),
            '--hostname', '127.0.0.1', '--port', String(edge.port),
            '--workspace', workspace, '--data-dir', `/tmp/gw-edge-data-${process.pid}`,
        ], {
            cwd: dir,
            env: { ...process.env },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        backends.push(child);
        const feed = (stream) => {
            stream.setEncoding('utf8');
            stream.on('data', (d) => {
                for (const line of String(d).split('\n')) {
                    if (line.trim()) { backendLog.push(line); console.log(`[gw:${prefix}]`, line); }
                }
            });
        };
        feed(child.stdout); feed(child.stderr);
        // readiness = the server's own /brand.ready (the spawned runtime reported
        // its bind) — the same contract the router's boot check consumes.
        await until(async () => {
            try {
                const r = await fetch(`http://127.0.0.1:${edge.port}/brand`);
                if (r.status !== 200) return false;
                const b = await r.json();
                return b.ready === true;
            } catch { return false; }
        }, 90_000, 500);
        console.log(`[probe] edge up: /${prefix}/ → 127.0.0.1:${edge.port} (launcher, token stamped, brand ready)`);
        return child;
    };

    // Register EVERY machine before the router boots (a pure router maps; a
    // machine being down is the operator's business).
    await assertPortsFree([3001, 3002]); // see assertPortsFree: never deploy onto a bystander's ports
    const LAUNCHER_PORT = await freePort();
    registerEdge('machine-a', 3001);
    registerEdge('machine-b', 3002);
    registerEdge('machine-l', LAUNCHER_PORT);
    writeManifest(MANIFEST_FILE, machines);
    await Promise.all([spawnEdge('machine-a', WS_A), spawnEdge('machine-b', WS_B)]);
    console.log('[probe] independently-started edges up: 3001, 3002 (probe is the deployer here)');

    // --- /machine-l/ = the installable form's own server (G9): same spawn path,
    //     its own seeded workspace that the REST gate lists (the marker file is
    //     the proof the answer came from THIS runtime, not a cached/guessed one).
    fs.rmSync('/tmp/gw-l', { recursive: true, force: true });
    fs.mkdirSync('/tmp/gw-l', { recursive: true });
    fs.writeFileSync('/tmp/gw-l/GW-L-MARKER.md', 'launcher-edge consumer marker\n');
    launcher = await spawnEdge('machine-l', '/tmp/gw-l');

    host = spawn(process.execPath, [HOST_JS, String(PORT)], {
        env: { ...process.env, THEIA_REMOTE_BACKENDS_FILE: MANIFEST_FILE },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const collectHost = (stream) => {
        stream.setEncoding('utf8');
        let buf = '';
        stream.on('data', (chunk) => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                hostLog.push(line);
                console.log('[gwhost]', line);
            }
        });
    };
    collectHost(host.stdout);
    collectHost(host.stderr);
    await waitHttp(`${ORIGIN}/`, 30_000);
    console.log(`[probe] gateway host up: ${ORIGIN}/`);

    // --- G1: assembly load ----------------------------------------------------
    const pairCode = readPair().identity.code;  // dist/manifest.json = truth; the router log is the checked copy (§2.6 drift guard)
    await until(() => hostLog.some(l => l.includes(`pair ${pairCode}`)), 5_000).catch(() => false);
    gate('G1 assembly load: gateway host logs the CURRENT manifest.json code (pure consumer)',
        hostLog.some(l => l.includes(`pair ${pairCode}`)), `code=${pairCode}`);

    // --- G2: gateway mechanics (plain HTTP, no browser) ------------------------
    const root = await fetch(`${ORIGIN}/`);
    const rootHtml = await root.text();
    gate('G2.1 root is a session index (not a session): 200 html with prefix links',
        root.status === 200 && rootHtml.includes('/machine-a/') && rootHtml.includes('/machine-b/'),
        `status=${root.status}`);

    const redir = await fetch(`${ORIGIN}/machine-a?probe-keep=1`, { redirect: 'manual' });
    gate('G2.2 tail-slash 301 WITH QUERY PRESERVED (B-5: the query rides into the redirect)',
        redir.status === 301 && (redir.headers.get('location') || '') === '/machine-a/?probe-keep=1',
        `status=${redir.status} location=${redir.headers.get('location')}`);

    const bundle = await fetch(`${ORIGIN}/machine-a/bundle.js`);
    const bundleLen = Number(bundle.headers.get('content-length') || 0);
    gate('G2.3 prefix-scoped static serving: /machine-a/bundle.js is the 30MB frontend bundle',
        bundle.status === 200 && (bundleLen > 1_000_000 || (await bundle.text()).length > 1_000_000),
        `status=${bundle.status}`);

    // assembly rejection (pre-listen, reason distinguishable)
    // G2.4a — the SLIM shell face (2026-12-16, §9 裁定 1: a shell never runs
    // a runtime, so its dist carries only its consumption face). The platform
    // and backend-tamper gates retired with the consumption they tested.
    {
        const allowed = new Set(['manifest.json', 'frontend.tgz']);
        const present = fs.readdirSync(DIST).filter(f => !f.startsWith('.'));
        const fat = present.filter(f => !allowed.has(f));
        gate("G2.4a gateway dist = the shell's consumption face only (manifest.json + frontend.tgz; backend/install tars live in the ARTIFACT SOURCE for the deployer)",
            fat.length === 0, fat.length === 0 ? `present=[${present.join(', ')}]` : `fat present: ${fat.join(', ')}`);
    }
    // R-5.2 (positive half): the manifest really carries the new names, and none
    // of the retired ones. The negative half is G2.4e/G2.4f below.
    {
        const p = readPair();
        const want = ['identity', 'server', 'servers'].every(k => k in p)
            && ['pair', 'launcher', 'backends'].every(k => !(k in p))
            && p.schemaVersion === 6 && p.identity && 'servercore' in p.identity && !('edgecore' in p.identity);
        gate('G2.4g the manifest carries the new names (identity/server/servers/servercore) and none of the retired ones',
            want, `keys=[${Object.keys(p).join(',')}] identity=[${Object.keys(p.identity || {}).join(',')}]`);
    }
    await rejectGate('G2.4b assembly rejection: frontend tar integrity (byte tampered) — pre-listen',
        () => appendByte(path.join(DIST, readPair().frontend.tar)), 'integrity');

    // R-5.1 / R-5.2 — the rename is a break, not a tolerance. Both refusals are
    // asserted against the host's own load path, not against the manifest text.
    await rejectGate('G2.4e the previous schema (5) is refused at assembly — the rename is a break',
        () => {
            const raw = fs.readFileSync(PAIR_JSON, 'utf8');
            const p = readPair(); p.schemaVersion = 5; writePair(p);
            return () => fs.writeFileSync(PAIR_JSON, raw);
        }, 'unsupported schemaVersion 5');
    await rejectGate('G2.4f a pre-rename manifest (pair/launcher/backends) is refused by its key names',
        () => {
            const raw = fs.readFileSync(PAIR_JSON, 'utf8');
            const p = readPair();
            p.pair = p.identity; delete p.identity;
            p.launcher = p.server; delete p.server;
            p.backends = p.servers; delete p.servers;
            writePair(p);
            return () => fs.writeFileSync(PAIR_JSON, raw);
        }, 'carries no deps/servercore/code');

    // G2.4d — the SPAWN-SIDE rejection (§1a step 5). Who refuses? The party that
    // spawns: under §9 裁定 1 that is the DEPLOYER (shells never spawn; their
    // upstream is a running server). Construction: the SAME install archive with one
    // byte appended to bin/theia-remote-server — the archive's own manifest.json is
    // untouched, so it no longer matches its payload. Observable: the operator
    // exits non-zero with a distinguishable reason, and NO server is ever spawned.
    {
        const tamperRoot = `/tmp/gw-tamper-${process.pid}`;
        const tamperDist = path.join(tamperRoot, 'dist');
        const tamperUnpack = path.join(tamperRoot, 'root');
        fs.rmSync(tamperRoot, { recursive: true, force: true });
        fs.mkdirSync(tamperDist, { recursive: true });
        fs.mkdirSync(tamperUnpack, { recursive: true });
        fs.copyFileSync(PAIR_JSON, path.join(tamperDist, 'manifest.json')); // the manifest says what the ORIGINAL bin/ was
        spawnSync('tar', ['-xzf', path.join(ARTIFACT_DIST, installTar), '-C', tamperUnpack], { stdio: 'ignore' });
        fs.appendFileSync(path.join(tamperUnpack, 'bin', 'theia-remote-server'), '\n');
        spawnSync('tar', ['-czf', path.join(tamperDist, installTar), '-C', tamperUnpack, '.'], { stdio: 'ignore' });
        const tamperManifest = path.join(tamperRoot, 'manifest.json');
        fs.writeFileSync(tamperManifest, JSON.stringify({
            machines: [{ prefix: 'tamper-x', host: '127.0.0.1', port: 3399, token: 'tamper-token' }],
        }));
        const { code, out } = await runDeployerOnce(tamperDist, tamperRoot, tamperManifest);
        const refused = code !== 0 && /LAUNCHER INTEGRITY FAILURE/.test(out);
        const spawnedNothing = !/starting →/.test(out);
        gate('G2.4d spawn-side rejection: launcher integrity (bin/ byte tampered) — the DEPLOYER refuses, zero edges spawned',
            refused && spawnedNothing,
            `exit=${code} reason=${refused ? 'launcher integrity' : 'NOT FOUND'} ${spawnedNothing ? 'no-spawn' : 'SPAWNED AN EDGE'}`);
        fs.rmSync(tamperRoot, { recursive: true, force: true });
    }

    // G9.6 — the runtime's OWN log file (server config `runtime.logFile` →
    // Theia `--log-file`). It asserts two things at once, and the second is the
    // point: the runtime's lines ARE on disk (the ILogger sink), and the EDGE's
    // own lines are NOT — stdio is inherited, so before this knob both landed in
    // one stream and the operator could not tell them apart.
    {
        const logDir = path.join(`/tmp/gw-edge-data-${process.pid}`, 'machine-a', 'logs');
        const read = (f) => {
            const p = path.join(logDir, f);
            return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
        };
        const structured = read('backend.log');           // Theia --log-file (ILogger sink)
        const raw = read('backend.console.log');          // child stdout/stderr
        const count = (t) => (t ? t.split('\n').filter(l => l.trim()).length : 0);
        const edgeLines = (structured + raw).match(/\[theia-remote-server\]/g) || [];
        gate('G9.6 backend log files (backend.log = Theia --log-file tee-off, backend.console.log = raw stdio): backend lines on disk, EDGE lines stay out of BOTH',
            count(structured) > 0 && /core:/.test(structured) && /entry point loaded/.test(raw) && edgeLines.length === 0,
            `${count(structured)} structured / ${count(raw)} raw line(s), ${edgeLines.length} edge line(s) in either`);
    }

    // --no-proxy-server: the webview vhost (*.webview.localhost) is a
    // multi-label localhost subdomain that dev-machine system proxies (e.g.
    // clash @127.0.0.1:7890) intercept — their bypass lists carry localhost
    // but NOT *.localhost — so a proxied headless Chrome 502s the vhost
    // iframe and G6 fails as an environment artifact, not a gateway
    // regression. Hermetic: the probe judges the gateway, not the machine's
    // proxy table.
    browser = await puppeteer.launch({ executablePath: resolveChrome(), headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'] });

    // --- G3: two prefixes, two sessions, two backends ---------------------------
    const pageA = await openSession(browser, PAGE_A);
    const pageB = await openSession(browser, PAGE_B);
    const pids = await backendPids();
    gate('G3.1 two prefixes -> TWO backend processes (one origin, prefix affinity)',
        pids.length === 2, `backends=${pids.length}`);

    const treeA = await treeShows(pageA, 'marker-a.ts');
    const treeB = await treeShows(pageB, 'marker-b.ts');
    if (!treeA) console.log('[probe] tree A dump:', await pageA.evaluate(() => (document.getElementById('files')?.textContent || 'NO FILES ELEMENT').slice(0, 200)));
    if (!treeB) console.log('[probe] tree B dump:', await pageB.evaluate(() => (document.getElementById('files')?.textContent || 'NO FILES ELEMENT').slice(0, 200)));
    await pageA.screenshot({ path: path.join(SHOTS_DIR, 'web-dual-a.png') });
    await pageB.screenshot({ path: path.join(SHOTS_DIR, 'web-dual-b.png') });
    gate('G3.2 session A tree shows ITS workspace (marker-a.ts — the backend\'s launch workspace)', treeA);
    gate('G3.3 session B tree shows ITS workspace (marker-b.ts — distinct backend, distinct dir)', treeB);

    // A edits; A's disk only (the two sessions are two processes on two dirs)
    const editNeedle = `GATEWAY-EDIT-${Date.now()}`;
    let gEdit = false, gSavedA = false, gNotInB = false;
    try {
        await openTreeRow(pageA, 'README.md');
        await until(() => pageA.evaluate(() => Boolean(document.querySelector('.monaco-editor'))), UI_TIMEOUT_MS);
        await pageA.click('.monaco-editor');
        await pageA.keyboard.press('End');
        await pageA.keyboard.type(`\n${editNeedle}\n`);
        await pageA.keyboard.down('Control'); await pageA.keyboard.press('s'); await pageA.keyboard.up('Control');
        await wait(2500);
        gEdit = true;
        gSavedA = fs.readFileSync(path.join(WS_A, 'README.md'), 'utf8').includes(editNeedle);
        gNotInB = !fs.readFileSync(path.join(WS_B, 'README.md'), 'utf8').includes(editNeedle);
    } catch (e) { console.log('[probe] edit error:', String(e.message).slice(0, 160)); }
    gate('G3.4 A\'s edit persists to A\'s disk ONLY (two workspaces, no leak)', gEdit && gSavedA && gNotInB,
        `edit=${gEdit} savedA=${gSavedA} notInB=${gNotInB}`);

    // --- G4: functional face over the gateway — no auth env set -------------------
    // (the WS gate is vacant since the origin-gate retirement; attach is unconditional)
    let gReread = false;
    try {
        await pageA.keyboard.down('Control'); await pageA.keyboard.press('w'); await pageA.keyboard.up('Control');
        await wait(800);
        await openTreeRow(pageA, 'README.md');
        await wait(2500);
        gReread = (await editorText(pageA)).includes(editNeedle);
    } catch (e) { console.log('[probe] reread error:', String(e.message).slice(0, 160)); }
    gate('G4.1 boot + shell attached + tree — over the VACANT gate (origin gate retired, no auth env)', treeA);
    gate('G4.2 edit + Ctrl+S persisted (asset/RPC planes over prefix affinity)', gEdit && gSavedA);
    gate('G4.3 reopen read-back: editor shows saved content', gReread);

    fs.rmSync(TERM_PROOF_FILE, { force: true });
    let gTerm = false;
    try {
        await pageA.keyboard.down('Control'); await pageA.keyboard.down('Shift'); await pageA.keyboard.press('`'); await pageA.keyboard.up('Shift'); await pageA.keyboard.up('Control');
        await until(() => pageA.evaluate(() => Boolean(document.querySelector('.xterm'))), UI_TIMEOUT_MS);
        await wait(4000);
        await pageA.click('.xterm');
        await pageA.keyboard.press('End');
        await pageA.keyboard.type(`echo gw-proof > ${TERM_PROOF_FILE}`);
        await wait(300);
        await pageA.keyboard.press('Enter');
        await until(() => {
            try { return fs.readFileSync(TERM_PROOF_FILE, 'utf8').includes('gw-proof'); } catch { return false; }
        }, UI_TIMEOUT_MS, 500);
        gTerm = true;
    } catch (e) { console.log('[probe] terminal error:', String(e.message).slice(0, 160)); }
    await pageA.screenshot({ path: path.join(SHOTS_DIR, 'web-terminal.png') });
    gate('G4.4 terminal: pty round-trip over the gateway', gTerm);

    let gSearch = false;
    try {
        await pageA.keyboard.down('Control'); await pageA.keyboard.down('Shift'); await pageA.keyboard.press('f'); await pageA.keyboard.up('Shift'); await pageA.keyboard.up('Control');
        await wait(800);
        await pageA.keyboard.press('End');
        await pageA.keyboard.type(NEEDLE);
        await until(() => pageA.evaluate(() => {
            const t = document.body.innerText || '';
            return t.includes('hello.ts') && t.includes('README.md');
        }), UI_TIMEOUT_MS);
        gSearch = true;
    } catch (e) { console.log('[probe] search error:', String(e.message).slice(0, 160)); }
    gate('G4.5 full-workspace search: needle hits in session A\'s own workspace', gSearch);

    // --- G5: prefix affinity across reload --------------------------------------
    // The affinity key is the PREFIX, not the connection: reload reopens the
    // SAME runtime (contrast: the per-connection web demo spawns a new one).
    let gReload = false, pidsSame = false, pidsMeasured = false, treeBack = false, sidebarBack = false;
    let before = '';
    try {
        before = (await backendPids()).sort().join(',');
        // location.reload() destroys the evaluate's own execution context —
        // the navigation error is EXPECTED, not a failure (electron-probe
        // lesson, same idiom here)
        await pageA.evaluate(() => { location.reload(); }).catch(() => { /* navigation destroyed the context — expected */ });
        await until(() => pageA.evaluate(() => Boolean(window.theia && window.theia.container)).catch(() => false), UI_TIMEOUT_MS);
        // the reloaded page re-runs the shell bootstrap: trust backstop +
        // sidebar reopen (same tail as openSession)
        await until(() => pageA.evaluate(() => {
            const t = document.body.innerText || '';
            if (t.includes('marker-a.ts')) return 'tree';
            const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('Yes, I trust'));
            if (btn) { btn.click(); return 'clicked'; }
            return false;
        }), UI_TIMEOUT_MS, 500).catch(() => false);
        const sidebarOpen = () => pageA.evaluate(() => {
            const lsp = document.getElementById('theia-left-side-panel');
            return Boolean(lsp && lsp.getBoundingClientRect().width > 100);
        });
        // WAIT for the shell instead of clicking a selector that may not be
        // mounted yet: a throw here used to skip the PID comparison entirely,
        // and the gate then reported "PIDS CHANGED" for a measurement that
        // never happened (measured 2026-12-18: a slow reload after three
        // probes in a row). The claim of this gate is the PID set, so the
        // measurement runs no matter how the UI step ends.
        sidebarBack = await until(() => pageA.evaluate(() => Boolean(document.getElementById('theia-left-side-panel'))), UI_TIMEOUT_MS, 500).then(() => true).catch(() => false);
        if (sidebarBack && !await sidebarOpen()) {
            await pageA.click('#shell-tab-explorer-view-container', { timeout: 10_000 }).catch(() => { /* reported by treeBack */ });
        }
        // structural tree assertion: the tree ROOT mounted (the expand state
        // does not survive a reload — layout restore collapses the root's
        // children; that is UI detail, not session state)
        treeBack = await until(() => pageA.evaluate(() => {
            const files = document.getElementById('files');
            return Boolean(files && files.childElementCount > 0);
        }), UI_TIMEOUT_MS, 600).then(() => true).catch(() => false);
        if (!treeBack) {
            console.log('[probe] post-reload state:', JSON.stringify(await pageA.evaluate(() => ({
                bodyLen: (document.body.innerText || '').length,
                bodyHead: (document.body.innerText || '').slice(0, 80),
                filesChildren: document.getElementById('files')?.childElementCount ?? -1,
                sidebarW: Math.round(document.getElementById('theia-left-side-panel')?.getBoundingClientRect().width ?? -1),
                widgets: document.querySelectorAll('.theia-main-content .theia-widget').length,
                iframes: document.querySelectorAll('iframe').length,
            })).catch(e => `EVAL FAIL ${e}`)));
        }
    } catch (e) { console.log('[probe] reload error:', String(e.message).slice(0, 160)); }
    // the gate's own claim, measured OUTSIDE the UI path (see above)
    const after = (await backendPids()).sort().join(',');
    pidsMeasured = Boolean(before) && Boolean(after);
    pidsSame = pidsMeasured && before === after;
    gReload = treeBack && pidsSame;
    await pageA.screenshot({ path: path.join(SHOTS_DIR, 'web-reload.png') });
    gate('G5 reload keeps the SAME backend PID (affinity key = path prefix, not the connection)', gReload,
        `pids ${pidsMeasured ? (pidsSame ? `unchanged (${before})` : `CHANGED (${before} → ${after})`) : 'NOT MEASURED'} · treeBack=${treeBack} sidebar=${sidebarBack}`);

    // --- G6: webview — markdown preview (the seventh functional face) ----------
    let gWebview = false, vhostForm = false;
    try {
        // Quick Open (Ctrl+P) — the tree's expand state does not survive the
        // reload (G5), so the file open goes through the palette instead
        await pageA.keyboard.down('Control'); await pageA.keyboard.press('p'); await pageA.keyboard.up('Control');
        await wait(600);
        await pageA.keyboard.type('README.md');
        await wait(600);
        await pageA.keyboard.press('Enter');
        await until(() => pageA.evaluate(() => Boolean(document.querySelector('.monaco-editor'))), UI_TIMEOUT_MS);
        await pageA.click('.monaco-editor');
        // markdown preview: keybinding first (the extension registers
        // Ctrl+Shift+V when a markdown editor is active), fallback = the
        // command palette with an explicit option scan. The chord is
        // PLATFORM-SCOPED in the plugin's keymap (win/linux: ctrl+shift+v,
        // darwin: cmd+shift+v — plugin package.json 'mac:' variant): sending
        // Control on darwin binds NOTHING and the trigger silently no-ops
        // (the 2026-12-12 local-baseline find; the Linux 20/20 record passed
        // via ctrl+shift+v and never exercised the palette fallback).
        const previewMod = process.platform === 'darwin' ? 'Meta' : 'Control';
        await pageA.keyboard.down(previewMod); await pageA.keyboard.down('Shift'); await pageA.keyboard.press('KeyV'); await pageA.keyboard.up('Shift'); await pageA.keyboard.up(previewMod);
        let sawPaletteEntry = false;
        try {
            const seen = await until(() => pageA.evaluate(() => {
                const f = Array.from(document.querySelectorAll('iframe'))
                    .find(el => (el.src || '').includes('webview/index.html?id='));
                return f ? { src: f.src } : null;
            }), 15_000, 600).catch(() => null);
            if (seen) console.log('[probe] webview iframe seen (may flash-then-die):', seen.src);
            if (!seen) {
                // fallback: command palette, scan for the preview entry
                await pageA.keyboard.press('F1');
                await wait(600);
                await pageA.keyboard.type('markdown');
                await wait(1000);
                const scan = await pageA.evaluate(() => {
                    const items = Array.from(document.querySelectorAll('.quick-input-container [role="menuitem"], .quick-input-container li, .quick-input-container .monaco-list-row'));
                    const labels = items.map(el => (el.textContent || '').trim()).filter(Boolean).slice(0, 10);
                    const target = items.find(el => /preview/i.test(el.textContent || ''));
                    if (target) { target.click(); return { clicked: true, labels }; }
                    return { clicked: false, labels };
                });
                sawPaletteEntry = scan.clicked;
                console.log('[probe] palette scan:', JSON.stringify(scan));
                if (!scan.clicked) { await pageA.keyboard.press('Escape'); }
            }
        } catch (e) { console.log('[probe] preview trigger error:', String(e.message).slice(0, 120)); }
        // the vhost iframe: <uuid>.webview.localhost:<port>/machine-a/webview/index.html?id=…
        const frameInfo = await until(() => pageA.evaluate(() => {
            const f = Array.from(document.querySelectorAll('iframe'))
                .find(el => (el.src || '').includes('webview/index.html?id='));
            return f ? { src: f.src } : null;
        }), UI_TIMEOUT_MS, 600);
        vhostForm = /\.webview\.localhost:\d+\/machine-a\/webview\/index\.html\?id=/.test(frameInfo.src);
        console.log('[probe] webview iframe src:', frameInfo.src);
        console.log('[probe] vhost form matches B-5:', vhostForm);
        // the preview renders the file content (cross-origin frame via CDP)
        await until(async () => {
            // the CONTENT renders in a second frame (fake.html — the webview's
            // content page; index.html is only the host shell and stays empty)
            for (const fr of pageA.frames()) {
                if (fr.url().includes('webview/')) {
                    const t = await fr.evaluate(() => document.body ? (document.body.innerText || '') : '').catch(() => '');
                    if (t.includes('gateway demo workspace')) return true;
                }
            }
            return false;
        }, UI_TIMEOUT_MS, 800).catch(async () => {
            // diagnostic: what does the frame actually hold?
            for (const fr of pageA.frames()) {
                if (fr.url().includes('webview')) {
                    const t = await fr.evaluate(() => document.body ? (document.body.innerText || '').slice(0, 150) : 'NO BODY').catch(e => `FRAME EVAL FAIL ${String(e).slice(0, 80)}`);
                    console.log('[probe] webview frame dump:', fr.url().slice(0, 100), '→', JSON.stringify(t));
                }
            }
            throw new Error('preview content never rendered');
        });
        gWebview = vhostForm;
    } catch (e) { console.log('[probe] webview error:', String(e.message).slice(0, 200)); }
    await pageA.screenshot({ path: path.join(SHOTS_DIR, 'web-webview.png') });
    gate('G6 webview: markdown preview via vhost iframe + asset-plane reverse proxy (seventh functional face)',
        gWebview, vhostForm ? 'vhost form ok' : 'vhost form NOT seen');

    // --- G7: __from__ carrying (P-014 route signal — the product prelude's
    // mechanism obligation): every WS upgrade the shell relays carries the
    // page URL verbatim. Observation point = the coordinator's existing
    // `ws open <url>` log line (the strip kept the query). ----------------------------------
    let carried = false, fromDetail = '';
    try {
        const openLines = hostLog.filter(l => l.includes('ws open') && l.includes('__from__='));
        const pageUrl = pageA.url();
        if (openLines.length === 0) {
            fromDetail = `no ws-open line with __from__ in hostLog (open lines: ${JSON.stringify(hostLog.filter(l => l.includes('ws open')).slice(0, 2))})`;
        } else {
            // the __from__ value arrives percent-encoded in the relayed URL
            const m = openLines[openLines.length - 1].match(/__from__=([^&\s]+)/); // the value ends at the next query param
            const decoded = m ? decodeURIComponent(m[1]) : null;
            carried = decoded === pageUrl;
            fromDetail = `decoded=${decoded} pageUrl=${pageUrl} lines=${openLines.length}`;
        }
    } catch (e) { fromDetail = String(e.message).slice(0, 160); }
    gate('G7 every WS carries __from__ VERBATIM = the page URL (P-014 mechanism obligation)', carried, fromDetail);

    // --- G8: refusal face — a WS with NO __from__ signal is a product-side
    // contract violation; this demo shell refuses with a fixed 400 (P-014:
    // the refusal handling itself is shell business; the violation is the
    // product's). -------------------------------------------------------------------
    let refused = false, refuseDetail = '';
    try {
        const status = await new Promise((resolve) => {
            const rq = http.request({
                host: '127.0.0.1', port: PORT, path: '/socket.io/?EIO=4&transport=websocket',
                headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13' },
            }, (rs) => resolve(rs.statusCode ?? 0));
            rq.on('upgrade', () => resolve(101)); // would mean the signal-less dial was relayed — wrong
            rq.on('error', () => resolve(0));
            rq.end();
        });
        refused = status === 400;
        refuseDetail = `signal-less upgrade → ${status} (expect fixed 400)`;
    } catch (e) { refuseDetail = String(e.message).slice(0, 160); }
    gate('G8 signal-less WS upgrade refused 400 (no __from__ = product-side contract violation)', refused, refuseDetail);

    // --- G9: launcher-edge consumer (B-route wiring — the installable form
    // as a runtime service; both consumer duties: token injection on BOTH
    // planes + the boot-time brand check). The server is AUTHED (token
    // stamped) and the probe sends NO credential on any request below — a
    // pass means the ROUTER injected it. --------------------------------------
    let brand9 = null, noCredStatus = 0;
    try {
        const brandRes = await fetch(`http://127.0.0.1:${LAUNCHER_PORT}/brand`); // bare — no Authorization
        brand9 = await brandRes.json();
        const noCred = await fetch(`http://127.0.0.1:${LAUNCHER_PORT}/files/?uri=file%3A%2F%2F%2Ftmp%2Fgw-l`);
        noCredStatus = noCred.status;
    } catch (e) { console.log('[probe] edge probe error:', String(e.message).slice(0, 120)); }
    gate('G9.1 launcher edge: /brand answers 200 PRE-AUTH carrying the pair code; auth is really ON (bare non-brand request → 401)',
        Boolean(brand9) && brand9.code === pairCode && noCredStatus === 401,
        `code=${brand9?.code} (pair ${pairCode}) bare-files=${noCredStatus}`);

    const brandOkLine = hostLog.find(l => l.includes('brand ok /machine-l/'));
    gate('G9.2 router BOOT brand check passes: edge code = the shell\'s own pair (consumer duty, pre-listen)',
        Boolean(brandOkLine) && brandOkLine.includes(`edge code ${pairCode} = pair`),
        brandOkLine || 'no "brand ok /machine-l/" line in host log');

    let restStatus = 0, restBody = '', restDetail = '';
    try {
        // leg 1: no cookie. The EDGE accepts (injected token — a 401 here
        // would mean the injection is broken); the BACKEND's /files face
        // then enforces the 1.76 cookie guard (theia-connection-token —
        // the version line's own §8-style browser credential) → 403 WITH
        // the bootstrap Set-Cookie. Leg 2 replays the cookie → the
        // runtime answers: 200 + the marker file's download record. This
        // also witnesses the gateway's B-5 cookie passthrough verbatim.
        const fileUri = encodeURIComponent('file:///tmp/gw-l/GW-L-MARKER.md');
        const bare = await fetch(`${ORIGIN}/machine-l/files/?uri=${fileUri}`);
        restDetail = `bare=${bare.status}`;
        if (bare.status === 403) {
            const setCookie = (bare.headers.getSetCookie?.() || []).join('; ');
            const m = /theia-connection-token=([^;]+)/.exec(setCookie);
            restDetail += ` cookie=${m ? 'harvested' : 'MISSING'}`;
            if (m) {
                const authed = await fetch(`${ORIGIN}/machine-l/files/?uri=${fileUri}`,
                    { headers: { cookie: `theia-connection-token=${m[1]}` } });
                restStatus = authed.status;
                restBody = (await authed.text()).slice(0, 300);
            }
        } else {
            restStatus = bare.status; // 401 = injection broken; anything else = unexpected
            restBody = (await bare.text()).slice(0, 120);
        }
    } catch (e) { restBody = String(e.message).slice(0, 120); }
    gate('G9.3 REST through router+edge: injected token passes the edge (bare leg 403, not 401); cookie-carrying leg 200s the marker file',
        restStatus === 200 && restBody.includes('GW-L-MARKER.md'),
        `${restDetail} status=${restStatus} body=${JSON.stringify(restBody.slice(0, 100))}`);

    let wsEdgeStatus = 0;
    try {
        wsEdgeStatus = await new Promise((resolve) => {
            const rq = http.request({
                host: '127.0.0.1', port: PORT,
                path: `/machine-l/socket.io/?EIO=4&transport=websocket&__from__=${encodeURIComponent(`${ORIGIN}/machine-l/`)}`,
                headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' },
            }, (rs) => resolve(rs.statusCode ?? 0));
            rq.on('upgrade', () => resolve(101));
            rq.on('error', () => resolve(0));
            rq.end();
        });
    } catch { wsEdgeStatus = 0; }
    gate('G9.4 WS through router+edge: __from__ dial upgrades 101 (head-replay injection on the authed edge)',
        wsEdgeStatus === 101, `upgrade → ${wsEdgeStatus} (401 = injection broken, 400 = signal lost)`);

    // G9.5 brand verdicts, four in one gate. A second router boot is pointed at
    // a FAKE server (a reachable /brand, no runtime behind it), once per verdict:
    //   ① a different `deps`       ⇒ the ui ↔ runtime box disagrees
    //   ② a different `servercore`   ⇒ different wire surface
    //   ③ no keys at all (an old server) ⇒ unjudgeable, which is a refusal
    //   ④ both keys equal, `code` different ⇒ ACCEPTED (wide pairing)
    // ④ is the one that makes the other three worth having: if a differing code
    // were refused too, "the keys decide" would be an empty claim.
    const bootAgainst = async (brand) => {
        const fakePort = await freePort();
        fakeEdge = http.createServer((req, res) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(brand) + '\n');
        });
        await new Promise(r => fakeEdge.listen(fakePort, '127.0.0.1', r));
        const PORT2 = await freePort();
        const MANIFEST_FILE2 = `/tmp/gw-backends-fake-${process.pid}.json`;
        writeManifest(MANIFEST_FILE2, [{ ...machines.find(m => m.prefix === 'machine-l'), port: fakePort }]);
        const log = [];
        const h = spawn(process.execPath, [HOST_JS, String(PORT2)], {
            env: { ...process.env, THEIA_REMOTE_BACKENDS_FILE: MANIFEST_FILE2 },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const collect = (stream) => {
            stream.setEncoding('utf8');
            stream.on('data', (d) => {
                for (const line of String(d).split('\n')) {
                    if (line.trim()) { log.push(line); console.log('[gwhost2]', line); }
                }
            });
        };
        collect(h.stdout); collect(h.stderr);
        await waitHttp(`http://127.0.0.1:${PORT2}/`, 30_000);
        await until(() => log.some(l => l.includes('/machine-l/')) || log.some(l => l.includes('brand')), 10_000, 200).catch(() => {});
        const rr = await fetch(`http://127.0.0.1:${PORT2}/machine-l/`);
        const status = rr.status;
        const body = (await rr.text()).slice(0, 100);
        try { h.kill('SIGKILL'); } catch { /* gone */ }
        try { fakeEdge.close(); } catch { /* gone */ }
        return { log, status, body, refused: log.some(l => l.includes('REFUSED /machine-l/')) };
    };
    const own = JSON.parse(fs.readFileSync(PAIR_JSON, 'utf8')).identity;
    const base = { product: 'theia-remote-server', platform: 'fake', identityVersion: own.identityVersion, deps: own.deps, servercore: own.servercore, code: own.code, ready: true };
    let v = {};
    try {
        v.deps = await bootAgainst({ ...base, deps: 'b2-deadbeefcafe' });
        v.servercore = await bootAgainst({ ...base, servercore: 'b2-deadbeefcafe' });
        v.v3 = await bootAgainst({ product: 'theia-remote-server', platform: 'fake', ready: true });
        v.wide = await bootAgainst({ ...base, code: 'b2-000000000000' });
    } catch (e) { console.log('[probe] brand-verdict boot error:', String(e.message).slice(0, 160)); }
    const refused3 = ['deps', 'servercore', 'v3'].every(k => v[k] && v[k].refused && v[k].status === 502);
    const wideOk = Boolean(v.wide) && !v.wide.refused && v.wide.log.some(l => l.includes('brand ok /machine-l/'));
    gate('G9.5 brand verdicts (§1a at runtime): wrong deps / wrong servercore / an edge with no keys each REFUSE the prefix (boot REFUSED + 502); a different code with equal keys is ACCEPTED (wide pairing)',
        refused3 && wideOk,
        `deps=${v.deps?.refused}/${v.deps?.status} servercore=${v.servercore?.refused}/${v.servercore?.status} v3=${v.v3?.refused}/${v.v3?.status} wide=${wideOk} (${JSON.stringify((v.wide?.log || []).filter(l => l.includes('brand ok') || l.includes('REFUSED')).slice(0, 2))})`);

    // --- G11: host appearance declaration (__theiaHostCapabilities) ----------------
    // The host owns the workbench's look: it declares color theme / font size /
    // font family at document start of every navigation and may re-run the SAME
    // snippet at any time. The artifact applies them in SESSION scope (in-memory,
    // narrowest scope, shadows settings.json, never written to disk) and installs
    // `__handleAppearance` only once its preference service is ready — so the
    // host snippet carries two branches (handler = post-ready, `appearance.prefs`
    // = pre-ready) and the handler's presence IS the artifact->host handshake.
    // Independence rule: the snippet below is the HOST's, reproduced as a literal.
    // No version field: the declaration is read by PRESENCE (protocol §10).
    const appearanceSnippet = (prefs) => `(function () {
        var caps = window.__theiaHostCapabilities = Object.assign(window.__theiaHostCapabilities || {}, {
            appearance: { prefs: ${JSON.stringify(prefs)} },
            updateAppearance: function (prefs) {
                var c = window.__theiaHostCapabilities;
                if (c.__handleAppearance) { c.__handleAppearance(prefs); return; }
                c.appearance = c.appearance || {};
                c.appearance.prefs = Object.assign(c.appearance.prefs || {}, prefs);
            }
        });
        caps.updateAppearance(caps.appearance.prefs);
    })();`;
    // Token-anchored on purpose: `hc-theia-light` is a Monaco/VS class that
    // CONTAINS "theia-light", so a loose /theia-(light)/ match would read the
    // hcLight theme as plain light. The workbench's own token is whitespace
    // delimited.
    const themeOf = cls => (String(cls).match(/(?:^|\s)theia-(hcLight|hc|dark|light)(?=\s|$)/) || [null, null])[1];
    const bodyClass = page => page.evaluate(() => document.body.className);
    const renderedFont = page => page.evaluate(() => {
        const el = document.querySelector('.monaco-editor .view-lines');
        if (!el) { return null; }
        const cs = getComputedStyle(el);
        return { fontSize: cs.fontSize, fontFamily: cs.fontFamily };
    });
    // "no reload" is judged by a per-document marker: a reload builds a new
    // document, so the marker is gone.
    const stampDocument = page => page.evaluate(() => { window.__probeDocMark = Math.random().toString(36).slice(2); return window.__probeDocMark; });
    const sameDocument = (page, mark) => page.evaluate(m => window.__probeDocMark === m, mark);

    const baselineTheme = themeOf(await bodyClass(pageA));
    const otherTheme = baselineTheme === 'light' ? 'dark' : 'light';
    const appearanceLog = [];
    let pageC;
    let gLoad = false, gLoadDetail = '';
    try {
        pageC = await openSession(browser, PAGE_A, page => {
            page.on('console', msg => {
                const text = msg.text();
                if (text.includes('[host-appearance]')) { appearanceLog.push(text); }
            });
            return page.evaluateOnNewDocument(appearanceSnippet({
                'workbench.colorTheme': 'hc-theia-light',
                'editor.fontSize': 20,
                'editor.fontFamily': 'Menlo, monospace',
                // two UI keys theia does not have — the artifact registers
                // their schema and consumes them as CSS (VS Code parity):
                // fontAliasing on the body's computed -webkit-font-smoothing
                // ('auto' = never applied), the UI font on the body's inline
                // override of theia's own --theia-ui-font-family variable
                'workbench.fontAliasing': 'antialiased',
                'workbench.fontFamily': 'Menlo, monospace',
            }));
        });
        await openTreeRow(pageC, 'README.md');
        await until(() => pageC.evaluate(() => Boolean(document.querySelector('.monaco-editor .view-lines'))), UI_TIMEOUT_MS);
        const mark = await stampDocument(pageC);
        // Wait for the EFFECT (the artifact applies once the preference service
        // is ready, which is after the shell attaches) — but judge "no reload"
        // by the document mark, so a page that re-rendered would fail.
        const seenClasses = new Set();
        try {
            await until(async () => {
                const cls = await bodyClass(pageC);
                seenClasses.add(String(cls));
                return themeOf(cls) === 'hcLight';
            }, 45_000, 400);
        } catch (e) {
            throw new Error(`${e.message} classes=${[...seenClasses].join(' | ')}`);
        }
        const theme = themeOf(await bodyClass(pageC));
        const font = await renderedFont(pageC);
        // until, not a one-shot read: the fourth key lands via the session write
        // -> onPreferenceChanged -> CSS, a few ticks after the theme write
        const smoothing = await until(async () => (await pageC.evaluate(() => getComputedStyle(document.body).webkitFontSmoothing)) === 'antialiased', 20_000, 400).then(() => 'antialiased').catch(() => 'not-applied');
        const uiFont = await until(async () => (await pageC.evaluate(() => getComputedStyle(document.body).getPropertyValue('--theia-ui-font-family').trim())) === 'Menlo, monospace', 20_000, 400).then(() => 'Menlo, monospace').catch(() => 'not-applied');
        const handshake = await pageC.evaluate(() => typeof window.__theiaHostCapabilities?.__handleAppearance === 'function');
        const alive = await sameDocument(pageC, mark);
        gLoad = theme === 'hcLight' && font?.fontSize === '20px' && /Menlo/i.test(font?.fontFamily || '') && smoothing === 'antialiased' && uiFont === 'Menlo, monospace' && handshake && alive;
        gLoadDetail = `theme=${theme} (baseline=${baselineTheme}) font=${JSON.stringify(font)} smoothing=${smoothing} uiFont=${uiFont} handshake=${handshake} sameDocument=${alive}`;
    } catch (e) { gLoadDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G11.1 appearance DECLARED at document start → theme + fonts really land (hcLight class, 20px, editor Menlo, antialiased, UI font Menlo) and __handleAppearance is installed',
        gLoad, gLoadDetail);

    let gRuntime = false, gRuntimeDetail = '';
    try {
        const mark = await stampDocument(pageC);
        await pageC.evaluate(t => window.__theiaHostCapabilities.updateAppearance({ 'workbench.colorTheme': t }), otherTheme);
        await until(async () => themeOf(await bodyClass(pageC)) === otherTheme, 20_000, 300);
        const alive = await sameDocument(pageC, mark);
        gRuntime = alive;
        gRuntimeDetail = `theme=${themeOf(await bodyClass(pageC))} sameDocument=${alive}`;
    } catch (e) { gRuntimeDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G11.2 runtime re-declaration (updateAppearance) switches the theme in place — same document, no reload',
        gRuntime, gRuntimeDetail);

    let gClear = false, gClearDetail = '';
    // G11.3, RE-AIMED by ruling B (2026-12-17): the null-clear's contract is
    // the STORE's — the session override comes off (the artifact's own write
    // trace witnesses the set(undefined)) — and the VISIBLE theme follows
    // Theia's stock setCurrentTheme for whatever the user value resolves to.
    // On this server the user settings.json carries the server's demo-look
    // seed ("Xcode Classic (Dark)"), an id registered only where that theme
    // plugin is deployed; the probe's server is selective, so the id is
    // unregistered and setCurrentTheme is a stock silent no-op (tryGetTheme
    // -> undefined -> nothing switches). Asserting "back to baseline" here
    // would assert a coincidence of the machine's OS appearance instead of
    // a contract. Deterministic form: override gone + theme unchanged.
    const gClearConsole = [];
    pageC.on('console', msg => { if (msg.type() === 'error') gClearConsole.push(msg.text().slice(0, 200)); });
    try {
        const themeBeforeClear = themeOf(await bodyClass(pageC));
        await pageC.evaluate(() => window.__theiaHostCapabilities.updateAppearance({ 'workbench.colorTheme': null }));
        const themeOverrideCleared = await until(() => appearanceLog.some(l => l.includes('workbench.colorTheme = undefined (session)')), 10_000, 300).then(() => true).catch(() => false);
        await wait(1000);  // let the debounced preference event chain settle
        const themeStays = themeOf(await bodyClass(pageC)) === themeBeforeClear;
        const font = await renderedFont(pageC);
        // incremental: clearing one key must not reset the others. The fourth
        // key clears the SAME way (CSS consumer: the property comes off the
        // body → computed back to 'auto'), still without touching the rest.
        await pageC.evaluate(() => window.__theiaHostCapabilities.updateAppearance({ 'workbench.fontAliasing': null, 'workbench.fontFamily': null }));
        const smoothingCleared = await until(async () => pageC.evaluate(() => getComputedStyle(document.body).webkitFontSmoothing), 10_000, 300).then(s => s === 'auto').catch(() => false);
        // the UI font's clear: the inline override comes off body → theia's own
        // platform stack resolves again (portable assert: no longer Menlo)
        const uiFontCleared = await until(async () => !(await pageC.evaluate(() => getComputedStyle(document.body).getPropertyValue('--theia-ui-font-family'))).includes('Menlo'), 10_000, 300).then(() => true).catch(() => false);
        const font2 = await renderedFont(pageC);
        gClear = themeOverrideCleared && themeStays && font?.fontSize === '20px' && smoothingCleared && uiFontCleared && font2?.fontSize === '20px';
        gClearDetail = `overrideCleared=${themeOverrideCleared} themeStays=${themeStays}(${themeBeforeClear}) font=${JSON.stringify(font)} smoothingCleared=${smoothingCleared} uiFontCleared=${uiFontCleared} font2=${font2?.fontSize}`;
    } catch (e) { gClearDetail = `error: ${String(e.message).slice(0, 160)} body=${JSON.stringify(await bodyClass(pageC).catch(() => 'n/a'))} consoleErr=${JSON.stringify(gClearConsole.slice(-4))} logTail=${JSON.stringify(appearanceLog.slice(-6))}`; }
    gate('G11.3 null clears keys one by one — theme: session override gone (write trace) with the visible theme unchanged (user value = the launcher demo-look seed, unregistered on this selective edge -> Theia stock no-op; ruling B 2026-12-17); fontAliasing -> auto; UI font -> theia platform stack; the other keys stay applied (incremental)',
        gClear, gClearDetail);

    let gReject = false, gRejectDetail = '';
    try {
        const before = themeOf(await bodyClass(pageC));
        appearanceLog.length = 0;
        // a theme LABEL, not an id — Theia's getTheme() would fall back to the
        // default theme silently, so the artifact must reject it loudly. Same
        // face for the fourth key: a non-VS-Code value must be refused (the
        // CSS consumer would otherwise hand an arbitrary string to CSS).
        const smoothingBefore = await pageC.evaluate(() => getComputedStyle(document.body).webkitFontSmoothing);
        await pageC.evaluate(() => window.__theiaHostCapabilities.updateAppearance({
            'workbench.colorTheme': 'Dark (Theia)',
            'workbench.fontAliasing': 'crisp',
            'workbench.fontFamily': 'Menlo,\nmonospace',
        }));
        await wait(1500);
        const after = themeOf(await bodyClass(pageC));
        const smoothingAfter = await pageC.evaluate(() => getComputedStyle(document.body).webkitFontSmoothing);
        const logged = appearanceLog.some(line => line.includes('unknown theme id'));
        const loggedAlias = appearanceLog.some(line => line.includes('workbench.fontAliasing must be one of'));
        const loggedUiFont = appearanceLog.some(line => line.includes('workbench.fontFamily must be a string'));
        gReject = before === after && logged && loggedAlias && loggedUiFont && smoothingAfter === smoothingBefore;
        gRejectDetail = `before=${before} after=${after} logged=${logged}/${loggedAlias}/${loggedUiFont} smoothing=${smoothingBefore}→${smoothingAfter} log=${JSON.stringify(appearanceLog.slice(0, 3))}`;
    } catch (e) { gRejectDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G11.4 a theme LABEL, a bad fontAliasing value and a control-character UI font are refused loudly and change nothing (silent fallback would look like a working write)',
        gReject, gRejectDetail);

    let gSession = false, gSessionDetail = '';
    try {
        // a SECOND client on the same prefix: session scope is per ui
        // instance, so the override must NOT be inherited (User scope would be).
        const pageD = await openSession(browser, PAGE_A);
        await wait(1500);
        const inherited = themeOf(await bodyClass(pageD));
        gSession = inherited === baselineTheme;
        gSessionDetail = `second client theme=${inherited} (baseline=${baselineTheme})`;
    } catch (e) { gSessionDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G11.5 the override does NOT leak to a second client on the same machine — session scope, nothing written to settings.json',
        gSession, gSessionDetail);

    let gForward = false, gForwardDetail = '';
    try {
        // PRESENCE, NOT VERSION (protocol §10): there is no version branch left
        // to ignore a payload wholesale. Forward compatibility is the artifact
        // ignoring keys it does not know — and it has to be KEY BY KEY: the
        // unknown key is named in a log line and skipped, while the known key in
        // the SAME payload still lands. A wholesale drop would show up here as
        // "no log line AND no theme".
        appearanceLog.length = 0;
        const pageE = await openSession(browser, PAGE_A, page => {
            page.on('console', msg => {
                const text = msg.text();
                if (text.includes('[host-appearance]')) { appearanceLog.push(text); }
            });
            return page.evaluateOnNewDocument(
                appearanceSnippet({ 'workbench.colorTheme': 'hc-theia-light', 'workbench.notARealKey': 1 }));
        });
        await wait(1500);
        const theme = themeOf(await bodyClass(pageE));
        const named = appearanceLog.some(l => l.includes('workbench.notARealKey'));
        gForward = theme === 'hcLight' && named;
        gForwardDetail = `theme=${theme} (want hcLight) unknownKeyNamed=${named} log=${JSON.stringify(appearanceLog.slice(0, 2))}`;
    } catch (e) { gForwardDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G11.6 the declaration is read by PRESENCE, not by version — an unknown key in `prefs` is named and skipped while the known key in the same payload still lands (key by key, never wholesale)',
        gForward, gForwardDetail);

    // G11.7 the windowDrag face is opt-in per host shape: the web gateway
    // form does NOT declare it, so the artifact applies nothing — the stock
    // page (the same artifact, declared-vs-stock discipline).
    let gNoDrag = false, gNoDragDetail = '';
    try {
        const pageDrag = await openSession(browser, PAGE_A);
        const stock = await pageDrag.evaluate(() => {
            const top = document.getElementById('theia-top-panel');
            return {
                declared: window.__theiaHostCapabilities?.windowDrag ?? null,
                style: document.getElementById('theia-host-window-drag') !== null,
                region: top ? getComputedStyle(top).getPropertyValue('-webkit-app-region') : '',
            };
        });
        gNoDrag = stock.declared === null && !stock.style && stock.region !== 'drag';
        gNoDragDetail = `declared=${stock.declared} style=${stock.style} region=${JSON.stringify(stock.region)}`;
    } catch (e) { gNoDragDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G11.7 windowDrag UNDECLARED by the web form → stock: no drag style element, the top panel is not a drag region (opt-in per host shape)',
        gNoDrag, gNoDragDetail);

    // --- summary ------------------------------------------------------------------
    const passed = results.filter(Boolean).length;
    console.log(`\nweb-demo gates: ${passed}/${results.length}`);
    await cleanup(); // close the browser BEFORE exit — a leaked Chrome's zombie tabs reconnect to the next :7779 (see cleanup comment)
    if (passed === results.length) {
        console.log('ALL GATES PASS');
        process.exit(0);
    }
    process.exit(1);
}

main().catch(async e => {
    console.error('[probe] fatal:', e);
    await cleanup();
    process.exit(1);
});
