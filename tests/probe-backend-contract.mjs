/**
 * theia-remote backend-contract probe — WS-gate vacancy witnesses + webview
 * vhost + REST face.
 *
 * ⚠ AS-RUN IS NOT A DEPLOYABLE TOPOLOGY . This probe holds
 *   the runtime BARE on a TCP port and dials it directly. Under protocol §9
 *   裁定 1 no such form exists: a runtime is spawned by a server and listens
 *   only on an internal socket (`--socket-path`) — it binds no TCP port, and
 *   the server is the sole road to it. The bare form is kept ON PURPOSE: it is
 *   the only way to measure the ARTIFACT's own properties with no shell in the
 *   way (webview vhost, REST face, delivery-tar layout). Consequences, both
 *   binding:
 *     - every gate here is ARTIFACT-LEVEL evidence, NEVER §9
 *       topology-compliance evidence (that lives in probe-web-demo /
 *       probe-electron-demo, which drive real shells and real edges);
 *     - a passing run does NOT certify a deployment. It certifies that the
 *       thing the server forwards to still behaves.
 *
 * The A-route origin-gate family (allowlist env THEIA_REMOTE_IDE_HOSTS +
 * same-origin default + no-Origin rule) was RETIRED , and
 * so was the artifact-side judgment slot itself (此前, §9 余量 ③):
 * `packages/access` is a transport-mechanism package, and judgment belongs to
 * the server. What remains of the slot is the VACANCY: the access runtime module
 * unbinds ALL WsRequestValidatorContribution bindings and re-binds NOTHING.
 * Zero contributions = the manager's allowWsUpgrade resolves true for every
 * upgrade (@theia/core ws-request-validators.js: empty Promise.all → allow).
 * Cells A/B/C witness exactly that — they are regression alarms for the day a
 * stock validator comes back (load-order slip, a stray re-add, an upstream
 * bump that re-binds the symbol after us).
 *
 *   V1 Origin :7777 (cross-origin form)  → expect 101 — the vacancy WITNESS:
 *      if a stock validator ever comes back (load-order regression, a stray
 *      re-add), this flips to 400 and fails here.
 *   V2 no Origin header                  → expect 101 — the vacancy witness
 *      for the non-browser form (was §3-C2's no-Origin-allow rule).
 *   M6 runtime REST /files with Origin header → no ACAO
 *      (REST family grading evidence: fetch cross-origin needs runtime cors)
 *   W1/W2/W3 webview vhost — the webview-face grading probes:
 *       W1 pattern WITH runtime port ({{uuid}}.webview.localhost:3000)
 *         → 404 (express vhost strips the port before matching,
 *           vhost/index.js:75-86 → a port-bearing pattern can NEVER hit —
 *           single-env "point the preference at the runtime" is structurally
 *           impossible)
 *       W3 pattern WITHOUT port ({{uuid}}.webview.localhost)
 *         → 200 on the same vhost Host (vhost match works; but then the
 *           BROWSER side dials port 80 — Endpoint uses options.host
 *           verbatim, endpoint.js:51-58 — so the other half dies; graded
 *           rebind, not preference)
 *   W4 delivery-tar layout — the runtime booted FROM THE UNPACKED delivery
 *      tar (dist/manifest.json → tar → unpack root → spawn). /webview/index.html
 *      (vhost Host) must serve. The delivery tar is the install tarball
 *      (`theia-remote-server-<ver>-<platform>-<arch>.tar.gz`) — the same file
 *      an operator unpacks, and the one the manifest fingerprints; there is no
 *      separate runtime tarball (it was the install tar minus bin/config, so
 *      shipping both shipped the same bytes twice). TWO layout contracts meet
 *      here: the generated main hardcodes
 *      `THEIA_APP_PROJECT_PATH = resolve(__dirname,'..','..')`
 *      (UNCONDITIONALLY — overrides env; src-gen/backend/server.js), so the
 *      entry must sit at <unpackRoot>/lib/backend/main.js for projectPath =
 *      the unpack root; and plugin-service.js hardcodes the webview static
 *      root projectPath/lib/webview/pre. A flat <root>/runtime/ entry derives
 *      the PARENT of the root — every projectPath-relative path breaks
 *      (first hit: webview → /webview/* 404s, gpui demo 2026-12-11; cells A/B
 *      run from the source tree where lib/{runtime,webview} sits in the right
 *      relative spot, so they MASK this drift — only the tar cell witnesses
 *      it). The mount is a vhost ALWAYS (BackendRemoteService.isRemoteServer()
 *      is hardcoded false in @theia/core), hence the pattern Host.
 *
 * Apparatus: the probe spawns the runtime itself (packages/theia
 * lib/backend/main.js, webview-endpoint env only; cell C from the unpacked
 * delivery tar) — ZERO shell dependency; this is the runtime access module's
 * contract face (plus its delivery-set layout), not any host's.
 *
 *     node tests/probe-backend-contract.mjs
 * Exit 0 = all gates pass.
 */
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import http from 'node:http';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// artifact root (lib/backend, plugins) lives in theia/ — probes are repo-level
// implementation files (tests/), not part of the app package.
const APP_DIR = path.resolve(__dirname, '..', 'packages', 'theia');
const WORKSPACE = process.env.THEIA_REMOTE_WORKSPACE || '/tmp/separate-ws';

const BACKEND_PORT = 3000;
const ORIGIN_PORT = 7777; // the foreign "shell origin" port (a stand-in — no host listens here)
const WS_PATH = '/socket.io/?EIO=4&transport=websocket';
const BOOT_TIMEOUT_MS = 120_000;

const results = [];
function gate(name, pass, detail) {
    results.push({ name, pass });
    console.log(`${pass ? 'PASS' : 'FAIL'} [${name}]${detail === undefined ? '' : ` — ${detail}`}`);
}

let backend = null;
const backendLog = [];
function cleanup() {
    if (backend) { try { backend.kill('SIGTERM'); } catch { /* gone */ } }
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

function relayBackendLog(child) {
    for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding('utf8');
        let buf = '';
        stream.on('data', (chunk) => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                backendLog.push(line);
                if (!process.env.THEIA_REMOTE_QUIET) console.log('[backend]', line);
            }
        });
    }
}

async function startBackend(envExtra) {
    const child = spawn('node', ['lib/backend/main.js', WORKSPACE, '--port', String(BACKEND_PORT), '--hostname', '127.0.0.1'], {
        cwd: APP_DIR, stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
            THEIA_CONFIG_DIR: path.join(__dirname, 'probe-shots', 'theia-config'),
            THEIA_APP_PROJECT_PATH: APP_DIR,
            THEIA_DEFAULT_PLUGINS: `local-dir:${path.join(APP_DIR, 'plugins')}`,
            ...envExtra, // webview endpoint — the cell decides
        },
    });
    relayBackendLog(child);
    await waitHttp(`http://127.0.0.1:${BACKEND_PORT}/`, BOOT_TIMEOUT_MS);
    return child;
}
async function stopBackend(child, sig = 'SIGTERM') {
    if (!child) return;
    await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, 8000);
        child.on('exit', () => { clearTimeout(t); resolve(); });
        try { child.kill(sig); } catch { clearTimeout(t); resolve(); }
    });
    await wait(600); // let :3000 release before the next cell binds it
}

// Cell C apparatus: boot the runtime FROM THE DELIVERY TAR — dist/manifest.json
// → the local platform's delivery tar (the install tarball) → sha256-keyed
// unpack root → spawn. cwd = the unpack root (the plugins are addressed
// relatively, `./plugins/…`). No env shimming needed for the layout: the entry
// sits at lib/backend/main.js, so the generated main's hardcode
// `THEIA_APP_PROJECT_PATH = resolve(__dirname,'..','..')` derives the unpack
// root itself — package.json/product.json ship in the tar at the root and are
// read in place. The install tar additionally carries bin/ + config/ +
// manifest.json, which this bare-runtime spawner simply does not touch (§9: this
// as-run is the artifact-level form, not a legal deployment). Unpack is
// sha-keyed into the OS tmpdir, reused across runs — probe apparatus only
// (the shipped starter materializes a per-machine install copy under
// examples/backend/.unpacked/<id>/install/ instead).
async function startBackendFromTar() {
    const pair = JSON.parse(readFileSync(path.join(APP_DIR, 'dist', 'manifest.json'), 'utf8'));
    const half = pair.servers.find((b) => b.platform === process.platform && b.arch === process.arch)
        ?? pair.servers[0];
    const root = path.join(tmpdir(), `probe-backend-dist-${half.sha256.slice(7, 19)}`);
    if (!existsSync(path.join(root, half.entry))) {
        mkdirSync(root, { recursive: true });
        execFileSync('tar', ['-xzf', path.join(APP_DIR, 'dist', half.tar), '-C', root]);
        console.log(`[probe] ${half.tar} → ${root} (unpacked once, sha-keyed)`);
    }
    const child = spawn(process.execPath, [
        path.join(root, half.entry), WORKSPACE, '--port', String(BACKEND_PORT), '--hostname', '127.0.0.1',
    ], {
        cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
            THEIA_CONFIG_DIR: path.join(__dirname, 'probe-shots', 'theia-config-tar'),
            // `backends[].launch` is retired from manifest.json (§1a) — the runtime's
            // argv face is a launcher-internal concern. This probe is the NON-COMPLIANT legacy
            // bare-runtime spawner (§9), so it derives the two runtime env values itself,
            // with the same arithmetic pack-dist writes into the install form's config/server.yaml.
            // THEIA_APP_PROJECT_PATH → the unpack root = Theia's projectPath = the webview
            // static-root base.
            THEIA_APP_PROJECT_PATH: root,
            THEIA_DEFAULT_PLUGINS: readdirSync(path.join(root, 'plugins')).sort()
                .map(n => `local-dir:./plugins/${n}`).join(','),
        },
    });
    relayBackendLog(child);
    await waitHttp(`http://127.0.0.1:${BACKEND_PORT}/`, BOOT_TIMEOUT_MS);
    return child;
}

async function waitHttp(url, deadlineMs) {
    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline) {
        try { const r = await fetch(url); if (r.status < 600) return true; } catch { /* not up */ }
        await wait(400);
    }
    throw new Error(`no HTTP service at ${url}`);
}

// --- raw HTTP probes (curl-equivalent, no external tool) ----------------------
/** Send a WS upgrade request to the runtime and resolve the handshake status
 *  code: 101 = allowed, 400 = refused (a refused upgrade means SOMETHING is
 *  validating again — engine.io's abortUpgrade writes a FIXED 400 for every
 *  rejected WS upgrade, engine.io/build/server.js:744-759). */
function wsProbe(origin, host = `localhost:${BACKEND_PORT}`, extraQuery = '') {
    return new Promise((resolve) => {
        const headers = {
            Host: host,
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        };
        if (origin !== null) headers.Origin = origin;
        const req = http.request({ host: '127.0.0.1', port: BACKEND_PORT, path: WS_PATH + extraQuery, headers }, (res) => {
            resolve(res.statusCode); res.destroy();
        });
        req.on('upgrade', (res) => { resolve(res.statusCode); req.destroy(); });
        req.on('error', (e) => resolve(`ERR:${e.code}`));
        req.setTimeout(6000, () => { resolve('TIMEOUT'); req.destroy(); });
        req.end();
    });
}
/** Plain GET with a Host override (webview vhost cells) — resolve {status, acao}. */
function httpProbe(reqPath, { host, origin } = {}) {
    return new Promise((resolve) => {
        const headers = {};
        if (host) headers.Host = host;
        if (origin) headers.Origin = origin;
        const req = http.request({ host: '127.0.0.1', port: BACKEND_PORT, path: reqPath, headers }, (res) => {
            let n = 0; res.on('data', () => { if (++n > 4) res.destroy(); });
            res.on('end', () => resolve(null));
            resolve({ status: res.statusCode, acao: res.headers['access-control-allow-origin'] ?? null });
        });
        req.on('error', (e) => resolve({ status: `ERR:${e.code}` }));
        req.setTimeout(6000, () => { resolve({ status: 'TIMEOUT' }); req.destroy(); });
        req.end();
    });
}

async function main() {
    // The honest banner (one of the three mandated labels — header, this line,
    // AGENTS.md green-line entry). Never let a passing run be quoted as a
    // deployment certificate.
    console.log('');
    console.log('='.repeat(78));
    console.log('ARTIFACT-LEVEL AS-RUN — NOT A DEPLOYABLE TOPOLOGY (protocol §9 裁定 1)');
    console.log('the backend below runs BARE on a TCP port; no legal deployment has that');
    console.log('shape (an edge spawns it, it listens on --socket-path only). Every gate');
    console.log('here is PRODUCT-level evidence, never §9 topology-compliance evidence');
    console.log('(that is probe-web-demo / probe-electron-demo, which drive real shells).');
    console.log('='.repeat(78));
    console.log('');

    // Cell A: no auth env exists (the gate is vacant — no origin/allowlist setup
    // AT ALL now) + the port-bearing webview pattern.
    console.log('--- cell A: gate vacant × port-bearing webview pattern --------------');
    backend = await startBackend({ THEIA_WEBVIEW_EXTERNAL_ENDPOINT: '{{uuid}}.webview.localhost:3000' });
    const v1 = await wsProbe(`http://localhost:${ORIGIN_PORT}`); // the old M1 cross-origin form
    const v2 = await wsProbe(null);                              // the old M3 no-Origin form
    console.log(`[matrix] V1 Origin :${ORIGIN_PORT} (cross-origin) → ${v1}`);
    console.log(`[matrix] V2 no-Origin                     → ${v2}`);
    gate('V1 vacant gate allows the cross-origin upgrade (101; a 400 means a validator came back)', v1 === 101, `got ${v1}`);
    gate('V2 vacant gate allows the no-Origin upgrade (101; non-browser form)', v2 === 101, `got ${v2}`);

    const m6 = await httpProbe(`/files/?uri=file%3A%2F%2F%2Ftmp%2Fx`, { origin: `http://localhost:${ORIGIN_PORT}` });
    console.log(`[matrix] M6 REST /files with Origin header → ${JSON.stringify(m6)}`);
    gate('M6 backend REST sends no ACAO (fetch-REST cross-origin needs backend cors)', m6 && m6.acao === null, JSON.stringify(m6));
    const w1 = await httpProbe('/webview/index.html', { host: 'abc.webview.localhost:3000' });
    const w2 = await httpProbe('/webview/index.html', { host: `localhost:${BACKEND_PORT}` });
    console.log(`[matrix] W1 vhost(abc.webview.localhost:3000) → ${JSON.stringify(w1)}`);
    console.log(`[matrix] W2 non-vhost(localhost:${BACKEND_PORT})        → ${JSON.stringify(w2)}`);
    gate('W1 port-bearing webview pattern CANNOT hit the vhost (port stripped before match → 404)',
        w1 && w1.status === 404, JSON.stringify(w1));
    gate('W2 plain-host request is not served by the webview app', w2 && w2.status >= 400, JSON.stringify(w2));

    // W3: the OTHER half of the webview grading — a PORT-LESS pattern DOES hit
    // the vhost (host stripped by vhost/index.js:75-86, pattern without port
    // matches). This is what makes the single-env fix impossible: the two
    // consumers need mutually exclusive pattern shapes (browser: port-bearing
    // Endpoint host; runtime vhost: port-less).
    console.log('\n--- cell B: webview pattern WITHOUT port ({{uuid}}.webview.localhost) --------');
    await stopBackend(backend); backend = null;
    backend = await startBackend({ THEIA_WEBVIEW_EXTERNAL_ENDPOINT: '{{uuid}}.webview.localhost' });
    const w3 = await httpProbe('/webview/index.html', { host: 'abc.webview.localhost:3000' });
    console.log(`[matrix] W3 vhost(abc.webview.localhost:3000) under port-less pattern → ${JSON.stringify(w3)}`);
    gate('W3 port-less webview pattern DOES hit the vhost (200)', w3 && w3.status === 200, JSON.stringify(w3));

    // Cell C: the DELIVERY form — same runtime code, tar layout. Theia's webview
    // face needs BOTH the app-root derivation (projectPath = resolve(entry,'..','..')
    // — the generated main hardcodes it, so the entry must sit at lib/backend/ for
    // projectPath = the unpack root) AND the webview assets (projectPath/lib/webview/
    // pre, also hardcoded in plugin-service.js). The mount is a vhost ALWAYS
    // (BackendRemoteService.isRemoteServer() is hardcoded false in @theia/core), so
    // the curl must carry a pattern-matching Host. Cells A/B run from the source
    // tree, where lib/{runtime,webview} happens to sit in the right relative spot —
    // they MASK layout drift; this cell is the only witness on the tar the
    // demos/launcher actually ship.
    console.log('\n--- cell C: backend booted FROM the delivery tar (layout contract) -----');
    await stopBackend(backend); backend = null;
    backend = await startBackendFromTar();
    const w4 = await httpProbe('/webview/index.html', { host: 'abc.webview.localhost' });
    console.log(`[matrix] W4 tar-form /webview/index.html (vhost Host) → ${JSON.stringify(w4)}`);
    gate('W4 delivery-tar backend serves /webview/index.html (entry at lib/backend/main.js, webview at lib/webview)',
        w4 && w4.status === 200, JSON.stringify(w4));

    console.log('\n===== PROBE RESULT =====');
    const ok = results.every(r => r.pass);
    console.log(`${results.filter(r => r.pass).length}/${results.length} gates pass`);
    console.log('========================\n');
    process.exitCode = ok ? 0 : 1;
    cleanup(); // kill the last cell's runtime explicitly (a live child keeps the event loop alive — exit hooks never fire)
}

main().catch((err) => { console.error('[probe] fatal:', err); process.exit(1); });
