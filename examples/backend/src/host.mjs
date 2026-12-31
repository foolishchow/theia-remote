#!/usr/bin/env node
/**
 * host.mjs — the CANONICAL server STARTER (the "separated runtime" half of the
 * polymorphism, made a first-class example).
 *
 * Read top to bottom it is:
 *   1. read the DEMO MANIFEST (examples/backends.json — the one file that
 *      explains the demo: which machines exist, on which address, with which
 *      token, seeded from which workspace)
 *   2. resolve the self-contained INSTALL set from dist/
 *   3. for each manifest entry: materialize its footprint .unpacked/<prefix>/
 *      (unpack the per-machine install archive, marker-refreshed on archive
 *      recast, then VERIFY `server.sha256` against the archive's own
 *      manifest.json — §1a step 5; the spawner is the verifier, because under §9
 *      the shells never spawn) + prepare its persistent home + write its server
 *      config — then spawn the machine's EDGE
 *   4. supervise: a server that dies is restarted with backoff (this process IS
 *      the demo's systemd — the server deliberately has no restart policy of
 *      its own), and SIGINT/SIGTERM stops everything
 *
 * P-018 §9 裁定 1 is the shape of step 3: **a machine IS a server server**
 * (packages/launcher). The starter never spawns a runtime — it spawns
 * `bin/theia-remote-server`, which binds the machine's TCP port and spawns the
 * runtime itself on an internal UDS (`--socket-path`). There is no bare-TCP
 * runtime in this topology, and the shell side (web/electron/gpui) therefore
 * has no second road to the runtime: upstream is always the server.
 *
 * §9 裁定 2 ("one server = one user session") shows up in the manifest: each
 * machine carries its OWN token, written into that machine's config/server.yaml
 * (the server's only token carrier by design — never argv, never env) and
 * injected by whichever shell drives it. Rotating a machine = edit its token
 * here and restart; the other machines are untouched.
 *
 * There is no artifact-side judgment anywhere in this topology (§9 余量 ③
 * retired it): every machine is authenticated by its OWN server, and the artifact
 * behind that server judges nothing — see packages/access/src/node/backend-module.ts.
 *
 * The demo's runtime footprint is VISIBLE under examples/backend/.unpacked/
 * (per machine: install/ + config/ + workspace/ + server.yaml — rm -rf
 * .unpacked = full reset; THEIA_REMOTE_UNPACKED_ROOT / THEIA_REMOTE_DATA_DIR
 * park it elsewhere, which is what the probes do).
 *
 * Edges are INDEPENDENT processes, started BEFORE any relay host (§6a-2 process
 * topology) — the hosts (web, electron, gpui-webview) NEVER spawn; they only
 * relay to what this script already started.
 *
 * Prereq: packages/theia dist/ built (`make build`, or at least `make pack`).
 * Run:  node examples/backend/src/host.mjs   (or `npm start`)
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { resolveInstallSet, unpackInstall, writeEdgeConfig, readManifest, seedDemoWorkspace, pipeChildLog, idOf } from './util.mjs';
import { unpackedRoot, dataRoot, manifestFile } from './config.mjs';

// 1. the demo's declaration (read-only — the manifest is the human's file).
const install = resolveInstallSet();
const { file: manifest, machines } = readManifest();

let stopping = false;

// 3. HOW ONE MACHINE STARTS (the core action): its install copy
//    (.unpacked/<prefix>/install/), its server config (server.yaml), its
//    persistent home (config/workspace) and its process (the server).
async function startEdge(m) {
    // The footprint key = the machine's ID (address-derived — renaming a
    // machine keeps its home; changing its address moves it). Logs and tags
    // keep the NAME (human-readable); directories and server.yaml use the id.
    const id = idOf(m);
    const machineDir = join(unpackedRoot(), id);
    const installRoot = await unpackInstall(install, machineDir);
    const workspace = seedDemoWorkspace(id, m.workspace);
    const configPath = writeEdgeConfig(installRoot, machineDir, { prefix: id, token: m.token });
    const child = spawn(process.execPath, [
        join(installRoot, 'bin', 'theia-remote-server'),
        // The server's config face. Token rides the FILE (never argv — ps leaks);
        // the server reads <data-dir>/<prefix>/{config,workspace} for its home,
        // and spawns the runtime with --socket-path on our behalf.
        '--config', configPath,
        '--port', String(m.port),
        '--hostname', m.host,
        '--data-dir', dataRoot(),
        '--workspace', workspace,
    ], {
        cwd: installRoot,
        env: {
            ...process.env,
            // The server copies its own env into the runtime child (cli.ts), so
            // backend-side knobs ride here. Same-origin webview mode (Theia's
            // serveSameOrigin): the iframe resolves to the PAGE origin (plain
            // localhost — inside every proxy's default bypass list) instead of a
            // *.webview.localhost vhost that dev-machine proxies 502, and the
            // runtime vhost regexp becomes match-any-Host, so relays that reset
            // Host on the asset plane (gpui's reqwest — documented known
            // simplification) still hit. An explicit env from the operator wins.
            THEIA_WEBVIEW_EXTERNAL_ENDPOINT: process.env.THEIA_WEBVIEW_EXTERNAL_ENDPOINT ?? '{{hostname}}',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    pipeChildLog(child, m.name);
    console.log(`[edge:${m.name}] starting → ${m.host}:${m.port} (install ${installRoot}, workspace ${workspace})`);
    return child;
}

// 4. SUPERVISION — this process is the demo's systemd. The server states it
//    plainly: "NO restart policy here — runtime death propagates 1:1; liveness
//    and restart are systemd/launchd's". The operator is that supervisor, so an
//    server that dies (or whose runtime dies) comes back on the SAME address and
//    the SAME data dir: the session's disk state survives, and a shell that
//    reconnects lands in a fresh session (C-3: refused RECONNECT → brand-new
//    INITIAL_CONNECT with the same page frontendId).
const MAX_BACKOFF_MS = 10_000;
const states = machines.map(m => ({ machine: m, child: null, restarts: 0, timer: null }));

function scheduleRestart(state, why) {
    const delay = Math.min(1000 * 2 ** state.restarts, MAX_BACKOFF_MS);
    state.restarts += 1;
    console.log(`[edge:${state.machine.name}] ${why} — restarting in ${delay}ms (attempt ${state.restarts})`);
    state.timer = setTimeout(() => {
        state.timer = null;
        if (stopping) return;
        void startEdge(state.machine).then(child => {
            state.child = child;
            child.on('exit', (code, signal) => {
                state.child = null;
                if (stopping) return;
                scheduleRestart(state, `exited (${signal ?? code})`);
            });
        });
    }, delay);
}

for (const state of states) {
    state.child = await startEdge(state.machine);
    state.child.on('exit', (code, signal) => {
        state.child = null;
        if (stopping) return;
        scheduleRestart(state, `exited (${signal ?? code})`);
    });
}

const stop = () => {
    stopping = true;
    for (const s of states) {
        if (s.timer) clearTimeout(s.timer);
        s.child?.kill('SIGTERM');
    }
    process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

console.log(`edges: ${states.length} machine(s) from ${manifest} (install ${install.tarName}; one edge per machine, footprint ${unpackedRoot()}).`);
console.log(`manifest: ${manifestFile()} — the shells read it (web mapping / electron session menu / gpui sidebar). Ctrl+C stops every edge.`);
