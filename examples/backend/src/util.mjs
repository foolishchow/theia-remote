// util.mjs — the runtime starter's REUSABLE LOWER-LEVEL ACTIONS.
//
// Each export here is one self-contained step the launch orchestration
// (host.mjs) calls. Keeping them here leaves host.mjs a flat, readable
// "how a runtime starts" main line. Nothing in util.mjs spawns a process or
// owns the child lifecycle — it only resolves paths, unpacks the delivery set,
// prepares the persistent home, and substitutes env placeholders.

import { mkdirSync, writeFileSync, cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';
import { spawnSync } from 'node:child_process';
import { FALLBACK_WORKSPACE, dataRoot, distRoot, manifestFile } from './config.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Monorepo root. NOTE: this file lives at <root>/examples/backend/src/, so it
// takes THREE levels of '..' to reach the root (src → runtime → examples →
// root). The delivery set (manifest.json + the install archive) lives under
// <root>/packages/theia/dist — the v3 self-contained pair this script runs.
// config.distRoot() is the override point (THEIA_REMOTE_DIST).
const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const DIST = join(REPO_ROOT, 'packages', 'theia', 'dist');

// Read a file as UTF-8, or return null if it doesn't exist (used for manifest.json).
function readFileSyncSafe(p) {
    try {
        return readFileSync(p, 'utf8');
    } catch {
        return null;
    }
}

// —— the machine's IDENTITY KEY = the ADDRESS, never the label ————————
// The operator's home-directory key is rule-generated from the address
// (Action electron-config-line Part A §1.2; the 3-line rule is reproduced
// as a literal in every consumer, never imported):
//     slug(s) = s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')
//     id      = slug(host) + '-' + port + (pathname ? '-' + slug(pathname) : '')
// WHY from the address: renaming a machine (a user action) must NOT move its
// home, while changing the address (an ops action) MUST (a new address is a
// different machine — the old home stays behind as an orphan, deliberately
// not deleted). slug is lossy, so the shells CHECK id collisions (they must
// not route two addresses into one home); this operator only ever sees
// direct edges (proxy-fronted entries are skipped below), so the pathname
// arm exists for rule-identity only.
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const idOf = (m) => slug(m.host) + '-' + m.port + (m.pathname ? '-' + slug(m.pathname) : '');

// —— the INSTALL set: what one machine is made of (P-018 §9 裁定 1) ——
// The unpack unit is the INSTALL archive (theia-remote-server-<ver>-<platform>.tar.gz):
// it carries bin/theia-remote-server (the EDGE) + the runtime
// bundle it spawns privately + config/server.yaml (brand stamp + P-013 env) +
// plugins/ + its own manifest.json copy. The starter therefore starts EDGES; the
// runtime behind each one is a child of that server on an internal UDS and never
// binds TCP (§9 裁定 1 — no legal bare-TCP-runtime form exists).
const sha256File = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// —— the SPAWN-SIDE integrity check (§1a step 5) ——
// WHO verifies `server.sha256`? The party that SPAWNS the server. Under §9 裁定 1
// the shells never spawn (their upstream is an already-running server), so the
// spawner is the DEPLOYER — this starter. That is what makes `bin/` tampering
// audible: the archive carries its OWN manifest.json (entry + expected digest), so a
// repacked archive with a swapped server is caught here, before any process
// exists. A mismatch is a REFUSAL (exit != 0, no server spawned), never a warning:
// a warning would let a replaced server run while the operator believes it is the
// audited build.
function verifyLauncherIntegrity(installRoot) {
    const pairPath = join(installRoot, 'manifest.json');
    const raw = readFileSyncSafe(pairPath);
    let pair = null;
    try { pair = raw ? JSON.parse(raw) : null; } catch { pair = null; }
    const entry = pair?.server?.entry;
    const expected = pair?.server?.sha256;
    if (!entry || !expected) {
        console.error(`[backend] ${pairPath} carries no server.entry / server.sha256 — cannot verify the edge binary (§1a); refusing to spawn.`);
        process.exit(1);
    }
    const target = join(installRoot, entry);
    let actual;
    try {
        actual = `sha256:${sha256File(target)}`;
    } catch {
        console.error(`[backend] launcher entry ${entry} is missing under ${installRoot} — refusing to spawn.`);
        process.exit(1);
    }
    if (actual !== expected) {
        console.error(`[backend] LAUNCHER INTEGRITY FAILURE — ${entry}: on disk ${actual}, manifest.json says ${expected} (replaced binary or repacked archive) — refusing to spawn.`);
        process.exit(1);
    }
    return actual;
}

function resolveInstallSet() {
    const dist = distRoot();
    const raw = readFileSyncSafe(join(dist, 'manifest.json'));
    const pair = raw ? JSON.parse(raw) : null;
    if (!pair) {
        console.error('[backend] dist/manifest.json missing — run `npm --prefix packages/theia run build` first.');
        process.exit(1);
    }
    if (!pair.server) {
        console.error('[backend] manifest.json carries no launcher block (§1a schemaVersion 3) — the edge form needs an install tar; run `make pack`.');
        process.exit(1);
    }
    // The install tar is the archive that CARRIES the manifest (its own manifest.json
    // copy), so dist/manifest.json does not name it — resolve it by the pack-dist
    // naming convention (same rule the probes use).
    const tarName = readdirSync(dist).find((f) => /^theia-remote-server-.*\.tar\.gz$/.test(f));
    if (!tarName) {
        console.error('[backend] no install tar in packages/theia/dist — run `make pack`.');
        process.exit(1);
    }
    const tarPath = join(dist, tarName);
    // sha over the WHOLE archive = the per-machine unpack marker (a repacked
    // archive re-unpacks every machine; an unchanged one is reused).
    return { tarPath, tarName, tarSha: `sha256:${sha256File(tarPath)}`, code: pair.identity.code };
}

// Unpack the install archive into the machine's install/ dir — ONE COPY PER
// MACHINE (two "machines" hold two full install roots, mirroring what two real
// remote hosts would each hold). Refresh is MARKER-based (the archive's sha256),
// so the same archive is reused across restarts while a recast re-unpacks. The
// marker sits OUTSIDE install/ so install/ stays byte-for-byte "the archive's
// contents".
async function unpackInstall({ tarPath, tarName, tarSha }, machineDir) {
    const installRoot = join(machineDir, 'install');
    const markerPath = join(machineDir, 'install.tar.sha256');
    const markerMatches = existsSync(markerPath) && readFileSync(markerPath, 'utf8') === tarSha;
    if (markerMatches && existsSync(join(installRoot, 'bin', 'theia-remote-server'))) {
        verifyLauncherIntegrity(installRoot); // §1a: the archive marker says nothing about bin/ on disk
        return installRoot; // same archive + intact tree — reuse
    }
    rmSync(installRoot, { recursive: true, force: true }); // stale archive or damaged tree
    mkdirSync(installRoot, { recursive: true });
    console.log(`[backend] unpacking ${tarName} → ${installRoot}`);
    await tar.x({ file: tarPath, cwd: installRoot, gzip: tarName.endsWith('.gz') });
    writeFileSync(markerPath, tarSha);
    verifyLauncherIntegrity(installRoot);
    return installRoot;
}

// Per-machine server config (prefix value = the machine's id, the SAME key as
// its home directory — the server reads <data-dir>/<prefix>/{config,workspace},
// so idOf is the single source for both): the archive's own config/server.yaml (KEEPING its brand
// stamp — the consumer shell brand-checks it, and its `env:` block carries the two
// P-013 runtime envs with <installRoot> resolved by the server), with exactly two
// values overridden: `auth.token` (this machine's server credential — the config file
// is the server's only token carrier by design: never argv, never env) and
// `defaults.prefix` (this machine's home under the shared --data-dir). Written
// OUTSIDE install/ so the archive stays pristine.
function writeEdgeConfig(installRoot, machineDir, { prefix, token }) {
    const srcPath = join(installRoot, 'config', 'server.yaml');
    const src = readFileSync(srcPath, 'utf8');
    const patched = src
        .replace(/^(  token: ).*$/m, (_, key) => `${key}${JSON.stringify(token)}`)
        .replace(/^(  prefix: ).*$/m, (_, key) => `${key}${prefix}`);
    // Fail loud, never boot silently: the template belongs to pack-dist, so a
    // shape drift must stop here rather than ship a server whose token is unset.
    if (!patched.includes(`token: ${JSON.stringify(token)}`) || !patched.includes(`prefix: ${prefix}`)) {
        console.error(`[backend] server.yaml template shape unexpected — cannot patch token/prefix in ${srcPath}`);
        process.exit(1);
    }
    const configPath = join(machineDir, 'server.yaml');
    writeFileSync(configPath, patched);
    return configPath;
}

// —— the DEMO MANIFEST (examples/backends.json — the one file that explains the
// demo; config.mjs manifestFile). Read-only: the operator never writes it back,
// so the file stays the human's declaration (a token edit here + a restart =
// rotation; add a machine here = it starts). Validation is LOUD — a typo in a
// demo file must not silently produce a different demo.
function readManifest() {
    const file = manifestFile();
    const raw = readFileSyncSafe(file);
    if (!raw) {
        console.error(`[backend] no demo manifest at ${file} — examples/backends.json is the demo's topology (THEIA_REMOTE_BACKENDS_FILE overrides the path).`);
        process.exit(1);
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        console.error(`[backend] ${file} is not JSON: ${String(e.message).slice(0, 160)}`);
        process.exit(1);
    }
    const list = Array.isArray(parsed) ? parsed : parsed?.machines;
    if (!Array.isArray(list) || list.length === 0) {
        console.error(`[backend] ${file} must carry a non-empty "machines" array`);
        process.exit(1);
    }
    const seen = new Set();
    const machines = [];
    const skipped = [];
    for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const where = `${file} machines[${i}]`;
        if (!m || typeof m !== 'object') { console.error(`[backend] ${where}: not an object`); process.exit(1); }
        // canonical 标签字段 = `name`;`prefix` = legacy 别名(冻结的 demo 文件仍是
        // 这种写法)。两个都在且不等 = 响亮 skip(绝不猜)。
        const name = m.name ?? m.prefix;
        if (m.name !== undefined && m.prefix !== undefined && m.name !== m.prefix) {
            skipped.push(`${String(m.name)} (name ≠ legacy prefix ${JSON.stringify(m.prefix)} — pick one)`);
            continue;
        }
        const { host, port } = m;
        if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
            console.error(`[backend] ${where}: name must be [a-z0-9-] (got ${JSON.stringify(name)}) — it is a route key, a menu label and a log tag`);
            process.exit(1);
        }
        // A pathname'd entry is PROXY-FRONTED: its host:port is a proxy, not an
        // server this operator may bind. Deploying it here would stamp a server
        // config onto a proxy address — the server belongs wherever the proxy
        // points. Skip it loudly; the shells still connect through the proxy.
        if (typeof m.pathname === 'string' && m.pathname !== '') {
            skipped.push(`${name} (proxy-fronted via ${m.host}:${m.port}${m.pathname} — deploy at the edge, not here)`);
            continue;
        }
        if (seen.has(name)) { console.error(`[backend] ${where}: duplicate name ${name}`); process.exit(1); }
        seen.add(name);
        if (typeof host !== 'string' || host.length === 0) { console.error(`[backend] ${where}: host required`); process.exit(1); }
        if (!Number.isInteger(port) || port <= 0 || port > 65535) { console.error(`[backend] ${where}: port must be 1..65535 (got ${JSON.stringify(port)})`); process.exit(1); }
        machines.push({
            name, host, port,
            token: typeof m.token === 'string' ? m.token : '',
            workspace: typeof m.workspace === 'string' && m.workspace ? m.workspace : FALLBACK_WORKSPACE,
        });
    }
    if (skipped.length) {
        console.error(`[backend] manifest entries skipped: ${skipped.join(', ')}`);
    }
    if (machines.length === 0) {
        console.error(`[backend] ${file}: every entry was skipped — nothing to deploy`);
        process.exit(1);
    }
    return { file, machines };
}

// The DEPLOYER's workspace seeding (demo material): <dataRoot>/<id>/workspace.
//
// WHO OWNS WHAT — the rule that keeps two writers out of one directory:
//   config/     = THEIA_CONFIG_DIR. The LAUNCHER owns it
//                 (packages/launcher/src/home.ts is the only writer of
//                 config/settings.json in the repo). This file writes NOTHING
//                 there — it used to seed a twin of the server's settings,
//                 which drifted (3 keys vs 5) and silently won every race
//                 because the operator runs first (measured 2026-12-17: every
//                 demo home ended up with the OLD seed while the server's
//                 default never landed anywhere).
//   workspace/  = demo CONTENT (a fixture copied in once, so user edits survive
//                 restarts and the fixture itself stays clean). The DEPLOYER
//                 owns it — the artifact must not ship demo material.
//   server.yaml = the patched server config (writeEdgeConfig) — operator.
//
// Returns the workspace path; the operator passes it on as --workspace.
function seedDemoWorkspace(id, seedSource = FALLBACK_WORKSPACE) {
    const workspace = join(dataRoot(), id, 'workspace');
    mkdirSync(workspace, { recursive: true });
    if (readdirSync(workspace).length === 0) {
        try {
            cpSync(seedSource, workspace, { recursive: true });
        } catch {
            writeFileSync(join(workspace, 'README.md'), '# demo workspace\n');
        }
    }
    ensureRepo(workspace);
    return workspace;
}

/** A workspace that is not a repository has NO SCM provider, and EVERY item the
 *  git extension contributes to `scm/title` is gated on `scmProvider == git`
 *  (measured: 15/15, Pull/Push/Clone/Commit/branch/stash among them) — so the
 *  Source Control view's `···` opens an EMPTY menu on a plain folder, which
 *  reads as "the button is broken". One `git init` + one commit makes the whole
 *  surface live (a clean repo still offers Pull/Push/Clone/branch/stash).
 *
 *  Idempotent by `.git` presence, so a machine that committed its own work is
 *  never touched. Identity goes on the COMMAND LINE: the operator does not own
 *  the machine's git config, and a runner may have none at all.
 *  Failure is non-fatal — a workspace without a repo is a degraded demo, not a
 *  reason to refuse to start a server. */
function ensureRepo(dir) {
    if (existsSync(join(dir, '.git'))) {
        return;
    }
    const git = (...args) => spawnSync('git', args, { cwd: dir, stdio: 'ignore' });
    if (git('init', '-b', 'main').status !== 0) {
        git('init'); // git < 2.28 has no -b
    }
    git('add', '-A');
    git('-c', 'user.name=theia-remote demo', '-c', 'user.email=demo@theia-remote.invalid',
        'commit', '-m', 'demo workspace seed');
}

// Pipe a spawned runtime child's stdout+stderr to the host console, tagging
// each non-empty line with the runtime's prefix AND a wall-clock stamp
// (`[HH:MM:SS.mmm] [runtime:<prefix>] ...`) — the stamp is added at PIPE time,
// which is what lets these lines be correlated with the relay host's shared-
// clock trace ([switch]/[page] lines carry wall= epoch-ms anchors; debug
// level via host.mjs's THEIA_BACKEND_LOG_LEVEL). Self-contained: touches no
// launch state, so host.mjs's startBackend stays focused on "how a runtime
// starts" rather than log plumbing.
function pipeChildLog(child, prefix) {
    for (const stream of [child.stdout, child.stderr]) {
        stream?.on('data', d => {
            for (const line of String(d).split('\n')) {
                if (line.trim()) {
                    const t = new Date();
                    const hh = String(t.getHours()).padStart(2, '0');
                    const mm = String(t.getMinutes()).padStart(2, '0');
                    const ss = String(t.getSeconds()).padStart(2, '0');
                    const ms = String(t.getMilliseconds()).padStart(3, '0');
                    // Tag = the CHILD's identity, and the child IS the server (the
                    // server): the runtime's own lines no longer reach this
                    // stream at all — they go to <dataDir>/<prefix>/logs/
                    // runtime.log (ILogger sink) and runtime.console.log (raw
                    // stdout/stderr). Labelling this `[runtime:…]` would be a
                    // lie about who spoke.
                    console.log(`[${hh}:${mm}:${ss}.${ms}] [edge:${prefix}] ${line}`);
                }
            }
        });
    }
}

export {
    DIST, readFileSyncSafe, verifyLauncherIntegrity, resolveInstallSet, unpackInstall, writeEdgeConfig,
    readManifest, seedDemoWorkspace, pipeChildLog, slug, idOf,
};
