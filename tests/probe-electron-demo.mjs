/**
 * probe-electron-demo.mjs — electron demo host gates (Action
 * electron-demo-host P-2, technical-design §5). Proves the desktop
 * product-form host:
 *
 * AS-RUN = §9-COMPLIANT (reworked 2026-12-14; slimmed 2026-12-16): the probe
 *   IS the operator, and there is no bare-TCP runtime anywhere in this run —
 *   that form has no legal shape (§9 裁定 1). Per machine the probe unpacks the
 *   ARTIFACT SOURCE's install tar (packages/theia/dist — the same source
 *   `examples/backend` reads; the SHELL's own dist is the slim consumption
 *   face manifest.json + ui.tgz, and a stale shell dist now fails the boot
 *   brand check loudly instead of passing "consistently stale"),
 *   stamps a per-machine token (and, for `machine-c`, a DELIBERATELY WRONG
 *   `servercore`) into config/server.yaml, boots the server EDGE and waits for
 *   its pre-auth `GET /brand` to report `ready:true`; it publishes the demo
 *   manifest and SEEDS it into the host's profile (the desktop host reads no
 *   env override at all since 2026-12-18 — its only config face is its own
 *   `userData/backends.json`, see `__seedFrom` below) and SUPERVISES the
 *   edges (restart with backoff, same port, same data dir) — i.e. it plays
 *   `examples/backend`'s role, which is what makes the G2.10-G2.12
 *   respawn/reconnect scenario honest: respawn belongs to the DEPLOYER, never
 *   to the shell. The electron host is therefore a pure EDGE CONSUMER, and
 *   E1-E5 below cover the duties that a bare-runtime as-run left inert (the
 *   injected Bearer ignored, the brand fetch 404ing into a warn) — that run
 *   was a FALSE GREEN for every consumer duty.
 *
 *   EVIDENCE GRADE: topology-compliance evidence (real shell + real edges; the
 *   §9 constraints hold on this as-run). The backend-contract probe carries the
 *   product-level gates — see its header.
 *
 *   G1  assembly load — the electron main's logged `code` equals the
 *       CURRENT theia/manifest.json `code` (zero-artifact-change proof).
 *   G2  window session, functional gates — G2.1 boot (+ G2.1a the explorer
 *       sidebar has a real width: layout is asserted, not assumed) / G2.2 tree / G2.3
 *       edit+save to disk / G2.4 reread / G2.5 terminal pty / G2.6 workspace
 *       search / G2.7-G2.8 reload-reconnect / G2.9 webview vhost / G2.13-G2.15, G2.25-G2.26,
 *       G2.27-G2.28
 *       download (REST family) / G2.16-G2.19 secondary window / G2.20 the
 *       desktop host's own appearance declaration (electron-only injection) /
 *       G2.21 the native context menu (ctxmenu wire) / G2.22 the native
 *       APPLICATION MENU BAR (menubar wire: no DOM bar, the page pushes its
 *       model by command id, the host merges appMenu+Session+page and the
 *       callback executes a real command) / G2.23 the windowDrag capability
 *       face (packages/access host-window-drag.ts: the artifact's own top
 *       panel is the window drag region, declared via __theiaHostCapabilities
 *       — the host declares, never injects CSS) / G2.24 the RPC plane rides
 *       the host IPC byte duplex (owner call 2026-12-16: the artifact's
 *       socket.io dial consumes window.__theiaHostTransport — theia-preload
 *       declares, packages/access ipc-connection-source.ts consumes; the main
 *       process is a byte relay to the server with the Bearer injected at the
 *       head rewrite; server wire unchanged; undeclared = stock WS; Mile B
 *       ticket ⑤ upgrades the gate — the shell's 7777 TCP listener is
 *       RETIRED, the pane's origin is the per-machine `<uid>.localhost`
 *       vhost served by the session's http interception).
 *
 *   PROFILE HYGIENE (measured 2026-12-15): the shell runs with a per-run
 *   `--user-data-dir` (a shared one carries layout + dismissed prompts across
 *   runs, and one stale SEARCH layout is enough to fail G2.2-G2.4 as if the
 *   product had regressed). A fresh profile re-arms two one-shot workbench
 *   notices — the webview-endpoint host-pattern warning and, inside a git
 *   checkout, "a git repository was found in the parent folders" — and BOTH
 *   hold the workbench behind a modal until answered; the probe answers
 *   them (OK/Never) before the tree gates.
 *       Desktop form =
 *       SINGLE runtime for the app's lifetime: a window reload reconnects
 *       to the SAME runtime (runtime PID unchanged — C-3's original
 *       same-runtime semantics; the wire messages themselves are msgpack
 *       frames and are NOT observed, the PID + functional recovery are
 *       the observational equivalents).
 *   G2.10-G2.12 runtime death → the server exits (1:1 propagation) → DEPLOYER
 *       restart → offline cleared + RECONNECT refused → brand-new
 *       INITIAL_CONNECT with the same page frontendId.
 *   G3  lifecycle — the shell does NOT own the remote: after the app dies the
 *       EDGE IS STILL RUNNING (connect-never-spawn); the probe's own teardown
 *       leaves zero orphans.
 *   E1  server auth is REAL (bare HTTP → 401): the credential the shell injects
 *       is load-bearing, not decoration.
 *   E2  boot brand mismatch → refuse before serving (zero window/socket).
 *   A1  the ui INVENTORY owns the cache: one slot per code at
 *       `cache/frontends/<code>/{frontend/,manifest.json}` (the manifest rides in
 *       the slot, so a fetched slot and a bundled slot are one shape), keyed by
 *       the code, and the pre-inventory flat `ui-<code>` is gone.
 *   A2  the FETCH path, against a release MIRROR on disk (the production base is
 *       derived from `package.json.repository`; a gate must not depend on GitHub
 *       being up). A2: a server whose code this host neither ships nor has cached
 *       — with the two keys agreeing — is fetched, sha256-verified, assembled
 *       and SERVED (a window opens on the server's code). A2b: the restart with
 *       the source DELETED — the cache slot is discovered (its archive
 *       re-verified), never pruned, and serves with zero network. A3: a tampered
 *       archive is refused as `integrity` with no half-assembled slot and no
 *       leftover incoming dir. A6: an unreachable source and
 *       THEIA_REMOTE_ACQUIRE=off both end in the SAME refusal (prescription, no
 *       crash, nothing written).
 *   A4  the TWO-LAYER cache (archive stays, tree is disposable). The policy is a
 *       keep-set (bundled ∪ the codes the CONFIGURED machines report ∪ what this
 *       run served) and an unpack-set (bundled ∪ the codes a window is on now):
 *       A4a an idle but still-configured code loses `frontend/` (213 MB) and
 *       keeps `ui.tgz` (37.6 MB) while the bundled tree is untouched; A4c
 *       that tree comes back LOCALLY from its own archive with the source
 *       deleted — and both codes' trees coexist while both machines have
 *       windows; A4b a machine removed from the config takes its unique code's
 *       whole slot with it, leaving the code still in use alone.
 *   A8  consent is a precondition (Q-2): against a REACHABLE source, no approval
 *       ⇒ nothing downloaded; a declined source ⇒ refused without asking again.
 *   A5  the two-key decision (A-5), against a REAL server that is re-armed
 *       between cases: A5a a server whose `code` differs but whose
 *       deps/servercore match OPENS a window (wide pairing — the code is never
 *       compared, and the boot line says `≠ pair … serving <code>` instead of
 *       pretending they are equal); A5b `deps` differ → refused as "this host
 *       does not ship that ui" (the operator must not be sent to move a
 *       host that is already the right build); A5c no keys at all (old tar) →
 *       refused, because presence decides and nothing is defaulted.
 *   E3  list-row switch → new session (new document + new dial + highlight).
 *   E4  switch brand mismatch → refused, stays on the current session.
 *   E5  the server list is HOST CHROME (file:// + IPC): it never navigates,
 *       and the artifact origin does not serve it.
 *   E6  the OPEN verb: a wrong pair gets no window at all; a machine already on
 *       screen is FOCUSED (one machine = one window); a new machine opens a
 *       SECOND window with its own dial while the first document is untouched;
 *       the native menu's origin is resolved per SENDER (two windows = two
 *       `[ctxmenu] #<id>` ids — R-022; the shell logs that line separately
 *       because the main one is asserted verbatim); closing it leaves the first
 *       window serving.
 *   E7  the LIST is the second entry: the pushed state carries `windows`, a
 *       modifier click opens a second window, and the row left behind marks
 *       "shown elsewhere".
 *   E8-E10 the page's window.open is the HOST's call (W5, protocol §6a). The
 *       artifact has four window.open call sites and the host sees a URL only
 *       (`{ external: true }` never crosses the wire), so the three verdicts
 *       must be distinguishable from outside: E8 an external URL is handed to
 *       the OS browser and never opened here; E9 a same-origin one is REFUSED
 *       (one machine = one window); E10 an EMPTY open (xterm's terminal links:
 *       window.open() then location.href) is adopted and its first navigation
 *       decides — with no stray window left behind. The probe sets
 *       THEIA_REMOTE_NO_OPEN_EXTERNAL=1: the decision and its log line are the
 *       evidence, not a launched browser.
 *   G4  the SLIM shell face: G4.1 = the dist is the consumption face only
 *       (manifest.json + ui.tgz + seed; no runtime/install tar — the
 *       operator's artifact-source face); G4.2 = ui tar integrity
 *       tamper → pre-window, pre-serve refusal (the platform / backend-tar
 *       gates retired 2026-12-16 with the consumption they tested).
 *
 * Probe form: CDP — the electron app is launched with
 * --remote-debugging-port and puppeteer CONNECTS to it (no own browser).
 * Headless via `xvfb-run` WHERE IT EXISTS (Linux CI); on a desktop OS the app
 * runs directly — same CDP surface, plus Chromium's occlusion/background
 * throttling switches so a window that the OS hides for a moment cannot stall
 * a gate. Independence rule: reproduces the protocol
 * surface as literals (no import of implementation or packages/protocol).
 *
 * 76 gates = E1-E10 + E2b + A1 + A2 + A2b + A3 + A4a + A4b + A4c + A5a-c (3) + A6 + A8 + G1
 *  + G2.1-2.28 (29, incl. G2.1a) + G3.1-3.3 + G4.1-G4.2 + G5.1-G5.3 + G6.1-G6.9 (9) + G7.1-G7.6 (6).
 * (Reconciled against an as-run 2026-12-22 — the number is COUNTED from the run, not summed by hand:
 *  the header said 60 while the file ran 64, which is what a hand-summed list does. E2b/E6/E7/E8-E10
 *  came from the multi-window and W5 lines, G6.7-G6.9 from the pairing lines, A5a-c from A-5.)
 *
 *   G6  onboarding + the modify window (Part B; the form went to its OWN
 *       window 2026-12-16, "Reset to defaults" retired; window model revised
 *       2026-12-17 — three window kinds, shared/view-window.ts): zero machines is
 *       an INTERFACE — the LIST window alone (empty face, size evidence =
 *       the [servers] log line; no Theia window), the form's Add writes +
 *       opens the THEIA window ([theia] log lines), inline rejections never
 *       move the file, closing windows in the empty state = exit 0 without
 *       writing on linux / the app STAYS ALIVE on darwin (owner call
 *       2026-12-17: a windowless macOS app keeps its menu bar + dock; a
 *       clean exit still writes nothing),
 *       Test = advice (never a gate).
 *
 *   G7  config OWNERSHIP (Action electron-config-line Part B; first-run
 *       seeding REMOVED 2026-12-16 — out of the box the app is empty; the env
 *       override REMOVED 2026-12-18 — ONE face, `userData/backends.json`,
 *       seeded by the operator): a SEEDED profile boots its fleet and the app
 *       never rewrites the seed; a FRESH/missing file = the EMPTY fleet
 *       (onboarding) and the app writes NOTHING on its own; a bad file is a
 *       refusal, a bad ENTRY a loud skip; hand edits hot-reload; the file is
 *       the authority across restarts.
 *
 *   G5  the SHARED SCHEMA's field layer (Action electron-config-line Part A),
 *       observed on the REAL shell with probe-written manifests:
 *       G5.1 `pathname` end-to-end — the declared upstream = a REAL 30-line
 *            strip-prefix proxy + `/rc/machine-b`; boot / tree / edit+save to
 *            disk / WS / `/brand` all through the joined `<host:port><pathname>`
 *            base (the single join point; a path that forgot its pathname is a
 *            different machine);
 *       G5.2 validation face — illegal `pathname` (trailing slash / no leading
 *            slash / empty segment / illegal char), slug-empty host, name≠prefix
 *            alias conflict: each loudly skipped AND named, the valid machine
 *            still boots (a bad entry never takes the fleet down);
 *       G5.3 uniqueness — two DECLARED keys (folded name / address) + one
 *            DERIVED key (`id`; the 3-line rule reproduced below as a probe
 *            literal — no import of the implementation): keep first + loud skip,
 *            never a whole-file rejection.
 *
 *     node tests/probe-electron-demo.mjs
 * Exit 0 = all gates pass.
 */
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST_DIR = path.resolve(__dirname, '..', 'host', 'electron');
// electron hoists to the ROOT node_modules (lock rewrite during repo-restructure;
// single-version dep, npm 12 hoists it out of the member tree)
const ELECTRON_BIN = path.resolve(__dirname, '..', 'node_modules', '.bin', 'electron');
const PKG_ROOT = path.resolve(__dirname, '..', 'packages', 'theia');
const DIST = path.join(__dirname, '..', 'host', 'electron', 'dist');
// the release set itself: the operator's face (install tars); the shells'
// slim dists are copies of its manifest.json + ui.tgz only
const ARTIFACT_DIST = path.resolve(__dirname, '..', 'packages', 'theia', 'dist');
const PAIR_JSON = path.join(DIST, 'manifest.json');   // v2 delivery-set manifest
const WORKSPACE = process.env.THEIA_REMOTE_WORKSPACE || '/tmp/separate-ws';
const NEEDLE = 'SEPARATE-NEEDLE-9F3A';

// --- the DEPLOYER's footprint (§9 裁定 1: a machine IS a server server) -------
// This probe plays `examples/backend`'s role: it unpacks the install tar per
// machine, stamps each server's config, boots it, publishes the demo manifest and
// SUPERVISES the fleet. Every path is per-run, so a stale server from another run
// can never satisfy a process-accounting gate.
const EDGE_ROOT = `/tmp/ed-edge-${process.pid}`;          // + '-<prefix>'
const EDGE_DATA_DIR = `/tmp/ed-edge-data-${process.pid}`; // + '/<prefix>/{config,workspace}'
/** Electron's userData dir (localStorage lives here — Theia persists the
 *  workbench LAYOUT and the view state in it). Per-run and wiped, because a
 *  shared profile makes the gates order-dependent: measured 2026-12-15, G2.2
 *  (explorer tree) failed on a re-run because the PREVIOUS run had left the
 *  SEARCH view open and the editor area empty — the app was fine, the profile
 *  was dirty. */
const PROFILE_DIR = `/tmp/ed-profile-${process.pid}`;
// The shell hands external links to the OS browser (protocol §6a). E8/E10 assert
// the DECISION and its log line — a test machine must not really launch one.
process.env.THEIA_REMOTE_NO_OPEN_EXTERNAL = '1';
const MANIFEST_FILE = `/tmp/ed-backends-${process.pid}.json`;
/** The E2/E4 refusal fixture: a manifest carrying ONLY the brand-tampered server. */
const WRONG_MANIFEST_FILE = `/tmp/ed-backends-wrong-${process.pid}.json`;

/** The desktop host has EXACTLY ONE config face since 2026-12-18:
 *  `<userData>/backends.json` (the `THEIA_REMOTE_BACKENDS_FILE` override is
 *  retired — a shipped host reads nothing it does not own). This probe plays
 *  the DEPLOYER, so every profile it launches is SEEDED explicitly: `__seedFrom`
 *  names the manifest to copy in, `''`/absent means "leave the profile alone"
 *  (a fresh install — the onboarding face — or a hand-written file the test
 *  controls itself). `__seedFrom` is probe-local: it is stripped before the
 *  child env is built, so nothing here reaches the app's resolution. */
function materializeProfile(profileDir, env) {
    const clean = { ...env };
    const seed = clean.__seedFrom;
    delete clean.__seedFrom;
    if (seed) {
        fs.mkdirSync(profileDir, { recursive: true });
        fs.copyFileSync(seed, path.join(profileDir, 'backends.json'));
    }
    return clean;
}
// Selective-3: the UI gates need only the markdown surface the bare-runtime
// as-run had. The install yaml ships all 97 — 97 plugins x N edges starves the
// search window (measured on the gateway probe, 2026-12-14).
/** The probe's own plugin set. It is SELECTIVE for run time (the demo fleet
 *  carries 97; every extra extension costs boot time on every run), but it must
 *  still carry whatever the gates actually measure. G2.27/G2.28 (2026-12-18)
 *  measure two PLUGIN-backed faces — SCM repository discovery (vscode.git) and
 *  TypeScript diagnostics (vscode.typescript-language-features) — and they were
 *  written against a 3-plugin set that had neither: both read as broken product
 *  features while the demo (97 plugins) showed them working. A gate whose
 *  subject is not installed is not a gate. */
const SELECTIVE_PLUGINS = [
    'local-dir:./plugins/vscode.markdown-language-features',
    'local-dir:./plugins/vscode.markdown',
    'local-dir:./plugins/vscode.theme-defaults',
    'local-dir:./plugins/vscode.git',
    'local-dir:./plugins/vscode.git-base',
    'local-dir:./plugins/vscode.typescript',
    'local-dir:./plugins/vscode.typescript-language-features',
].join(',');

/** The demo fleet. machine-a = the session every functional gate runs on;
 *  machine-b = the switch TARGET; machine-c = a brand-TAMPERED server, i.e. the
 *  refusal target for E2/E4 (a wrong-machine / mixed-fleet wire is exactly the
 *  §1a violation the consumer must refuse — a mismatched `servercore`). */
const machines = [
    { prefix: 'machine-a', host: '127.0.0.1', port: 0, token: '', wrongBrand: false },
    { prefix: 'machine-b', host: '127.0.0.1', port: 0, token: '', wrongBrand: false },
    { prefix: 'machine-c', host: '127.0.0.1', port: 0, token: '', wrongBrand: true },
    // machine-d = the A5 fixture. Its `code` differs and its two keys do not
    // (wide pairing, must be SERVED); the same server is re-armed twice more for
    // the other two A-5 sentences (deps differ, keys absent).
    { prefix: 'machine-d', host: '127.0.0.1', port: 0, token: '', wrongBrand: false, variant: 'wide' },
];
const machineOf = (prefix) => machines.find(m => m.prefix === prefix);
/** Per-machine workspace: the switch gate (E3) must be able to SEE the session
 *  change — the same directory for every machine would make the workspace hash
 *  identical and the assertion vacuous. Every machine gets a PROBE-OWNED dir
 *  (suffix `-<prefix>`), so the fixture content is deterministic: the gates
 *  assert against a file the probe wrote, never against whatever a developer
 *  left in the shared /tmp path. */
const wsOf = (prefix) => `${WORKSPACE}-${prefix}`;
/** machine-a's workspace = the one every pre-existing gate reads off disk. */
const WS_A = wsOf('machine-a');
let stopping = false; // operator teardown flag: no restarts after this flips

// fixture self-sufficiency (was the host's seeding until the cleanup pass:
// test fixtures belong to tests, not to the product shell). Idempotent —
// creates the minimal tree the tree/search gates assert against.
function seedWorkspace(dir, opts = {}) {
    // ALWAYS (re)write: the gates assert the NEEDLE in BOTH files, so the
    // fixture content is part of the apparatus, not ambient state.
    fs.mkdirSync(dir + '/src', { recursive: true });
    fs.writeFileSync(dir + '/README.md', '# theia-remote demo workspace\n\nThe search fixture needle lives here too: ' + NEEDLE + '\n');
    fs.writeFileSync(dir + '/src/hello.ts', `export const hello = (): string => '${NEEDLE}';\n`);
    // G2.28's subject: a REAL type error the language service must report.
    // Root level on purpose — the probe never expands `src` in the tree.
    fs.writeFileSync(dir + '/broken.ts', "const notANumber: number = 'not a number';\nexport { notANumber };\n");
    // G2.27's subject: a REAL repository. SCM discovery has no other face —
    // without a repo the Source Control view is legitimately empty, and an
    // empty view looks like a UI choice rather than a broken plugin.
    if (opts.git) {
        try {
            const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
            git('init', '-q');
            git('add', '-A');
            git('-c', 'user.email=probe@local', '-c', 'user.name=probe', 'commit', '-q', '--allow-empty', '-m', 'probe fixture');
        } catch (e) {
            console.log('[probe] fixture git init failed (G2.27 will fail):', String(e.message).slice(0, 120));
        }
    }
    console.log('[probe] seeded workspace fixture', dir, opts.git ? '(git repo)' : '');
}
for (const m of machines) {
    // only machine-a's fixture carries a repo: the SCM gate runs on the first
    // session, and a repo per machine would be state nobody asserts
    seedWorkspace(wsOf(m.prefix), { git: m.prefix === 'machine-a' });
}
const CDP_PORT = Number(process.env.THEIA_REMOTE_ELECTRON_CDP_PORT || 9333); // 9222 collides with something on this box (accepts but never answers)
const SHOTS_DIR = path.join(__dirname, 'probe-shots');
const UI_TIMEOUT_MS = 90_000;
/** The keyboard modifier the ARTIFACT binds its commands to. Theia mirrors
 *  VS Code's per-OS defaults: save / close / search / preview are Cmd on macOS
 *  and Ctrl elsewhere (measured: Ctrl+S and Ctrl+Shift+F/V are no-ops on a mac
 *  renderer — the gates read as product failures). The terminal toggle is the
 *  one exception (Ctrl+` on every OS). */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const TERM_TEXT = 'electrondemo-terminal-proof';
const TERM_PROOF_FILE = '/tmp/electrondemo-term-proof.txt';

const results = [];
function gate(name, pass, detail) {
    results.push({ name, pass, detail });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function until(fn, deadlineMs, everyMs = 400) {
    const deadline = Date.now() + deadlineMs;
    let last;
    while (Date.now() < deadline) {
        // A poll can land mid-navigation and be rejected with "Execution context
        // was destroyed" — that is the poller's normal weather, not a verdict.
        // Letting it escape aborted the WHOLE gate body right after the reload
        // it had just issued (measured: G2.7/G2.8 failed on their own reload and
        // dragged G2.9 down with them). The gate still fails if the condition
        // never turns true — `last` is reported in the timeout message.
        try { last = await fn(); } catch (e) { last = `poll error: ${String(e && e.message).slice(0, 80)}`; }
        if (last) return last;
        await wait(everyMs);
    }
    throw new Error(`condition not met within ${deadlineMs}ms (last=${JSON.stringify(last)})`);
}

/** FIXTURES ARE THE PROBE'S OWN GARBAGE, AND NOBODY ELSE CLEANS IT.
 *  Every run unpacks ~1.3 GB of edges (5 machines x 255 MB) and builds ~1 GB of
 *  profiles (each holds a 213 MB unpacked ui). Left behind, ten runs fill
 *  a laptop: measured 2026-12-22, 74 GB of `/tmp/ed-*` in one afternoon, and the
 *  machine was at 100%. Every path this probe makes carries its pid, so the
 *  clean-up can be exact instead of a wildcard: anything under /tmp that starts
 *  with `ed-` (or `gw-server-`) and ends with this pid. THEIA_REMOTE_KEEP_FIXTURES=1
 *  keeps them for a post-mortem. */
function pruneFixtures() {
    if (process.env.THEIA_REMOTE_KEEP_FIXTURES) {
        console.log(`[probe] fixtures kept: /tmp/ed-*-${process.pid}* (THEIA_REMOTE_KEEP_FIXTURES)`);
        return;
    }
    const sweep = () => {
        let names = [];
        try { names = fs.readdirSync('/tmp'); } catch { return []; }
        const left = [];
        for (const name of names) {
            if (!/^(ed|gw-edge)-/.test(name) || !name.includes(`-${process.pid}`)) continue;
            try { fs.rmSync(path.join('/tmp', name), { recursive: true, force: true }); } catch { left.push(name); }
        }
        return left;
    };
    let left = sweep();
    if (left.length) {
        // A child that is still dying holds its profile open (measured: an
        // aborted run left 3.4 GB behind while the app was mid-shutdown). This
        // runs LAST, after the SIGTERM/SIGKILL handlers, and gives them a beat.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
        left = sweep();
        if (left.length) console.log(`[probe] fixtures survived (still in use): ${left.join(' ')}`);
    }
}
let electron = null, browser = null;
/** Short-lived G5 boots (log-face fixtures): the app boots fine, so the probe
 *  kills it after the listening line — they must die with the probe too. */
const bootChildren = new Set();
const hostLog = [];
function cleanup() {
    stopping = true;
    if (browser) { try { browser.disconnect(); } catch { /* gone */ } }
    if (electron) {
        try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
        try { electron.kill('SIGTERM'); } catch { /* gone */ }
    }
    for (const c of bootChildren) {
        try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ }
    }
    // the fleet is OURS (this probe is the operator): SIGTERM, forwarded by the
    // server to its runtime child (graceful, seconds).
    for (const m of machines) {
        try { m.child?.kill('SIGTERM'); } catch { /* gone */ }
    }
}
process.on('exit', () => {
    // sync backstop only: async waits cannot complete here
    stopping = true;
    for (const m of machines) {
        try { m.child?.kill('SIGKILL'); } catch { /* gone */ }
    }
});
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

/** pgrep by pattern (the bracket keeps pgrep from matching its own argv).
 *  SCOPED TO THIS RUN'S EDGE DIR: the retired literal `theia/lib/backend/
 *  main[.]js` matched only the bare-TCP form, which has no legal shape under
 *  §9 — against edges it matches NOTHING, so every process-accounting gate
 *  would have read as "zero orphans" no matter what (a fake green). */
function pidsMatching(pattern) {
    return new Promise((resolve) => {
        const child = spawn('pgrep', ['-f', pattern]);
        let out = '';
        child.stdout.on('data', (d) => { out += String(d); });
        child.on('close', () => resolve(out.trim().split('\n').filter(s => /^\d+$/.test(s.trim())).map(s => Number(s.trim()))));
        child.on('error', () => resolve([]));
    });
}
/** The runtime of one machine — the EDGE's private child (UDS only, no TCP). */
const backendPids = (prefix) => pidsMatching(`${EDGE_ROOT}-${prefix}/lib/backend/main[.]js`);
/** The EDGE process itself (the installable server). */
const edgePids = (prefix) => pidsMatching(`${EDGE_ROOT}-${prefix}/bin/theia-remote-server`);
/** Every process of the fleet (edges + backends) — the orphan ledger. */
async function fleetPids() {
    const all = await Promise.all(machines.map(async m => [...await edgePids(m.prefix), ...await backendPids(m.prefix)]));
    return all.flat();
}

/** Headless wrapper resolution: `xvfb-run` exists on Linux CI only. On a
 *  desktop OS (macOS/Windows) electron runs directly — same CDP surface, no
 *  wrapper, so the probe is runnable outside the CI box. */
const HAS_XVFB = spawnSync('sh', ['-c', 'command -v xvfb-run'], { encoding: 'utf8' }).status === 0;
/** Chromium throttles renderers of occluded / backgrounded windows: timers and
 *  rAF stretch out, so CDP evaluates time out and offscreen nodes read as "not
 *  clickable". On a real desktop (no xvfb) the app window sits behind other
 *  windows for most of the run — measured on macOS: the secondary window's
 *  evaluate() hung past protocolTimeout. These switches make the run
 *  deterministic wherever it runs (a no-op on the CI xvfb box). */
const ANTI_THROTTLE = [
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=CalculateNativeWinOcclusion',
];
const electronCommand = () => (HAS_XVFB
    ? { cmd: 'xvfb-run', args: ['-a', ELECTRON_BIN] }
    : { cmd: ELECTRON_BIN, args: [] });

/** Launch the electron host under xvfb (headless) with the CDP port.
 *  DETACHED (own process group): xvfb-run does NOT forward signals — a
 *  plain child.kill() kills only xvfb-run and orphans the electron app.
 *  Group signals reach the whole tree. */
function launchElectron(env = {}, profileDir = PROFILE_DIR) {
    const { cmd, args } = electronCommand();
    const child = spawn(cmd, [...args, '--no-sandbox', ...ANTI_THROTTLE, `--user-data-dir=${profileDir}`, `--remote-debugging-port=${CDP_PORT}`, HOST_DIR], {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        // THEIA_REMOTE_TEST_BOOT_LIST=1: a session boot opens ONLY the Theia
        // window (owner call 2026-12-17) — the probe drives the list window's
        // rows / ✎ over CDP and a native menu click cannot be driven, so it
        // boots WITH the list window open. A production host never sets it
        // (same convention as THEIA_REMOTE_AUTO_SWITCH).
                env: materializeProfile(profileDir, { ...process.env, __seedFrom: MANIFEST_FILE, THEIA_REMOTE_TEST_BOOT_LIST: '1', ...env }),
    });
    const collect = (stream) => {
        stream.setEncoding('utf8');
        let buf = '';
        stream.on('data', (chunk) => {
            buf += chunk;
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 1);
                hostLog.push(line);
                console.log('[ehost]', line);
            }
        });
    };
    collect(child.stdout);
    collect(child.stderr);
    return child;
}

// --- the DEPLOYER (this probe's §9 role: start + supervise the fleet) --------

/** The CDP port must be OURS. A leftover host from a previous run makes the
 *  next launch's devtools bind fail (measured: `bind() failed: Address already
 *  in use` + "Cannot start http server for devtools"), after which
 *  puppeteer.connect() silently attaches to the OLD, already-orphaned window and
 *  every UI gate times out against a dead page. */
/** Whatever is LISTENING on `port`, plus its process group. Only used after
 *  the argv-based SIGTERM path has had its chance: a host that hung in shutdown
 *  (electron logs `FATAL: Failed to shutdown.` on a runner with no dbus and then
 *  stops answering SIGTERM) and a child that inherited the listening socket —
 *  that child does not carry the `--remote-debugging-port` flag at all, so
 *  pkill -f cannot see it. */
function killPortHolders(port) {
    const out = spawnSync('ss', ['-lptn', `sport = :${port}`], { encoding: 'utf8' });
    const text = `${out.stdout || ''}${out.stderr || ''}`;
    const pids = new Set();
    for (const m of text.matchAll(/pid=(\d+)/g)) pids.add(Number(m[1]));
    for (const pid of pids) {
        try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
        try { process.kill(-pid, 'SIGKILL'); } catch { /* not a group leader */ }
    }
    return [...pids];
}

async function ensurePortFree(port, ms = 45_000) {
    const deadline = Date.now() + ms;
    let escalated = false;
    while (Date.now() < deadline) {
        const busy = await new Promise((resolve) => {
            const srv = net.createServer();
            srv.once('error', () => resolve(true));
            srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(false)));
        });
        if (!busy) return true;
        // a stale host is identified by its own argv (never by pgrep | xargs)
        spawnSync('pkill', ['-f', `remote-debugging-port=${port}`]);
        if (!escalated && Date.now() > deadline - 30_000) {
            // CI only: the runner has no dbus, so a shutdown can hang with
            // `FATAL: Failed to shutdown.` and the port stays held.
            console.log(`[probe] CDP port ${port} still busy after SIGTERM — escalating to SIGKILL on the holder(s)`);
            const killed = killPortHolders(port);
            spawnSync('pkill', ['-9', '-f', `remote-debugging-port=${port}`]);
            console.log(`[probe] killed pid(s): ${killed.join(', ') || '(none)'}`);
            escalated = true;
        }
        await wait(1000);
    }
    return false;
}

/** Each run materializes a full install per machine (~250 MB each): a crashed
 *  run must not leave them behind forever. Remove THIS run's dirs, and at
 *  startup prune dirs whose owning pid is gone (never a live run's — a second
 *  probe on the same box keeps its own). */
/** Drop THIS run's materialized installs + data dirs (called at teardown). */
function removeRunDirs() {
    for (const m of machines) {
        fs.rmSync(`${EDGE_ROOT}-${m.prefix}`, { recursive: true, force: true });
        fs.rmSync(`${EDGE_DATA_DIR}/${m.prefix}`, { recursive: true, force: true });
    }
}
function pruneStaleRuns() {
    let removed = 0;
    for (const name of fs.readdirSync('/tmp')) {
        const m = /^ed-(?:edge|edge-data|backends|backends-bad|backends-wrong)-(\d+)(?:-machine-[a-z]+)?\.?(?:json|log)?$/.exec(name);
        if (!m || Number(m[1]) === process.pid) continue;
        try {
            process.kill(Number(m[1]), 0); // alive → leave it alone
            continue;
        } catch { /* dead owner */ }
        fs.rmSync(path.join('/tmp', name), { recursive: true, force: true });
        removed += 1;
    }
    if (removed) console.log(`[probe] pruned ${removed} leftover dir/file(s) from dead runs`);
}

/** Ephemeral port (the demo operator may already own 3001-3005 on this box, and
 *  a fixed probe port would collide with a developer's running demo). */
function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
    });
}

/** Materialize one machine's server: unpack THIS dist's install tar and stamp its
 *  config (token / prefix / selective plugins / — for the refusal target — a
 *  wrong `servercore`). The workspace trust seed is NOT the probe's business: the
 *  server writes `SETTINGS_DEFAULT` into <data>/<prefix>/config before it
 *  spawns the runtime (one writer; see packages/launcher/src/home.ts).
 *  Idempotent per run (the dir is wiped first). */
/** §1a step 5 as a LITERAL (independence rule: no import of the implementation).
 *  The SPAWNER verifies `server.sha256` against the archive's own manifest.json —
 *  under §9 裁定 1 the shells never spawn, so the operator is the verifier, and
 *  this probe plays the operator. A wrong binary must stop the run here rather
 *  than surface as a mystery later (the whole point: `bin/` is not silent). */
function verifyEdgeBinary(dir) {
    const pair = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const entry = pair?.server?.entry;
    const expected = pair?.server?.sha256;
    if (!entry || !expected) throw new Error(`install copy ${dir} carries no launcher.entry/sha256 (§1a)`);
    const actual = 'sha256:' + createHash('sha256').update(fs.readFileSync(path.join(dir, entry))).digest('hex');
    if (actual !== expected) throw new Error(`LAUNCHER INTEGRITY FAILURE in ${dir}: ${entry} ${actual} != ${expected}`);
    return actual;
}

function prepareEdge(m) {
    const dir = `${EDGE_ROOT}-${m.prefix}`;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    // the install tar lives in the ARTIFACT SOURCE (the operator's face);
    // the shell's own dist is the slim manifest.json + ui.tgz
    const installTar = fs.readdirSync(ARTIFACT_DIST).find(f => /^theia-remote-server-.*\.tar\.gz$/.test(f));
    if (!installTar) {
        throw new Error(`no install tar in ${ARTIFACT_DIST} — \`make pack\` produces it`);
    }
    spawnSync('tar', ['-xzf', path.join(ARTIFACT_DIST, installTar), '-C', dir], { stdio: 'inherit' });
    verifyEdgeBinary(dir); // §1a step 5 — the spawner verifies; this probe IS the operator
    const yamlPath = path.join(dir, 'config', 'server.yaml');
    let yaml = fs.readFileSync(yamlPath, 'utf8')
        // the server's ONLY token carrier is its config file — never argv
        .replace('token: ""', `token: ${JSON.stringify(m.token)}`)
        .replace('prefix: default', `prefix: ${m.prefix}`)
        .replace(/^  THEIA_DEFAULT_PLUGINS: .*$/m, `  THEIA_DEFAULT_PLUGINS: "${SELECTIVE_PLUGINS}"`);
    if (m.variant === 'wide') {
        // SAME deps/servercore, DIFFERENT code: the wide-pairing fixture.
        // The model says this must be served (the ui is chosen by the
        // two keys; `code` is the tag and the cache key), so a server like this
        // is a machine that has to OPEN a window — refusing it would be the old
        // "codes must be equal" rule coming back through the side door.
        yaml = yaml.replace(/^code: .*$/m, 'code: b2-probe-wide-pair');
    }
    if (m.wrongBrand) {
        // A server belonging to a DIFFERENT pair: its contract surface does not
        // match this shell's. The server happily serves the lie (brand is a
        // pairing signal, not a judgment) — refusing it is the CONSUMER's duty
        // (E2 at boot / E4 on switch). `servercore` is the sharpest form: it is
        // the server's wire surface, so a lie there is a lie about the contract.
        yaml = yaml.replace(/^servercore: .*$/m, 'servercore: b2-probe-wrong-brand');
    }
    fs.writeFileSync(yamlPath, yaml);
    // NO settings.json here: the LAUNCHER owns <data>/<prefix>/config
    // (packages/launcher/src/home.ts SETTINGS_DEFAULT) and writes it BEFORE it
    // spawns the runtime — so the trust pre-decision is on disk before the
    // workbench can race it. The probe used to carry a third copy of those
    // keys; that copy is what made a drifted 3-key seed invisible for weeks
    // (the file exists → the server's default never lands). One writer.
}

/** Spawn one machine's server (the server, which spawns the runtime itself on
 *  an internal UDS — this probe never spawns a runtime directly). */
function startEdge(m) {
    const dir = `${EDGE_ROOT}-${m.prefix}`;
    const child = spawn(process.execPath, [
        path.join(dir, 'bin', 'theia-remote-server'),
        '--hostname', m.host,
        '--port', String(m.port),
        '--workspace', wsOf(m.prefix),
        '--data-dir', EDGE_DATA_DIR,
    ], { cwd: dir, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    m.child = child;
    const feed = (stream) => {
        stream.setEncoding('utf8');
        stream.on('data', (d) => {
            for (const line of String(d).split('\n')) {
                if (!line.trim()) continue;
                hostLog.push(`[${m.prefix}] ${line}`);
                console.log(`[edge:${m.prefix}]`, line);
            }
        });
    };
    feed(child.stdout);
    feed(child.stderr);
    child.on('exit', (code, signal) => {
        if (stopping) return;
        // THE DEPLOYER'S DUTY (examples/backend is the demo's systemd; the
        // server deliberately has no restart policy of its own): backoff,
        // SAME PORT (the shell's relay target is host:port taken from the
        // manifest — a new port would be a different machine to every
        // consumer) and SAME data dir.
        m.restarts = (m.restarts ?? 0) + 1;
        const delay = Math.min(2000 * m.restarts, 8000);
        hostLog.push(`[${m.prefix}] edge exited (code=${code} signal=${signal}) — deployer restart #${m.restarts} in ${delay}ms`);
        console.log(`[edge:${m.prefix}] exited — restarting in ${delay}ms (deployer)`);
        setTimeout(() => { if (!stopping) startEdge(m); }, delay);
    });
}

/** Readiness = the server's own pre-auth /brand.ready — the SAME contract the
 *  shell's boot check consumes (a runtime that has reported its bind). */
const waitBrandReady = (m) => until(async () => {
    try {
        const r = await fetch(`http://127.0.0.1:${m.port}/brand`);
        if (r.status !== 200) return false;
        const brand = await r.json();
        return brand.ready === true;
    } catch { return false; }
}, 120_000, 500);

/** Explorer tree gate helpers — same recipes as the other UI probes. */
async function treeVisible(page) {
    return until(() => page.evaluate(() => {
        const files = document.getElementById('files');
        const t = files?.textContent || '';
        return Boolean(files && t.includes('README.md') && t.includes('src'));
    }), UI_TIMEOUT_MS).then(() => true).catch(() => false);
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

/** Single-click selection on a tree row (matrix lineage: synthetic mousedown/
 *  mouseup/click triple publishes the tree selection model — the download
 *  command's enablement reads it; openTreeRow's DOUBLE click opens an editor
 *  instead and never leaves a published selection). */
const selectTreeRow = (page, label) => until(() => page.evaluate((l) => {
    const files = document.getElementById('files');
    if (!files) return false;
    const node = Array.from(files.querySelectorAll('.theia-TreeNode'))
        .find(n => (n.textContent || '').trim().startsWith(l));
    if (!node) return false;
    const r = node.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const ev = { bubbles: true, cancelable: true, clientX: r.x + 10, clientY: r.y + Math.min(r.height / 2, 10) };
    node.dispatchEvent(new MouseEvent('mousedown', ev));
    node.dispatchEvent(new MouseEvent('mouseup', ev));
    node.dispatchEvent(new MouseEvent('click', ev));
    return true;
}, label), UI_TIMEOUT_MS);

/** The server list window's page (host chrome, file://). Picked by URL —
 *  the machine form is a file:// page too, so "the first file:// target" is
 *  a guess; session.html is a name. */
async function sidePage() {
    const pages = await browser.pages();
    return pages.find(p => p.url().includes('session.html')) || null;
}
/** Click a list row — the REAL user affordance. The native Servers menu
 *  cannot be driven over CDP; the list window's rows are DOM, so they can (and
 *  THEIA_REMOTE_AUTO_SWITCH is no longer needed by this probe). */
async function clickSidebar(prefix) {
    const p = await sidePage();
    if (!p) return false;
    return p.evaluate((want) => {
        const row = Array.from(document.querySelectorAll('.row'))
            .find(r => (r.querySelector('.name')?.textContent || '').trim() === want);
        if (!row) return false;
        window.__probeClick = true;   // audit tag (see the recorder in main)
        row.click();
        window.__probeClick = false;
        return true;
    }, prefix);
}
/** The AUTHORITATIVE session state, read from the chrome's own API. */
async function sessionStateOf() {
    const p = await sidePage();
    if (!p) return null;
    return p.evaluate(() => window.theiaSession.state()).catch(() => null);
}
/** Pin the session to `prefix` through the SAME affordance a user uses, and
 *  wait for the host to confirm it. Session gates must not depend on whatever
 *  session the app happens to be in. */
async function ensureSession(prefix) {
    const st = await sessionStateOf();
    if (st && st.current === prefix) return true;
    if (!await clickSidebar(prefix)) return false;
    return until(async () => (await sessionStateOf())?.current === prefix, UI_TIMEOUT_MS, 700)
        .then(() => true).catch(() => false);
}
/** The ready Theia document (a switch replaces it — always re-resolve). */
const readyTheiaPage = () => until(async () => {
    const pages = await browser.pages();
    const p = pages.find(x => x.url().startsWith('http://') && x.url().includes('.localhost')) || null; // P-020: <uid>.localhost vhost
    if (!p) return false;
    const ready = await p.evaluate(() => Boolean(window.theia && window.theia.container)).catch(() => false);
    return ready ? p : false;
}, UI_TIMEOUT_MS, 800);
async function sidebarActive() {
    const p = await sidePage();
    if (!p) return [];
    return p.evaluate(() => Array.from(document.querySelectorAll('.row.active'))
        .map(r => (r.querySelector('.name')?.textContent || '').trim()));
}

// --- G4 helper: rejection gates against the electron main's load path ---------

function runElectronOnce(env = {}, profileDir = `${PROFILE_DIR}-refusal`) {
    return new Promise((resolve, reject) => {
        const { cmd, args } = electronCommand();
        const child = spawn(cmd, [...args, '--no-sandbox', ...ANTI_THROTTLE, `--user-data-dir=${profileDir}`, HOST_DIR], {
            stdio: ['ignore', 'pipe', 'pipe'],
            env: materializeProfile(profileDir, { ...process.env, __seedFrom: MANIFEST_FILE, ...env }),
        });
        let err = '';
        const timer = setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error('electron host did not exit within 40s (no load-time rejection)'));
        }, 40_000);
        child.stderr.on('data', (d) => { err += String(d); });
        child.stdout.on('data', (d) => { err += String(d); });
        child.on('error', (e) => { clearTimeout(timer); reject(e); });
        child.on('exit', (code) => { clearTimeout(timer); resolve({ code, err }); });
    });
}
async function rejectGate(name, mutate, reason) {
    const restore = mutate();
    try {
        const { code, err } = await runElectronOnce();
        const rejected = code !== 0;
        const reasonSeen = err.includes(reason);
        const beforeServe = !err.includes('[vhost] http interception registered'); // the retired "shell listening on" marker's successor
        gate(name, rejected && reasonSeen && beforeServe,
            `exit=${code} reason=${reasonSeen ? reason : `NOT FOUND in: ${err.trim().slice(0, 160)}`}${beforeServe ? ' pre-serve' : ' SERVED (late reject!)'}`);
    } finally {
        restore();
    }
}

// --- main ----------------------------------------------------------------------

async function main() {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    pruneStaleRuns();
    // §2.6 deployment-unit precondition: refresh the host's OWN dist copy
    // from the artifact delivery set (idempotent, seconds — a stale copy
    // never masquerades as a passing assembly).
    spawnSync(process.execPath, [path.join(__dirname, '..', 'host', 'electron', 'scripts', 'copy-dist.mjs')], { stdio: 'inherit' });
    // --- §9 裁定 1: the probe IS the operator. One machine = one server
    //     EDGE (runtime = its private UDS child). There is no bare-TCP runtime
    //     in this run — that form has no legal shape, and against it the
    //     consumer duties (Bearer injection, brand reconciliation) would be
    //     inert: the old as-run was a false green. -------------------------
    for (const m of machines) {
        // §9 裁定 2: one server = one session = one credential (minted here; the
        // demo's manifest carries demo literals instead — same contract).
        m.token = `probe-edge-${m.prefix}-${randomBytes(6).toString('hex')}`;
        m.port = await freePort();
        prepareEdge(m);
        startEdge(m);
    }
    fs.writeFileSync(MANIFEST_FILE, JSON.stringify({
        machines: machines.map(m => ({ prefix: m.prefix, host: m.host, port: m.port, token: m.token })),
    }, null, 2));
    await Promise.all(machines.map(m => waitBrandReady(m)));
    console.log(`[probe] fleet up (launcher edges, token stamped, brand ready): ${machines.map(m => `${m.prefix}@${m.port}${m.wrongBrand ? '(brand-tampered)' : ''}`).join(' ')}`);

    // E1: the server really JUDGES — no Bearer, no entry. This is what makes the
    // shell's injection load-bearing (against the retired bare runtime there
    // was no such gate at all, so this could never be asserted).
    const unauth = [];
    for (const m of machines) {
        try {
            const r = await fetch(`http://127.0.0.1:${m.port}/index.html`);
            unauth.push(`${m.prefix}:${r.status}`);
        } catch (e) { unauth.push(`${m.prefix}:ERR`); }
    }
    gate('E1 edge auth is real: unauthenticated HTTP to every edge is 401 (the shell-injected Bearer is load-bearing)',
        unauth.every(s => s.endsWith(':401')), unauth.join(' '));

    if (!await ensurePortFree(CDP_PORT)) {
        throw new Error(`CDP port ${CDP_PORT} is still held by another process — refusing to attach to a foreign window (THEIA_REMOTE_ELECTRON_CDP_PORT picks another)`);
    }
    electron = launchElectron({ THEIA_REMOTE_EDGE: 'machine-a' });

    // G1: assembly load on the main's stdout, code == current manifest.json
    const pairCode = JSON.parse(fs.readFileSync(PAIR_JSON, 'utf8')).identity.code;
    const pairEdgecore = JSON.parse(fs.readFileSync(PAIR_JSON, 'utf8')).identity.servercore;
    await until(() => hostLog.some(l => l.includes(`pair ${pairCode}`)), 20_000).catch(() => false);
    gate('G1 assembly load: electron main logs the CURRENT manifest.json code (pure consumer)', hostLog.some(l => l.includes(`pair ${pairCode}`)), `code=${pairCode}`);

    // CDP connect (no own browser — connect to the electron app)
    await until(async () => {
        try { return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch { return false; }
    }, UI_TIMEOUT_MS, 500);
    // protocolTimeout is raised: a window that the OS occludes for a moment can
    // stall a single CDP round trip well past puppeteer's 180s/30s defaults are
    // too tight for a UI probe on a shared desktop (see ANTI_THROTTLE).
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${CDP_PORT}`, defaultViewport: null, protocolTimeout: 240_000 });
    console.log('[probe] CDP connected to the electron app');
    let page = await until(async () => {
        const pages = await browser.pages();
        return pages.find(p => p.url().startsWith('http://') && p.url().includes('.localhost')) || false; // P-020: <uid>.localhost vhost
    }, UI_TIMEOUT_MS, 800);
    await page.bringToFront().catch(() => {});

    // E5 (carrier of the switcher): the server list is HOST CHROME, not an HTTP
    // surface — a local document (file://) that the artifact origin does not
    // serve. The retired form generated it at `/__session/` on the relay's own
    // origin, which put shell routes in front of the artifact's serving path and
    // handed the chrome a document that navigated on every click.
    const sideFirst = await until(async () => (await browser.pages()).find(p => p.url().includes('session.html')) || false, 60_000, 500);
    // Apparatus audit: record every click the chrome receives, tagged with
    // whether THIS probe made it (isTrusted=true + probe=false would mean an
    // input event nobody in this process asked for — exactly the kind of stray
    // that silently switches sessions mid-gate).
    await sideFirst.evaluate(() => {
        window.__sideClicks = [];
        document.addEventListener('click', (e) => {
            window.__sideClicks.push({
                row: e.target?.closest?.('.row')?.dataset?.name ?? null,
                cls: String(e.target?.className ?? ''),
                xy: `${Math.round(e.clientX)},${Math.round(e.clientY)}`,
                trusted: e.isTrusted,
                probe: Boolean(window.__probeClick),
            });
        }, true);
    }).catch(() => {});
    const sideUrl = sideFirst ? sideFirst.url() : '';
    const artifactOrigin = new URL(page.url()).origin;
    let chromeRouteStatus = 'ERR';
    try { chromeRouteStatus = (await fetch(`${artifactOrigin}/__session/`)).status; } catch { /* unreachable */ }
    gate('E5 the server list is host chrome (file:// + IPC): a local document, never served by the artifact origin',
        /session\.html$/.test(sideUrl) && chromeRouteStatus !== 200,
        `url=${sideUrl} ${artifactOrigin}/__session/=${chromeRouteStatus} (404/401 = no shell route: the miss rides the relay to the edge)`);
    await until(() => page.evaluate(() => Boolean(window.theia && window.theia.container)), UI_TIMEOUT_MS);
    await until(() => page.evaluate(() => {
        const el = document.getElementById('theia-app-shell');
        return Boolean(el && el.isConnected && el.childElementCount > 0);
    }), UI_TIMEOUT_MS);

    // workbench prompts. The LAUNCHER writes the server's settings.json
    // (SETTINGS_DEFAULT: trust pre-decided) BEFORE it spawns the runtime, so the
    // trust button here is belt-and-braces — but one-shot notices still hold the
    // workbench behind a modal until answered, and they appear for every FRESH
    // profile (which is what CI always has, and what this probe now forces with
    // --user-data-dir):
    //   * "A git repository was found in the parent folders …" — only when the
    //     fixture sits inside a repo (not in /tmp, but keep it answered)
    // The webview host-pattern notice ("… has been changed to {{hostname}}") is
    // gone as of the artifact's ui config (packages/theia/package.json:
    // theia.ui.config.warnOnPotentiallyInsecureHostPattern:false). Note
    // what that does NOT mean: the BACKEND still logs WEBVIEW SECURITY WARNING
    // (it has no config switch), and same-origin webviews still share the
    // workbench's origin storage. Measured 2026-12-15: without this dismissal,
    // G2.2-G2.4 fail on a clean profile while the workbench is fine behind the
    // modal.
    try {
        await until(() => page.evaluate(() => {
            const t = document.body.innerText || '';
            if (t.includes('README.md')) return 'tree';
            const buttons = Array.from(document.querySelectorAll('button, .theia-button'));
            const trust = buttons.find(b => (b.textContent || '').includes('Yes, I trust'));
            if (trust) { trust.click(); return 'clicked'; }
            const answer = ['OK', 'Never', 'Always']
                .map(label => buttons.find(b => (b.textContent || '').trim() === label))
                .find(Boolean);
            if (answer) { answer.click(); return 'dismissed'; }
            return false;
        }), 45_000, 500);
    } catch { /* neither prompt nor tree — the tree gate reports */ }
    const sidebarOpen = () => page.evaluate(() => {
        const lsp = document.getElementById('theia-left-side-panel');
        return Boolean(lsp && lsp.getBoundingClientRect().width > 100);
    });
    if (!await sidebarOpen()) {
        await page.click('#shell-tab-explorer-view-container', { timeout: 10_000 }).catch(() => {});
    }
    gate('G2.1 boot + shell attached (electron window, relay form)', true);
    // Layout is asserted, not assumed (2026-12-18). Every other gate speaks about
    // CONTENT, so a sidebar collapsed to 0px — a stale layout, or a one-shot notice
    // covering the workbench — used to surface as "G2.2 tree missing", i.e. as if the
    // product had regressed. One number makes that distinction machine-readable; it is
    // also the only automated statement that the shell layout is the one we ship
    // (measured twice in practice: an ad-hoc session and a post-`make clean` run).
    // Measure, then wait for the layout to settle: the panel is mounted at its
    // MINIMUM width first (measured 100px) and widens once the workbench lays out
    // (measured 227px). Asserting on the first sample flakes; asserting on the
    // settled one still catches the failure mode this gate exists for (0 = the
    // sidebar is gone, and then the tree gates report "no tree" instead).
    const leftWidthOf = () => page.evaluate(() => {
        const lsp = document.getElementById('theia-left-side-panel');
        return lsp ? Math.round(lsp.getBoundingClientRect().width) : -1;
    });
    let leftWidth = await leftWidthOf();
    try {
        await until(async () => (leftWidth = await leftWidthOf()) > 50, 15_000, 250);
    } catch { /* report the last sample below */ }
    gate('G2.1a layout: the explorer sidebar has a real width (not collapsed)', leftWidth > 50, `leftWidth=${leftWidth}`);
    const g2Tree = await treeVisible(page);
    if (!g2Tree) {
        // dump the real UI state on failure (triage: trust prompt? sidebar? nodes?)
        const dump = await page.evaluate(() => ({
            body: (document.body.innerText || '').slice(0, 220),
            files: Boolean(document.getElementById('files')),
            filesText: (document.getElementById('files')?.textContent || '').slice(0, 90),
            leftWidth: document.getElementById('theia-left-side-panel')?.getBoundingClientRect().width,
            nodes: document.querySelectorAll('.theia-TreeNode').length,
            monaco: document.querySelectorAll('.monaco-editor').length,
        })).catch(e => String(e).slice(0, 120));
        console.log('[probe] G2.2 UI dump:', JSON.stringify(dump));
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-tree.png') });
    gate('G2.2 explorer tree: workspace open (README.md + src visible)', g2Tree);

    // edit + save + reread
    let g2Edit = false, g2Reread = false;
    const editNeedle = `ELECTRONDEMO-EDIT-${Date.now()}`;
    try {
        await openTreeRow(page, 'README.md');
        await until(() => page.evaluate(() => Boolean(document.querySelector('.monaco-editor'))), UI_TIMEOUT_MS);
        await page.click('.monaco-editor');
        // the editor must HOLD focus before typing (a click that lands before
        // Monaco's textarea is mounted types into nothing — measured flake)
        await until(() => page.evaluate(() => {
            const ta = document.querySelector('.monaco-editor textarea');
            return Boolean(ta && document.activeElement === ta);
        }), 20_000, 200).catch(() => {});
        await page.keyboard.press('End');
        await page.keyboard.type(`\n${editNeedle}\n`);
        await page.keyboard.down(MOD); await page.keyboard.press('s'); await page.keyboard.up(MOD);
        await wait(2500);
        g2Edit = fs.readFileSync(path.join(WS_A, 'README.md'), 'utf8').includes(editNeedle);
        await page.keyboard.down(MOD); await page.keyboard.press('w'); await page.keyboard.up(MOD);
        await wait(800);
        await openTreeRow(page, 'README.md');
        await wait(2500);
        g2Reread = (await editorText(page)).includes(editNeedle);
    } catch (e) { console.log('[probe] edit error:', String(e.message).slice(0, 160)); }
    await page.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-edit.png') });
    gate('G2.3 edit typed + Ctrl+S persisted to disk (backend over the relay)', g2Edit);
    gate('G2.4 reopen read-back: editor shows saved content', g2Reread);

    // G2.20 the DESKTOP host's own appearance declaration really lands. The
    //   channel is the artifact's (`__theiaHostCapabilities.appearance`,
    //   packages/access/src/browser/host-appearance.ts) and the web probe's
    //   G11.1-G11.6 pin its semantics; what is electron-specific is the
    //   injection: `APPEARANCE_JS` in src/main.ts runs on `dom-ready`, i.e.
    //   once per document, so a session switch (new document) re-declares
    //   without any extra plumbing. Asserted on the RENDERED font: 15px can
    //   only come from the declaration (nothing in this workspace sets
    //   editor.fontSize), `__handleAppearance` proves the artifact armed
    //   its session-scope writer for this document. (The appearance face's
    //   fourth key 'workbench.fontAliasing' is deliberately NOT declared by
    //   this host — owner call: the default (subpixel) look is the product
    //   choice; the web probe's G11 pins the key's semantics via its own
    //   declaration.)
    let g2Appearance = false, g2AppearanceDetail = '';
    try {
        const handshake = await page.evaluate(() => typeof window.__theiaHostCapabilities?.__handleAppearance === 'function');
        const declared = await page.evaluate(() => JSON.stringify(window.__theiaHostCapabilities?.appearance?.prefs ?? null));
        const size = await until(() => page.evaluate(() => {
            const el = document.querySelector('.monaco-editor .view-lines');
            return el ? getComputedStyle(el).fontSize : null;
        }), 30_000, 400).catch(e => `error: ${String(e.message).slice(0, 80)}`);
        // until, not a one-shot read: the fourth key lands via the session write
        // -> onPreferenceChanged -> CSS, a few ticks after the fontSize write
        const stockSmoothing = await page.evaluate(() => getComputedStyle(document.body).webkitFontSmoothing);
        g2Appearance = handshake && size === '15px' && stockSmoothing !== 'antialiased';
        g2AppearanceDetail = `declared=${declared} rendered=${size} smoothing=${stockSmoothing} (stock) handshake=${handshake}`;
    } catch (e) { g2AppearanceDetail = `error: ${String(e.message).slice(0, 120)}`; }
    gate('G2.20 host appearance declaration (APPEARANCE_JS: editor.fontSize 15) lands in the rendered workbench (font) + __handleAppearance armed + fontAliasing left to the platform default (undeclared)',
        g2Appearance, g2AppearanceDetail);

    // Native context menu — the ctxmenu bridge (host side: popContextMenu in
    // host/electron/src/main.ts; page side: the artifact's
    // NativeBridgeContextMenuRenderer). Both halves are asserted, because the
    // artifact re-checks BOTH per render: a declaration with no channel would
    // silently fall back to the HTML menu and look "fine" to a human.
    //   a) the page sees `ctxmenu: true` + a working `window.ipc.postMessage`;
    //   b) a real right-click on a tree row is serialized to the HOST (main
    //      logs the spec) and no `.lm-Menu` ever enters the DOM — the native
    //      menu IS the menu. The probe then closes it over the same channel:
    //      a native menu owns the pointer until dismissed.
    let g2Ctx = false, g2CtxDetail = '';
    // The window this right-click resolved to (the shell logs `[ctxmenu] #<id>`
    // as a SEPARATE line — the main line is asserted verbatim). E6 compares it
    // with a right-click in the OTHER window: R-022 says the origin comes from
    // the SENDER, so the two ids must differ.
    let ctxWinId = null;
    try {
        const declared = await page.evaluate(() => ({
            ctxmenu: window.__theiaHostCapabilities?.ctxmenu ?? null,
            ipc: typeof window.ipc?.postMessage,
            callbacks: typeof window.__theiaNativeMenuSelect,
        }));
        const before = hostLog.filter(l => l.includes('[ctxmenu]')).length;
        const clicked = await page.evaluate(() => {
            const rows = [...document.querySelectorAll('.theia-Tree .theia-TreeNode')];
            const row = rows[rows.length - 1];
            if (!row) return false;
            const r = row.getBoundingClientRect();
            row.dispatchEvent(new MouseEvent('contextmenu', {
                bubbles: true, cancelable: true, button: 2,
                clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 8),
            }));
            return true;
        });
        const posted = await until(() => hostLog.filter(l => l.includes('[ctxmenu]')).length > before, 15_000, 250)
            .catch(() => false);
        const spec = hostLog.filter(l => l.includes('[ctxmenu]')).pop() ?? '';
        ctxWinId = (hostLog.filter(l => l.includes('[ctxmenu] #')).pop() ?? '').match(/\[ctxmenu\] #(\d+)/)?.[1] ?? null;
        const htmlMenus = await page.evaluate(() => document.querySelectorAll('.lm-Menu').length);
        const menuId = (spec.match(/\[ctxmenu\] (m\d+)/) ?? [])[1];
        // Accelerator dialect: the page formats for DISPLAY and, with the
        // Electron UA token stripped (that is what restores the title bar), it
        // emits macOS GLYPHS — which Electron's parser silently drops. The host
        // must translate them (toElectronAccelerator); a regression there is
        // invisible to every other gate, so count them here.
        const withKeys = Number((spec.match(/(\d+) with keys/) ?? [])[1] ?? 0);
        const sample = (spec.match(/e\.g\. ([A-Za-z+]+)/) ?? [])[1] ?? '';
        const asciiDialect = /^[A-Za-z+]+$/.test(sample);
        if (menuId) {
            await page.evaluate(id => window.ipc.postMessage(`ctxmenu-close ${id}`), menuId);
        }
        await wait(400);
        g2Ctx = declared.ctxmenu === true && declared.ipc === 'function' && declared.callbacks === 'function'
            && clicked && posted && htmlMenus === 0 && withKeys > 0 && asciiDialect;
        g2CtxDetail = `declared=${declared.ctxmenu} ipc=${declared.ipc} callbacks=${declared.callbacks} `
            + `hostGot=${posted ? spec.replace(/^.*\[ctxmenu\]/, 'ctxmenu') : 'nothing'} htmlMenus=${htmlMenus} `
            + `accelerators=${withKeys}${sample ? ` (${sample})` : ''}`;
    } catch (e) { g2CtxDetail = `error: ${String(e.message).slice(0, 140)}`; }
    gate('G2.21 native context menu (ctxmenu, declared by presence): a right-click is serialized to the HOST, no HTML menu renders, and the accelerators reach Electron in its own dialect',
        g2Ctx, g2CtxDetail);

    // Native application menu bar — the menubar bridge (host side: applyMenu /
    // toElectronMenuItems in host/electron/src/main.ts; page side:
    // HostMenuBarContribution in the artifact). What a CDP probe CAN assert:
    //   a) the host declares `menubar: true` and the page installed the
    //      callback the host calls back through;
    //   b) the artifact's DOM menu bar is NOT in the document (the hijack is
    //      real — otherwise the user would see two menu bars);
    //   c) the page serialized its model to the host (main logs the top-level
    //      labels + leaf count), and the host MERGED it with its own chrome
    //      (main logs the installed bar: app menu + Session + the page's menus);
    //   d) the execution half: a native menu click cannot be driven over CDP,
    //      so the probe drives the exact callback the host invokes and requires
    //      a visible command effect (a new editor tab).
    let g2Bar = false, g2BarDetail = '';
    try {
        const declared = await page.evaluate(() => ({
            menubar: window.__theiaHostCapabilities?.menubar ?? null,
            callback: typeof window.__theiaMenuBarSelect,
            domBars: document.querySelectorAll('.lm-MenuBar').length,
        }));
        const pushed = await until(() => hostLog.some(l => /\[menubar\] \d+ top-level \[/.test(l)), 30_000, 250)
            .then(() => true).catch(() => false);
        const pushLine = hostLog.filter(l => /\[menubar\] \d+ top-level \[/.test(l)).pop() ?? '';
        const topLevel = (pushLine.match(/top-level \[([^\]]*)\]/) ?? [])[1] ?? '';
        const leafCount = Number((pushLine.match(/· (\d+) leaf/) ?? [])[1] ?? 0);
        const barLine = hostLog.filter(l => l.includes('[menubar] bar [')).pop() ?? '';
        const bar = (barLine.match(/bar \[([^\]]*)\]/) ?? [])[1] ?? '';
        // Tab LABELS, not the tab count: Theia reuses an existing empty untitled
        // editor, so a count can stay flat while the command did run.
        const tabLabels = () => page.evaluate(() => [...document.querySelectorAll('.lm-TabBar-tab')]
            .map(e => (e.textContent || '').trim()).join('|'));
        const tabsBefore = await tabLabels();
        await page.evaluate(() => window.__theiaMenuBarSelect?.('workbench.action.files.newUntitledFile'));
        const ran = await until(async () => (await tabLabels()) !== tabsBefore, 20_000, 400)
            .then(() => true).catch(() => false);
        const topNames = topLevel.split(',').filter(Boolean);
        g2Bar = declared.menubar === true && declared.callback === 'function' && declared.domBars === 0
            && pushed && topNames.length >= 6 && topNames.includes('File') && topNames.includes('Edit')
            && leafCount > 20
            // merge contract: host chrome FIRST, then the page's own order.
            // macOS has an app-menu slot 0 (Electron rewrites its label), so
            // there the bar opens `<appMenu>,Servers,`; Windows and Linux have
            // no such slot and open with `Servers,` — a platform difference, not
            // a merge difference (servers/menu.ts appMenuTemplate()).
            && (process.platform === 'darwin' ? /^[^,]*,Servers,/.test(bar) : /^Servers,/.test(bar))
            && /,File,/.test(bar) && bar.endsWith(topLevel)
            && ran;
        g2BarDetail = `declared=${declared.menubar} callback=${declared.callback} domBars=${declared.domBars} `
            + `pushed=${pushed ? `${topNames.length} top-level/${leafCount} leaves` : 'nothing'} `
            + `bar=[${bar}] executed=${ran} (tabs ${ran ? 'changed' : 'unchanged'})`;
    } catch (e) { g2BarDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G2.22 native application menu bar (menubar, declared by presence): the artifact adds no DOM menu bar, the page pushes its model, the host merges it with its own Session menu, and a callback click runs the command',
        g2Bar, g2BarDetail);

    // G2.23 the windowDrag capability face (packages/access host-window-drag.ts):
    // the workbench's own title strip is the window's drag region. The host
    // DECLARES through __theiaHostCapabilities and injects no CSS of its own —
    // the retired host-side style element must stay gone (the selector
    // knowledge belongs to the artifact).
    let g2Drag = false, g2DragDetail = '';
    try {
        const dragFace = await page.evaluate(() => {
            const top = document.getElementById('theia-top-panel');
            return {
                declared: window.__theiaHostCapabilities?.windowDrag ?? null,
                artifactStyle: document.getElementById('theia-host-window-drag') !== null,
                hostStyle: document.getElementById('theia-remote-drag-region') !== null,
                region: top ? getComputedStyle(top).getPropertyValue('-webkit-app-region') : '',
            };
        });
        g2Drag = dragFace.declared === true && dragFace.artifactStyle
            && !dragFace.hostStyle && dragFace.region === 'drag';
        g2DragDetail = `declared=${dragFace.declared} artifactStyle=${dragFace.artifactStyle} hostStyle=${dragFace.hostStyle} region=${JSON.stringify(dragFace.region)}`;
    } catch (e) { g2DragDetail = `error: ${String(e.message).slice(0, 160)}`; }
    gate('G2.23 windowDrag capability face: the shell top panel IS the window drag region (computed -webkit-app-region: drag), applied by the ARTIFACT from the __theiaHostCapabilities declaration — no host-side CSS injection',
        g2Drag, g2DragDetail);

    // terminal
    fs.rmSync(TERM_PROOF_FILE, { force: true });
    let g2Term = false;
    try {
        await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('`'); await page.keyboard.up('Shift'); await page.keyboard.up('Control');
        await until(() => page.evaluate(() => Boolean(document.querySelector('.xterm'))), UI_TIMEOUT_MS);
        await wait(4000);
        await page.click('.xterm').catch(() => { /* panel may still be animating */ });
        await until(() => page.evaluate(() => {
            const ta = document.querySelector('.xterm textarea') || document.querySelector('.xterm-helper-textarea');
            if (!ta) return false;
            if (document.activeElement !== ta) ta.focus();
            return document.activeElement === ta;
        }), 20_000, 200).catch(() => {});
        await page.keyboard.press('End');
        await page.keyboard.type(`echo ${TERM_TEXT} > ${TERM_PROOF_FILE}`);
        await wait(300);
        await page.keyboard.press('Enter');
        await until(() => {
            try { return fs.readFileSync(TERM_PROOF_FILE, 'utf8').includes(TERM_TEXT); } catch { return false; }
        }, UI_TIMEOUT_MS, 500);
        g2Term = true;
    } catch (e) { console.log('[probe] terminal error:', String(e.message).slice(0, 160)); }
    gate('G2.5 terminal: pty round-trip over the relay (artifact on disk)', g2Term);

    // search
    let g2Search = false;
    try {
        await page.keyboard.down(MOD); await page.keyboard.down('Shift'); await page.keyboard.press('f'); await page.keyboard.up('Shift'); await page.keyboard.up(MOD);
        await wait(800);
        // focus the search field itself (the keybinding opens the widget; typing
        // into whatever held focus would search nothing — measured flake)
        await page.evaluate(() => {
            const el = Array.from(document.querySelectorAll('input'))
                .find(i => i.getBoundingClientRect().height > 0 && /search/i.test(i.getAttribute('placeholder') || i.getAttribute('aria-label') || i.closest('[id*=search], [class*=search]')?.className || ''));
            if (el) { el.focus(); el.select?.(); }
        }).catch(() => {});
        await page.keyboard.press('End');
        await page.keyboard.type(NEEDLE);
        await until(() => page.evaluate(() => {
            const t = document.body.innerText || '';
            return t.includes('hello.ts') && t.includes('README.md');
        }), UI_TIMEOUT_MS);
        g2Search = true;
    } catch (e) { console.log('[probe] search error:', String(e.message).slice(0, 160)); }
    gate('G2.6 full-workspace search: needle hits README.md + hello.ts', g2Search);

        // G2.27 — SCM: repository DISCOVERY. This face had ZERO gates until
        // 2026-12-18: the plugin's SCM integration could regress and the only
        // symptom would be an empty Source Control view, which reads as a UI
        // choice. The fixture carries a real git repo (seedWorkspace), so the
        // assertion is about the discovery path, not about a mock.
        // BOTH halves are asserted: the service knows a repository (the fact),
        // and the view rendered its group header (the UI actually shows it).
        let scmRepos = -1;
        let scmHeaders = -1;
        try {
            await page.click('#shell-tab-scm-view-container', { timeout: 15_000 }).catch(() => { /* tab may already be active */ });
            const scmState = () => page.evaluate(() => {
                const side = document.getElementById('theia-left-side-panel');
                const c = window.theia.container;
                let id = null;
                for (const k of c._bindingDictionary._map.keys()) {
                    if ((typeof k === 'function' ? k.name : '') === 'ScmService') { id = k; break; }
                }
                const svc = id ? c.get(id) : null;
                return {
                    repos: svc && Array.isArray(svc.repositories) ? svc.repositories.length : -1,
                    label: svc?.repositories?.[0]?.provider?.label ?? null,
                    headers: side ? side.querySelectorAll('.scm-theia-header').length : -1,
                };
            });
            await until(async () => {
                const st = await scmState();
                scmRepos = st.repos;
                scmHeaders = st.headers;
                return st.repos > 0 && st.headers > 0;
            }, 90_000, 1000).catch(() => { /* reported below */ });
        } catch (e) { console.log('[probe] scm error:', String(e.message).slice(0, 160)); }
        gate('G2.27 SCM: the Source Control view discovers the workspace repository (service knows it AND the tree renders its header)',
            scmRepos > 0 && scmHeaders > 0, `repositories=${scmRepos} headers=${scmHeaders}`);

        // the SCM view REPLACES the sidebar: put the Explorer back before the
        // next gate asks the tree for a file (measured 2026-12-18: the file
        // gate timed out for 90 s against a detached explorer).
        await page.click('#shell-tab-explorer-view-container', { timeout: 15_000 }).catch(() => { /* restored below */ });
        await treeVisible(page).catch(() => false);

        // G2.28 — TypeScript LANGUAGE SERVICE: diagnostics reach the editor.
        // Also zero gates before: "the editor opened" says nothing about the
        // language service, and its regression is silent (no red squiggles).
        let tsOk = false;
        let tsSeen = '';
        try {
            await openTreeRow(page, 'broken.ts');
            tsOk = await until(() => page.evaluate(() => {
                const squiggles = document.querySelectorAll('.monaco-editor .squiggly-error, .monaco-editor .squiggly-warning').length;
                return squiggles > 0;
            }), 120_000, 1000).then(() => true).catch(() => false);
            tsSeen = await page.evaluate(() => {
                const text = Array.from(document.querySelectorAll('.view-lines .view-line')).map(l => l.textContent || '').join(' / ');
                const squiggles = document.querySelectorAll('.monaco-editor .squiggly-error, .monaco-editor .squiggly-warning').length;
                return `lines=${document.querySelectorAll('.view-lines .view-line').length} squiggles=${squiggles} text=${JSON.stringify(text.slice(0, 70))}`;
            });
        } catch (e) { console.log('[probe] ts error:', String(e.message).slice(0, 160)); }
        gate('G2.28 TypeScript language service: a real type error is reported (editor markers non-empty)',
            tsOk, tsSeen);

    // reload-reconnect: SINGLE runtime semantics — the runtime PID must NOT
    // change across a window reload (C-3 same-runtime semantics; the PID and
    // the functional recovery are the observational equivalents). Scoped to
    // THIS machine's server dir: a bare `theia/lib/backend/main[.]js` pgrep would
    // match nothing under §9 (edges live in per-machine installs) and every
    // accounting gate would read as trivially satisfied.
    let g2SameBackend = false, g2Recovered = false;
    try {
        const before = await backendPids('machine-a');
        if (before.length !== 1) throw new Error(`expected exactly 1 backend, got ${before.length}`);
        // In-page navigation: the CDP reload promise times out on electron. The
        // evaluate itself ALWAYS rejects with "Execution context was destroyed"
        // — the navigation tears the context down before the reply lands — so
        // swallow exactly that; letting it escape aborted the whole gate body
        // and left G2.7/G2.8 failing on the reload they had just performed.
        await page.evaluate(() => { location.reload(); })
            .catch(() => { /* expected: the context dies with the navigation */ });
        await until(() => page.evaluate(() => Boolean(window.theia && window.theia.container)), UI_TIMEOUT_MS);
        await wait(3000); // reconnect + shell re-render settle
        const after = await backendPids('machine-a');
        g2SameBackend = after.length === 1 && after[0] === before[0];
        // functional recovery on the SAME runtime: open + edit + save again
        const filesVisible = await page.evaluate(() => {
            const el = document.getElementById('files');
            return Boolean(el && el.getBoundingClientRect().width > 0);
        });
        if (!filesVisible) {
            await page.click('#shell-tab-explorer-view-container', { timeout: 10_000 }).catch(() => {});
            await wait(800);
        }
        const recoveryNeedle = `ELECTRONDEMO-RELOAD-${Date.now()}`;
        await openTreeRow(page, 'README.md');
        await until(() => page.evaluate(() => Boolean(document.querySelector('.monaco-editor'))), UI_TIMEOUT_MS);
        await page.click('.monaco-editor');
        await page.keyboard.press('End');
        await page.keyboard.type(`\n${recoveryNeedle}\n`);
        await page.keyboard.down(MOD); await page.keyboard.press('s'); await page.keyboard.up(MOD);
        await wait(2500);
        g2Recovered = fs.readFileSync(path.join(WS_A, 'README.md'), 'utf8').includes(recoveryNeedle);
    } catch (e) { console.log('[probe] reload error:', String(e.message).slice(0, 160)); }
    await page.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-reload.png') });
    gate('G2.7 window reload -> SAME backend (PID unchanged, single-backend desktop semantics)', g2SameBackend);
    gate('G2.8 reconnected window works (edit + save on the same backend)', g2Recovered);

    // Observation only (NOT a gate, 2026-12-18): the reload above restarts the
    // plugin host. The two plugin-backed faces this probe now covers (SCM
    // provider, TS diagnostics) are measured BEFORE it on purpose; this line
    // records whether they come back afterwards, so the question is settled by
    // evidence instead of by a guess.
    console.log('[probe] post-reload plugin faces:', JSON.stringify(await page.evaluate(() => {
        const c = window.theia.container;
        let id = null;
        for (const k of c._bindingDictionary._map.keys()) {
            if ((typeof k === 'function' ? k.name : '') === 'ScmService') { id = k; break; }
        }
        const svc = id ? c.get(id) : null;
        return { scmRepos: svc && Array.isArray(svc.repositories) ? svc.repositories.length : -1 };
    }).catch(e => ({ error: String(e.message).slice(0, 80) }))));

    // G2.9 webview: markdown preview through the vhost + the shell's HTTP
    // miss forwarding (single-runtime variant of the gateway webview form —
    // P-012b/P-013: vhost = <uuid>.webview.<page-host>; the shell must NOT
    // rewrite Host on the forwarded miss, the runtime matches it).
    let g2Webview = false, g2VhostForm = false;
    try {
        await openTreeRow(page, 'README.md');
        await until(() => page.evaluate(() => Boolean(document.querySelector('.monaco-editor'))), UI_TIMEOUT_MS);
        await page.click('.monaco-editor');
        await page.keyboard.down(MOD); await page.keyboard.down('Shift'); await page.keyboard.press('v');
        await page.keyboard.up('Shift'); await page.keyboard.up(MOD);
        const seen = await until(async () => {
            for (const fr of page.frames()) {
                if (fr.url().includes('.webview.')) {
                    g2VhostForm = true; // the vhost form itself is an assertion surface
                    const t = await fr.evaluate(() => document.body ? (document.body.innerText || '') : '').catch(() => '');
                    if (t.includes('theia-remote demo workspace')) return true;
                }
            }
            return false;
        }, UI_TIMEOUT_MS, 800).then(() => true).catch(() => false);
        g2Webview = g2VhostForm && seen;
        if (!g2Webview) {
            for (const fr of page.frames()) {
                if (fr.url().includes('webview')) {
                    const t = await fr.evaluate(() => document.body ? (document.body.innerText || '').slice(0, 120) : 'NO BODY').catch(e => `FRAME EVAL FAIL ${String(e).slice(0, 60)}`);
                    console.log('[probe] webview frame dump:', fr.url().slice(0, 100), '->', JSON.stringify(t));
                }
            }
        }
    } catch (e) { console.log('[probe] webview error:', String(e.message).slice(0, 160)); }
    await page.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-webview.png') });
    gate('G2.9 webview: markdown preview via vhost iframe + miss forwarding (single-backend gateway variant)', g2Webview,
        g2VhostForm ? 'vhost form ok' : 'vhost form NOT seen');

    // --- G2.13/G2.14/G2.15: file download — the REST family representative.
    //     Derived URL must inherit the PAGE origin (window.location) and the
    //     REST miss must RIDE THE RELAY to the runtime (403 CORS-refused != a
    //     static 404) — A-007 relocated from the retired boundary-matrix.
    {
        const responses = [];
        page.on('response', (r) => { responses.push(`${r.status()} ${r.url()}`); });
        const originPrefix = new URL(page.url()).origin;
        const beforeFiles = responses.filter(r => r.includes('/files/')).length;
        let paletteClicked = false;
        try {
            // explorer focus + REAL selection (the download command grades the
            // selected file; openTreeRow's click = the selection model)
            const filesVisible = await page.evaluate(() => {
                const el = document.getElementById('files');
                return Boolean(el && el.getBoundingClientRect().width > 0);
            });
            if (!filesVisible) {
                await page.click('#shell-tab-explorer-view-container', { timeout: 10_000 }).catch(() => {});
                await wait(800);
            }
            await page.bringToFront().catch(() => { /* window activation */ });
            await selectTreeRow(page, 'README.md'); // single click = SELECTION (model)
            await page.focus('#files');       // REAL focus -> focusin -> global selection publishes
            await wait(300);
            // NOTE (apparatus honesty): the palette interaction path is kept
            // in the matrix lineage (own-browser); on electron's connect-mode
            // page CDP keyboard injection never reaches the quick-input filter
            // (rows stay empty — measured). Drive the SAME command through
            // the stock DI container instead: the asserted surface (derived
            // URL = window.location, REST miss -> runtime 403) is the
            // command's own behavior either way.
            // NOTE (apparatus honesty, measured over several runs): the
            // file.download handler is a UriAwareCommandHandler — its
            // enablement extracts URIs from the GLOBAL selection, which the
            // tree only publishes through its real focus/selection event
            // chain; synthetic events on electron's connect-mode page leave
            // the published selection in a state the handler's `instanceof
            // URI` check rejects (the own-browser matrix apparatus satisfied
            // the chain). Final apparatus: call the SAME FileDownloadService
            // the handler's execute path calls (executeDownload ->
            // downloadService.download(uris)), with the URIs read off the
            // current tree selection — the asserted surface below (derived
            // URL = window.location, REST miss -> runtime 403) is the
            // service's own behavior either way.
            paletteClicked = await page.evaluate(async () => {
                const c = window.theia.container;
                const find = (n) => { for (const id of c._bindingDictionary._map.keys()) { const s = typeof id === 'function' ? id.name : (typeof id === 'symbol' ? String(id) : ''); if (s.includes(n)) return id; } return null; };
                const selSvcId = find('SelectionService');
                const dlSvcId = find('FileDownloadService');
                if (!selSvcId || !dlSvcId) return false;
                const sel = c.get(selSvcId).selection;
                const uris = (Array.isArray(sel) ? sel : [sel]).filter(x => x && x.uri).map(x => x.uri);
                if (uris.length === 0) return false;
                c.get(dlSvcId).download(uris);
                return true;
            });
            await wait(3000);
        } catch (e) { console.log('[probe] download error:', String(e.message).slice(0, 160)); }
        await page.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-download.png') });
        const filesHits = responses.filter(r => r.includes('/files/')).slice(beforeFiles);
        console.log(`[probe] /files requests: ${JSON.stringify(filesHits)}`);
        gate('G2.13 download: service invoked with the tree selection (execute-path equivalent; palette chain unmeasurable on electron)', Boolean(paletteClicked));
        gate('G2.14 download: derived URL inherits the PAGE origin (window.location derivation)',
            filesHits.length > 0 && filesHits.every(r => r.includes(`${originPrefix}/files/`)), JSON.stringify(filesHits));
        // the SAME-ORIGIN relay form observes 200 here (the runtime actually
        // serves the file through the seam); the cross-origin forms observe
        // 403 (runtime CORS refusal, M6). Either proves the miss RODE THE
        // SEAM to the runtime — a static-channel miss would answer 404.
        gate('G2.15 download: REST miss rides the relay to the BACKEND (served/403 — NOT the static 404)',
            filesHits.length > 0 && filesHits.every(r => !r.startsWith('404')), JSON.stringify(filesHits));

        // G2.25 — THE HOLE G2.15 COULD NOT SEE (measured 2026-12-18 on a
        // packaged build): "not a 404" is also satisfied by a PERMANENT 403,
        // and that is exactly what shipped — `HttpConnectionValidator` guards
        // `/files`, the cookie it wants is bootstrapped by the runtime but this
        // host answers http before the network stack, so the session never
        // stored it and the renderer never sent it. The IDE worked (the stock
        // WS validators are unbound), so nothing else complained. This gate
        // asks the user's question: does the download SERVE?
        const served = filesHits.filter(r => r.startsWith('200'));
        gate('G2.25 download: the REST plane actually SERVES (every /files hit 200 — a permanent 403 also passes G2.15)',
            filesHits.length > 0 && served.length === filesHits.length, JSON.stringify(filesHits));

        // G2.26 — the WRITE side of the same plane, end to end: an upload lands
        // on the MACHINE's disk. Same guard, same cookie jar; `multer` rejects
        // unauthenticated uploads BEFORE writing a temp file, so a 200 here
        // also means the bytes really moved.
        const uploadTarget = path.join(WORKSPACE, 'probe-upload.txt');
        fs.rmSync(uploadTarget, { force: true });
        let uploadStatus = 0;
        try {
            uploadStatus = await page.evaluate(async (uri) => {
                const fd = new FormData();
                fd.append('uri', uri); // the DESTINATION FILE (multer moves the temp file there)
                fd.append('file', new Blob(['probe-upload\n']), 'probe-upload.txt');
                const r = await fetch('/file-upload', { method: 'POST', body: fd });
                return r.status;
            }, `file://${uploadTarget}`);
        } catch (e) { console.log('[probe] upload error:', String(e.message).slice(0, 160)); }
        await wait(500);
        const landedBytes = fs.existsSync(uploadTarget) ? fs.readFileSync(uploadTarget, 'utf8') : undefined;
        gate('G2.26 upload: POST /file-upload writes the bytes to the machine\'s disk (200 + the file on disk)',
            uploadStatus === 200 && landedBytes === 'probe-upload\n',
            `status=${uploadStatus} onDisk=${landedBytes === undefined ? 'no' : JSON.stringify(landedBytes)}`);
        fs.rmSync(uploadTarget, { force: true });
        await page.keyboard.press('Escape');
        await wait(400);

    }

    // --- G2.16-G2.19: secondary window — stock DOM-host semantics (A-007
    //     relocated from the retired boundary-matrix). The stock secondary
    //     page is a script-less DOM host: no own js bundle, no own WS; the
    //     moved terminal still executes over the MAIN window's WS.
    {
        const PROOF_FILE = '/tmp/electrondemo-secondary-proof.txt';
        fs.rmSync(PROOF_FILE, { force: true });
        // a REAL terminal through the palette (the keybinding proved
        // unreliable on a page whose focus never entered the shell)
        await page.keyboard.press('Escape');
        await wait(300);
        await page.keyboard.press('F1');
        await until(() => page.evaluate(() => {
            const w = document.querySelector('.quick-input-widget');
            return Boolean(w && w.getBoundingClientRect().height > 0);
        }), UI_TIMEOUT_MS);
        await wait(400);
        await page.click('.quick-input-box input');
        await page.keyboard.press('Shift');
        await page.keyboard.type('Create New Terminal');
        const termCmd = await until(() => page.evaluate(() => {
            const rows = Array.from(document.querySelectorAll('.quick-input-widget .monaco-list-row'))
                .filter(r => r.getBoundingClientRect().height > 0);
            const row = rows.find(r => {
                const l = (r.querySelector('.label-name')?.textContent ?? '').trim();
                return l === 'Terminal: Create New Terminal';
            });
            if (!row) return false;
            row.click();
            return true;
        }), UI_TIMEOUT_MS, 500).catch(() => false);
        console.log(`[probe] palette 'Terminal: Create New Terminal' clicked: ${termCmd}`);
        await until(() => page.evaluate(() => Boolean(document.querySelector('.xterm'))), UI_TIMEOUT_MS, 200);
        await wait(4000); // pty + shell spawn settle
        const connectsCount = hostLog.flatMap(l => Array.from(l.matchAll(/creating connection for (\S+)/g))).length;
        // resolve the stock SecondaryWindowHandler + ApplicationShell from the
        // stock DI container and drive the stock public API (no user affordance)
        const moved = await page.evaluate(() => {
            const c = window.theia.container;
            let shellId, handlerId;
            for (const id of c._bindingDictionary._map.keys()) {
                if (typeof id !== 'function') continue;
                if (id.name === 'ApplicationShell') shellId = id;
                if (id.name === 'SecondaryWindowHandler') handlerId = id;
            }
            if (!shellId || !handlerId) return { error: 'binding not found' };
            const shell = c.get(shellId);
            const handler = c.get(handlerId);
            let term = null;
            for (const p of ['mainPanel', 'bottomPanel', 'leftPanel', 'rightPanel', 'topPanel']) {
                if (!shell[p]) continue;
                for (const w of shell[p].widgets()) {
                    if (w.node && w.node.querySelector('.xterm')) { term = w; break; }
                }
                if (term) break;
            }
            if (!term) return { error: 'no terminal widget in shell panels' };
            handler.moveWidgetToSecondaryWindow(term);
            // apparatus hook: the xterm instance for the moved widget, so a
            // later evaluate can drive its DATA OUTLET directly (the secPage
            // keyboard paths measured broken on electron — see the note below)
            (window).__movedTerm = term;
            return { ok: true, id: term.id, proto: Object.getOwnPropertyNames(Object.getPrototypeOf(term)).slice(0, 30) };
        });
        console.log(`[probe] move: ${JSON.stringify(moved)}`);
        let secOk = false, secLanded = false, secTyped = false, secNoWs = false, secNoBundle = false, echoOk = false;
        let secResources = [], secWsUrls = [];
        if (moved.ok) {
            try {
                // electron's window.open = a NEW BrowserWindow = a NEW CDP target
                const target = await until(() => browser.waitForTarget(t => /secondary-window/.test(t.url()), { timeout: 1000 }).catch(() => false), UI_TIMEOUT_MS, 300);
                const secPage = await target.page();
                const secCdp = await secPage.createCDPSession();
                await secCdp.send('Network.enable');
                secCdp.on('Network.webSocketCreated', (e) => secWsUrls.push(e.url));
                secLanded = await until(() => secPage.evaluate(() => Boolean(document.querySelector('#widget-host .xterm'))), UI_TIMEOUT_MS, 300);
                await wait(1500); // settle — any hypothetical own ui would dial here
                secResources = await secPage.evaluate(() => performance.getEntriesByType('resource').map(e => e.name));
                secNoBundle = secResources.some(n => n.includes('secondary-window.css')) && secResources.every(n => !/\.js(\?|$)/.test(n));
                // drive the MOVED terminal: click (xterm focuses its textarea in
                // its own document) then type the echo probe
                secTyped = await until(() => secPage.evaluate(() => {
                    const x = document.querySelector('#widget-host .xterm .xterm-screen');
                    if (!x) return false;
                    const r = x.getBoundingClientRect();
                    if (!r.width || !r.height) return false;
                    const ev = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
                    x.dispatchEvent(new MouseEvent('mousedown', ev));
                    x.dispatchEvent(new MouseEvent('mouseup', ev));
                    x.dispatchEvent(new MouseEvent('click', ev));
                    // belt-and-braces: xterm's own textarea must hold focus or
                    // the typed bytes never reach the pty (electron's window
                    // focus semantics differ from a plain browser popup)
                    const ta = document.querySelector('#widget-host .xterm textarea');
                    if (ta) ta.focus();
                    return Boolean(document.activeElement && document.activeElement.tagName === 'TEXTAREA');
                }), UI_TIMEOUT_MS, 400);
                // NOTE (apparatus honesty, measured twice): typing INTO the
                // secondary BrowserWindow fails on BOTH channels — CDP
                // keyboard (secPage.keyboard) and DOM-synthetic KeyboardEvent
                // pairs — the pty only ever receives a run of 'W's (electron
                // secPage input-path quirk; the own-browser matrix apparatus
                // had none of this). Final apparatus: fire the moved xterm's
                // DATA OUTLET from the MAIN page — onData is exactly where
                // keyboard input exits xterm toward the pty, so the asserted
                // chain (pty -> main WS -> runtime -> disk) is driven at its
                // first link.
                await page.evaluate((cmd) => {
                    // __movedTerm = Theia's TerminalWidget; the xterm instance
                    // hangs off .terminal, its data outlet at ._core._onData
                    const w = window.__movedTerm;
                    if (!w) throw new Error('moved term reference lost');
                    const xt = (w.getTerminal && w.getTerminal()) || w.terminal || w._terminal;
                    if (!xt || !xt._core) throw new Error('no xterm handle: proto=' + Object.getOwnPropertyNames(Object.getPrototypeOf(w)).join(','));
                    xt._core._onData.fire(cmd + '\n');
                }, `echo separate-secondary-proof > ${PROOF_FILE}`);
                await wait(3000);
                const xtermText = await secPage.evaluate(() =>
                    (document.querySelector('#widget-host .xterm')?.textContent || '').slice(0, 300)).catch(() => '');
                if (!fs.existsSync(PROOF_FILE)) {
                    console.log(`[probe] secondary xterm DOM: ${JSON.stringify(xtermText)}`);
                    console.log(`[probe] secondary activeElement: ${await secPage.evaluate(() =>
                        `${document.activeElement?.tagName}.${document.activeElement?.className}`).catch(() => '?')}`);
                }
                echoOk = fs.existsSync(PROOF_FILE) && fs.readFileSync(PROOF_FILE, 'utf8').trim() === 'separate-secondary-proof';
                const connectsNow = hostLog.flatMap(l => Array.from(l.matchAll(/creating connection for (\S+)/g))).length;
                secNoWs = secWsUrls.length === 0 && connectsNow === connectsCount;
                // screenshot must NEVER fail the phase (a headless electron
                // window screenshot can hang past protocolTimeout — evidence,
                // not a gate)
                await secPage.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-secondary.png') })
                    .catch((e) => console.log(`[probe] secondary screenshot skipped: ${String(e).slice(0, 80)}`));
                await secCdp.detach().catch(() => { /* gone */ });
                await secPage.close().catch(() => { /* gone */ });
                secOk = true;
            } catch (e) {
                console.log('[probe] secondary error:', String(e.message).slice(0, 160));
            }
        }
        console.log(`[probe] secondary: moved=${JSON.stringify(moved)} resources=${JSON.stringify(secResources)} ws=${JSON.stringify(secWsUrls)}`);
        gate('G2.16 secondary window (stock DOM host): page loads NO js bundle (css only — no own frontend)', secOk && secNoBundle, JSON.stringify(secResources));
        gate('G2.17 secondary window: moved terminal DOM lands in #widget-host (main-frontend-owned reparent)', Boolean(secLanded) && Boolean(secTyped), `landed=${Boolean(secLanded)} clicked=${Boolean(secTyped)}`);
        gate('G2.18 secondary window: NO own WS dial — traffic rides the main window\'s WS', secOk && secNoWs, `ws=${JSON.stringify(secWsUrls)}`);
        gate('G2.19 secondary window: moved terminal still executes over the main WS (echo artifact)', echoOk);
    }

    // --- E3/E4: the SESSION SWITCHER (the desktop product form). Both go
    //     through the list window's REAL affordance (a DOM row): the native
    //     Servers menu cannot be driven over CDP, the list can — which is also
    //     why THEIA_REMOTE_AUTO_SWITCH is no longer needed by this probe.
    //     The gates PIN the session first (through the same affordance), so
    //     they assert the switch semantics rather than the session the app
    //     happens to be in when they start.
    let sideUrlBeforeSwitch = null;
    {
        sideUrlBeforeSwitch = (await sidePage())?.url() ?? null;
        const pinned = await ensureSession('machine-a');
        page = await readyTheiaPage();
        await page.bringToFront().catch(() => {});
        if (!pinned) console.log('[probe] WARN could not pin the session to machine-a');

        // E3: a legit target → a NEW SESSION: a fresh document, a new dial to
        // that server, the highlight moves, and the workspace hash is machine-b's
        // (the retired reload() path carried machine-a's hash along and quietly
        // opened the WRONG machine's workspace).
        const ipcBeforeSwitch = hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length;
        await clickSidebar('machine-b');
        // the dial evidence is the IPC duplex face now (G2.24): a switch reloads
        // the page, so the OLD channel closes (renderer gone) and the new page
        // opens a new one — the TCP upgrade plane stays silent for the artifact.
        const dialed = await until(() => hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length > ipcBeforeSwitch
            && hostLog.some(l => /\[ipc-transport\] #\d+ open .*→ edge machine-b /.test(l)), 90_000, 500)
            .then(() => true).catch(() => false);
        const active = await sidebarActive();
        page = await readyTheiaPage();
        await page.bringToFront().catch(() => {});
        // the workspace hash is written AFTER the document is ready (Theia
        // resolves the workspace, then rewrites the URL) — sample it only once
        // it exists; the assertion judges WHICH machine's path it carries.
        const hash = await until(() => page.evaluate(() => {
            const h = location.hash;
            return h && h.length > 1 ? h : false;
        }), 60_000, 500).catch(() => '');
        const sideUrlAfterSwitch = (await sidePage())?.url() ?? null;
        // The application menu is process-global: the OLD document's menu must
        // be gone before the new one mounts (a stale File/Edit would address a
        // renderer that no longer exists), and the NEW document must rebuild it.
        // Host-driven clearing is the only option — the old renderer is dead by
        // then. Ordering is asserted, not just presence.
        const barLog = hostLog.filter(l => l.includes('[menubar]'));
        const clearedAt = barLog.findIndex(l => l.includes('[menubar] cleared'));
        const clearedLine = clearedAt >= 0 ? barLog[clearedAt] : '';
        const rebuilt = clearedAt >= 0 && barLog.slice(clearedAt + 1).some(l => /\d+ top-level \[/.test(l));
        // REAL ordering (host log): the switch's host-driven clear must precede
        // the new dial. The previous form searched for the dial line INSIDE
        // barLog (menubar lines only) — findIndex -1 <= clearedAt was
        // vacuously true; it asserted nothing.
        const switchClearAt = hostLog.findIndex(l => l.includes('[menubar] cleared (switch)'));
        const machineBDialAt = hostLog.findIndex(l => /\[ipc-transport\] #\d+ open .*→ edge machine-b /.test(l));
        const clearedFirst = switchClearAt >= 0 && machineBDialAt > switchClearAt;
        gate('E3 sidebar switch -> new session: new dial to machine-b + highlight moved + machine-b workspace hash + the app menu cleared then rebuilt',
            pinned && dialed && active.includes('machine-b') && hash.includes('separate-ws-machine-b') && !hash.includes('separate-ws-machine-a')
                && sideUrlAfterSwitch === sideUrlBeforeSwitch && clearedFirst && rebuilt,
            `pinned=${pinned} dialed=${dialed} active=${JSON.stringify(active)} hash=${hash.slice(-44)} sidebarNavigated=${sideUrlAfterSwitch !== sideUrlBeforeSwitch} menuCleared=${clearedFirst ? clearedLine.replace(/^.*\[menubar\]/, 'menubar') : 'NO'} menuRebuilt=${rebuilt}`);

        // E4: a brand-TAMPERED target → the switch is REFUSED and the session
        // stays put (never a half-switch: the relay still serves machine-b, no
        // new dial, highlight unchanged).
        const ipcBeforeRefusal = hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length;
        await clickSidebar('machine-c');
        await wait(4000);
        const refused = hostLog.some(l => l.includes('REFUSED switch to machine-c'));
        const noNewDial = hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length === ipcBeforeRefusal;
        const stateAfterRefusal = await sessionStateOf();
        const activeRefusal = await sidebarActive();
        gate('E4 switch brand mismatch (edge servercore != pair) -> REFUSED, session unchanged (no half-switch)',
            refused && noNewDial && stateAfterRefusal?.current === 'machine-b' && activeRefusal.includes('machine-b'),
            `refused=${refused} newDial=${!noNewDial} current=${stateAfterRefusal?.current} active=${JSON.stringify(activeRefusal)}`);

        // apparatus audit (see the click recorder): any click the probe did not
        // make is logged — a stray one would explain a session flip mid-gate.
        const stray = await (await sidePage())?.evaluate(() => (window.__sideClicks || []).filter(c => !c.probe)).catch(() => []);
        if (stray && stray.length) console.log(`[probe] STRANGE chrome clicks: ${JSON.stringify(stray)}`);
    }

    // --- E6: the OPEN verb (multi-window). A machine is a RESOURCE, a window is a
    //     VIEWER: `open` adds a viewer, `switch` retargets one. ONE MACHINE = ONE
    //     WINDOW (owner call 2026-12-17) — opening a machine that is already on
    //     screen FOCUSES that window instead of creating a duplicate view (two
    //     documents on one vhost origin share localStorage, so the workbench
    //     layout would flap between them). Driven through the same IPC verb the
    //     menu calls (`session:open`), not by clicking a native menu.
    {
        const liveTheia = async () => (await browser.pages()).filter(p => p.url().includes('.localhost'));
        const opened = () => hostLog.filter(l => l.includes('[theia] window 1440x900')).length;
        const closed = () => hostLog.filter(l => l.includes('[theia] window closed')).length;
        const dials = () => hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length;
        const ask = async (name) => (await sidePage()).evaluate(n => window.theiaSession.openInNewWindow(n), name);
        const mbUrl = page.url();
        const before = { pages: (await liveTheia()).length, opened: opened(), closed: closed(), dials: dials() };

        // (a) a WRONG PAIR never gets a window — the same brand gate a switch has
        const refusedReply = await ask('machine-c').catch(() => null);
        const refusedLogged = hostLog.some(l => l.includes('REFUSED open machine-c'));
        const noWindowForRefusal = (await liveTheia()).length === before.pages
            && opened() === before.opened && Boolean(refusedReply?.error);

        // (b) a machine THIS window already shows -> focus, never a second document
        const hereReply = await ask('machine-b').catch(() => null);
        await wait(1500);
        const noDupHere = (await liveTheia()).length === before.pages
            && opened() === before.opened && !hereReply?.error;

        // (c) a machine nobody shows -> a SECOND window with its OWN dial, while
        //     the first window's document is NOT reloaded (that is what a switch
        //     does; an open must leave it alone)
        const openReply = await ask('machine-a').catch(() => null);
        let second = null;
        try {
            await until(() => opened() === before.opened + 1, 90_000, 500);
            // the vhost uid is the operator's id = slug(host)-port (§1a naming,
            // reproduced as a literal: no import of the implementation)
            const ma = machineOf('machine-a');
            const aHost = `${ma.host.replace(/\./g, '-')}-${ma.port}.localhost`;
            second = await until(async () => (await liveTheia()).find(p => p.url().includes(aHost)) || false, 60_000, 500);
        } catch { /* the gate reports */ }
        const twoWindows = openReply?.opened === true && !openReply?.error
            && (await liveTheia()).length === before.pages + 1 && Boolean(second);
        // the new document dials on its OWN — after its boot, so this is a poll
        // (a window that never dials is a viewer of nothing)
        let ownDial = false;
        try { ownDial = Boolean(await until(() => dials() > before.dials, 60_000, 500)); } catch { ownDial = false; }
        // A-003 / R-022: a native menu's origin is resolved from the SENDER's own
        // window, not from a module-level "the" view. Two right-clicks — one in
        // the machine-b document still standing behind, one in the machine-a
        // window — must report two DIFFERENT window ids (the defect this replaces
        // reported the same one twice). Requires the tree up in BOTH windows.
        // the same recipe G2.21 uses (a synthetic `contextmenu` on the last tree
        // row): a real right-click needs a native gesture the CDP page can fake
        // only this way, and the host cannot tell the difference.
        const ctxOf = async (pg) => {
            const rows = await until(() => pg.evaluate(
                () => document.querySelectorAll('.theia-Tree .theia-TreeNode').length), 60_000, 500).catch(() => 0);
            if (!rows) return null;
            const beforeCtx = hostLog.filter(l => l.includes('[ctxmenu] #')).length;
            const dispatched = await pg.evaluate(() => {
                const all = [...document.querySelectorAll('.theia-Tree .theia-TreeNode')];
                const row = all[all.length - 1];
                if (!row) return false;
                const r = row.getBoundingClientRect();
                row.dispatchEvent(new MouseEvent('contextmenu', {
                    bubbles: true, cancelable: true, button: 2,
                    clientX: Math.round(r.left + 40), clientY: Math.round(r.top + 8),
                }));
                return true;
            }).catch(() => false);
            if (!dispatched) return null;
            const line = await until(() => {
                const got = hostLog.filter(l => l.includes('[ctxmenu] #'));
                return got.length > beforeCtx ? got[got.length - 1] : false;
            }, 15_000, 250).catch(() => false);
            const menuId = (hostLog.filter(l => l.includes('[ctxmenu] m')).pop()?.match(/\[ctxmenu\] (m\d+)/) ?? [])[1];
            if (menuId) await pg.evaluate(x => window.ipc.postMessage(`ctxmenu-close ${x}`), menuId).catch(() => {});
            return line ? (line.match(/\[ctxmenu\] #(\d+)/) ?? [])[1] ?? null : null;
        };
        let ctxSecond = null;
        try {
            ctxSecond = await ctxOf(second);
        } catch { /* the gate reports */ }
        // G2.21's right-click landed in the machine-b window; this one is in the
        // machine-a window. Two windows, two ids — or the origin is not per-sender.
        const ctxPerSender = Boolean(ctxWinId && ctxSecond && ctxWinId !== ctxSecond);
        const firstUntouched = !page.isClosed() && page.url() === mbUrl
            && await page.evaluate(() => document.body.classList.contains('theia-mod-offline') === false).catch(() => false);

        // (d) open the SAME machine again -> focus only (window count flat)
        const dupReply = await ask('machine-a').catch(() => null);
        await wait(1500);
        const noDupSecond = (await liveTheia()).length === before.pages + 1
            && opened() === before.opened + 1 && !dupReply?.error;

        // (e) closing the second window leaves the first serving (a viewer went
        //     away, the machine did not)
        let closedBack = false;
        try {
            // Close the second window through the HOST's own verb (`Close “X”
            // Window`, the same path the menu and the titlebar X take). Neither CDP
            // verb works: the page's `window.close()` is refused by Chromium for any
            // page with more than one navigation entry (the workbench has history —
            // a user gesture does not change that), and `Target.closeTarget`
            // destroys the document but leaves the window standing (measured
            // 2026-12-17, isolated experiments).
            await (await sidePage()).evaluate(n => window.theiaSession.closeWindow(n), 'machine-a');
            closedBack = Boolean(await until(() => closed() >= before.closed + 1, 30_000, 500))
                && Boolean(await until(async () => (await liveTheia()).length === before.pages, 30_000, 500));
        } catch { /* the gate reports */ }
        const firstStillServing = !page.isClosed()
            && await page.evaluate(() => Boolean(document.querySelector('.theia-ApplicationShell'))).catch(() => false);
        const backToOne = (await liveTheia()).length === before.pages;
        // The rest of the run keeps driving the machine-b document: re-resolve the
        // CDP handle if the window surgery above left it stale (a closed target
        // can stay listed for a moment).
        if (!firstStillServing || page.isClosed()) {
            const mbHost = new URL(mbUrl).host;
            const fresh = (await liveTheia()).find(p => p.url().includes(mbHost));
            if (fresh) { page = fresh; console.log(`[probe] E6: re-resolved the machine-b page (${mbHost})`); }
        }

        gate('E6 open verb (multi-window): a wrong pair gets NO window; a machine already on screen is FOCUSED (one machine = one window); a new machine opens a SECOND window with its OWN dial while the first document is untouched; the native menu resolves its origin from the SENDER (two windows = two window ids); closing it leaves the first window serving',
            noWindowForRefusal && refusedLogged && noDupHere && twoWindows && ownDial && firstUntouched
                && ctxPerSender && noDupSecond && closedBack && firstStillServing && backToOne,
            `refused=${refusedLogged}/${noWindowForRefusal} noDup=${noDupHere} two=${twoWindows} ownDial=${ownDial} firstUntouched=${firstUntouched} ctx=${ctxWinId}/${ctxSecond}${ctxPerSender ? '' : ' (SAME or missing)'} noDup2=${noDupSecond} closed=${closedBack} serving=${firstStillServing} backToOne=${backToOne} · windows ${before.pages}→${(await liveTheia()).length} open ${before.opened}→${opened()} closed ${before.closed}→${closed()} dial ${before.dials}→${dials()}`);
    }

    // --- E7: the LIST is the second entry to `open` (W3). The server list is
    //     host chrome, and it must not disagree with the menu: the plain click is
    //     "switch this window" (main turns it into a FOCUS when the machine is
    //     already on screen elsewhere), the modifier click is "open another
    //     window". The `windows` face of the pushed state is what tells the list
    //     which rows are already on screen — one machine, one window.
    {
        const liveTheia = async () => (await browser.pages()).filter(p => p.url().includes('.localhost'));
        const opened = () => hostLog.filter(l => l.includes('[theia] window 1440x900')).length;
        const closed = () => hostLog.filter(l => l.includes('[theia] window closed')).length;
        const side = await sidePage();
        const rowState = (name) => side.evaluate(n => {
            const row = document.querySelector(`.row[data-name="${n}"]`);
            return row ? { elsewhere: row.classList.contains('elsewhere'), active: row.classList.contains('active') } : null;
        }, name);
        const cmdClick = (name) => side.evaluate(n => {
            const row = document.querySelector(`.row[data-name="${n}"]`);
            if (!row) return false;
            row.dispatchEvent(new MouseEvent('click', { metaKey: true, bubbles: true }));
            return true;
        }, name);
        // same as E6: the HOST closes the window (a page cannot close itself)
        const closeWindow = (name) => side.evaluate(n => window.theiaSession.closeWindow(n), name);

        const before = { pages: (await liveTheia()).length, opened: opened(), closed: closed() };
        const st0 = await sessionStateOf();
        const face0 = Array.isArray(st0?.windows) && st0.windows.length === 1 && st0.windows[0] === 'machine-b'
            && (await rowState('machine-b'))?.active === true;

        // the modifier click = open: a SECOND window, and the row that stays
        // behind now says "another window shows this machine"
        let second = null;
        let opened2 = false;
        try {
            opened2 = await cmdClick('machine-a');
            await until(() => opened() === before.opened + 1, 90_000, 500);
            second = await until(async () => (await liveTheia()).find(p => p.url().includes('machine-a')) || false, 60_000, 500);
        } catch { /* the gate reports */ }
        const st1 = await sessionStateOf();
        // the rows repaint on the state PUSH: poll the DOM rather than sampling it
        let markOn = false;
        try { markOn = Boolean(await until(async () => (await rowState('machine-b'))?.elsewhere === true, 20_000, 300)); } catch { markOn = false; }
        const face1 = st1?.windows?.length === 2 && st1.windows.includes('machine-a') && st1.windows.includes('machine-b')
            && markOn;
        const served1 = (await liveTheia()).length === before.pages + 1 && Boolean(second);

        // closing it takes the mark away again (a viewer left, the machine stayed)
        let backToOne = false;
        try {
            await closeWindow('machine-a');
            backToOne = Boolean(await until(() => closed() >= before.closed + 1, 30_000, 500))
                && Boolean(await until(async () => (await liveTheia()).length === before.pages, 30_000, 500));
        } catch { /* the gate reports */ }
        const st2 = await sessionStateOf();
        let markOff = false;
        try {
            markOff = Boolean(await until(async () => {
                const b = await rowState('machine-b');
                const a = await rowState('machine-a');
                return b?.elsewhere === false && b?.active === true && a?.elsewhere === false;
            }, 20_000, 300));
        } catch { markOff = false; }
        const face2 = st2?.windows?.length === 1 && st2.windows[0] === 'machine-b' && markOff;

        gate('E7 the list is the second entry to open (one machine = one window): the pushed state carries which machines already have a window; a modifier click on a row opens a SECOND window and the row left behind marks "shown elsewhere"; closing it clears the mark — the plain click still switches (and main turns it into a focus)',
            face0 && opened2 && served1 && face1 && backToOne && face2,
            `face0=${face0} clicked=${opened2} served=${served1} face1=${face1} closed=${backToOne} face2=${face2} · windows ${before.pages}→${(await liveTheia()).length} open ${before.opened}→${opened()} closed ${before.closed}→${closed()}`);
    }

    // --- E8-E10: the page's window.open is the HOST's call (protocol §6a). The
    //     artifact has four call sites and every one is window.open; the host
    //     sees a URL and nothing else, because `{ external: true }` is an
    //     artifact-internal flag. So the verdict has to be readable from the URL
    //     alone, and all three outcomes are asserted from OUTSIDE (host log +
    //     CDP target count): external -> the OS browser; same-origin -> refused;
    //     EMPTY -> adopted, then its first navigation decides.
    {
        const live = async () => (await browser.pages()).filter(p => p.url().includes('.localhost'));
        const before = (await live()).length;
        const said = (needle) => hostLog.filter(l => l.includes('[external]') && l.includes(needle)).length > 0;

        // `userGesture: true`: a gesture-less window.open is a popup the renderer may
        // refuse on its own, before the host is asked anything.
        const cdp = await page.createCDPSession();
        const run = (expression) => cdp.send('Runtime.evaluate', { expression, userGesture: true });

        // (a) E8: an EXTERNAL url goes to the system browser, never to a window here
        await run(`window.open('https://example.com/theia-remote-probe')`);
        const handed = Boolean(await until(() => said('open in system browser — https://example.com/theia-remote-probe'), 15_000, 300));
        const suppressed = said('suppressed (THEIA_REMOTE_NO_OPEN_EXTERNAL=1)');
        await wait(800);
        const noStrayWindow = (await live()).length === before;
        gate('E8 an external url from the page is handed to the OS browser, not opened here (the host adjudicates window.open; the artifact only hands it over)',
            handed && suppressed && noStrayWindow,
            `handed=${handed} suppressed=${suppressed} noStray=${noStrayWindow} · windows ${before}→${(await live()).length}`);

        // (b) E9: same-origin = a second workbench on the same machine -> refused
        const own = await page.evaluate(() => location.origin);
        await run(`window.open(${JSON.stringify(`${own}/index.html`)})`);
        const refusedSame = Boolean(await until(() => said('denied a same-origin new window'), 15_000, 300));
        await wait(800);
        const stillOne = (await live()).length === before;
        gate('E9 a same-origin new window is REFUSED (one machine = one window): two documents on one vhost origin share localStorage, so the workbench layout would flap',
            refusedSame && stillOne,
            `refused=${refusedSame} stillOne=${stillOne} · windows ${before}→${(await live()).length}`);

        // (c) E10: an EMPTY open is adopted (xterm's terminal links do exactly
        //     this: window.open() with no arguments, then location.href). The
        //     handler never sees that url — the child's first navigation does.
        await run(`(function () { const w = window.open(); if (w) { w.location.href = 'https://example.org/terminal-link'; } })()`);
        const adopted = Boolean(await until(() => said('blank window — adopted'), 15_000, 300));
        const forwarded = Boolean(await until(() => said('open in system browser — https://example.org/terminal-link'), 15_000, 300));
        const cleanedUp = Boolean(await until(() => said('closing the adopted blank window (navigated)'), 15_000, 300));
        await wait(800);
        const noBlankLeft = (await live()).length === before;
        gate('E10 an empty window.open (the xterm terminal-link shape: open, then navigate the child) is ADOPTED, its first navigation is adjudicated like any other external url, and no stray window survives',
            adopted && forwarded && cleanedUp && noBlankLeft,
            `adopted=${adopted} forwarded=${forwarded} closed=${cleanedUp} noBlank=${noBlankLeft} · windows ${before}→${(await live()).length}`);
    }

    // --- G2.10-G2.12: runtime death -> THE EDGE EXITS (1:1 propagation) ->
    //     THE DEPLOYER restarts it -> offline cleared + RECONNECT refused ->
    //     brand-new INITIAL_CONNECT with the SAME page frontendId.
    //     Respawn is the DEPLOYER's duty (this probe supervises the fleet, the
    //     role examples/backend plays for the demo; the server deliberately
    //     has no restart policy). The killed runtime is the CURRENT session's
    //     (machine-b, after E3) — the rest of the fleet must be untouched.
    //     G2.10 (zero-bypass WS family, compensation for the retired
    //     relay-greenline probe) rides the SAME backend-death scenario. Since
    //     the IPC transport (G2.24) the reconnecting page must open ZERO
    //     websockets on its own stack — every dial is an IPC channel on the
    //     host duplex (dual capture kept: CDP + target-level websocket events;
    //     a location.reload() navigation would lose both on electron's
    //     connect-mode page — hence the reconnect capture).
    {
        const CURRENT = 'machine-b';
        const cur = machineOf(CURRENT);
        const wsUrls = [];
        const cdp = await page.createCDPSession();
        await cdp.send('Network.enable');
        cdp.on('Network.webSocketCreated', (e) => wsUrls.push(e.url));
        page.on('websocket', (ws) => wsUrls.push(ws.url()));
        // The runtime's raw stdio no longer reaches this process: the server
        // tees it to <dataDir>/<prefix>/logs/backend.console.log (the console
        // split). `creating connection for <id>` / `Reconnecting failed for <id>`
        // are BACKEND lines, so the accounting has to read that file too —
        // measured 2026-12-15: stdout-only made `id` undefined and G2.12 read as
        // refused=false sameId=false on a perfectly healthy reconnect.
        // ALL rotations, not just the live file: the server's death rotates
        // runtime.console.log, so the pre-kill "creating connection for <id>"
        // lands in an .old file while the post-restart one lands in the live
        // file. Reading only the live file counted 1 of 2 and made a perfectly
        // healthy same-id reconnect read as sameIdRecreated=false.
        const backendConsole = () => {
            const dir = path.join(EDGE_DATA_DIR, CURRENT, 'logs');
            try {
                return fs.readdirSync(dir)
                    .filter(f => f.startsWith('backend.console.log'))
                    .sort()
                    .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean));
            } catch { return []; }
        };
        const own = () => [...hostLog.filter(l => l.startsWith(`[${CURRENT}]`)), ...backendConsole()];
        const connectsIn = (log) => log.flatMap(l => Array.from(l.matchAll(/creating connection for (\S+)/g), m => m[1]));
        const before = connectsIn(own());
        // kill the BACKEND (the server's private UDS child) — the server must die
        // with it (exit-code 1:1 propagation), and only the operator brings it
        // back.
        spawnSync('pkill', ['-9', '-f', `${EDGE_ROOT}-${CURRENT}/lib/backend/main[.]js`]);
        let offlineSeen = false;
        try {
            offlineSeen = await until(() => page.evaluate(() =>
                document.body.classList.contains('theia-mod-offline')), 30_000, 400);
        } catch { /* never offline — the gate reports */ }
        await page.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-offline.png') });
        gate('G2.11 backend death -> body gains .theia-mod-offline (offlineTimeout 5s)', Boolean(offlineSeen));

        // the server exits with its child; the DEPLOYER (this probe) restarts it
        // on the SAME port with the SAME data dir.
        let edgeRestarted = false;
        try {
            edgeRestarted = await until(async () => {
                if (!own().some(l => l.includes('deployer restart'))) return false;
                if ((await edgePids(CURRENT)).length !== 1) return false;
                try {
                    const r = await fetch(`http://127.0.0.1:${cur.port}/brand`);
                    const brand = await r.json();
                    return brand.ready === true;
                } catch { return false; }
            }, 120_000, 700);
        } catch { /* restart failed — the gate reports */ }
        const edgeExited = own().some(l => /edge exited \(code=/.test(l));
        const othersUntouched = (await edgePids('machine-a')).length === 1 && (await edgePids('machine-c')).length === 1;
        console.log(`[probe] deployer restart: exited=${edgeExited} restarted=${Boolean(edgeRestarted)} othersUntouched=${othersUntouched}`);

        // then: offline clears, RECONNECT is refused (context gone), and the
        // page sends a brand-NEW INITIAL_CONNECT carrying the SAME page
        // frontendId (minted once per page).
        let backOnline = false;
        try {
            backOnline = await until(() => page.evaluate(() =>
                !document.body.classList.contains('theia-mod-offline')), 120_000, 500);
            await until(() => connectsIn(own()).length > before.length, 30_000, 1000);
        } catch { /* recovery failed — the gate reports */ }
        const id = before[0];
        const refused = id ? own().some(l => l.includes(`Reconnecting failed for ${id}`)) : false;
        const recreatedSameId = id ? own().filter(l => l.includes(`creating connection for ${id}`)).length >= 2 : false;
        console.log(`[probe] reconnect: id=${id} refused=${refused} sameIdRecreated=${recreatedSameId}`);
        gate('G2.12 backend death -> edge exits -> DEPLOYER restart -> offline cleared + RECONNECT refused -> new INITIAL_CONNECT (same frontendId)',
            Boolean(backOnline) && refused && recreatedSameId && edgeExited && Boolean(edgeRestarted) && othersUntouched,
            `backOnline=${backOnline} refused=${refused} sameId=${recreatedSameId} edgeExited=${edgeExited} restarted=${Boolean(edgeRestarted)} fleetIntact=${othersUntouched}`);

        // G2.10, REWRITTEN for the IPC transport (owner call 2026-12-16: the
        // artifact's WS rides the host byte duplex — theia-preload declares
        // it, packages/access consumes it): the reconnecting page opens ZERO
        // websockets on its own network stack (the reconnect dials are IPC
        // channels, invisible to CDP), and every dial IS accounted for on the
        // duplex face. Any page WS would now be a bypass around the shell.
        const host = new URL(page.url()).host;
        console.log(`[probe] page WS created while reconnecting: ${JSON.stringify(wsUrls)} (page host ${host})`);
        const ipcOpensSoFar = hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length;
        gate('G2.10 WS family: the reconnecting page opens ZERO websockets — the RPC plane rides the host IPC duplex (zero bypass)',
            wsUrls.length === 0 && ipcOpensSoFar > 0,
            `pageWs=${JSON.stringify(wsUrls)} ipcOpens=${ipcOpensSoFar}`);
        await cdp.detach().catch(() => { /* gone */ });

        // G2.24 — the RPC plane's transport face (owner call 2026-12-16,
        // "theia 的 websocket 改成 electron 的 ipc"; spike-verified the same
        // day, Action-ized here): the artifact's socket.io dial rides the
        // preload-declared byte duplex (packages/access
        // ipc-connection-source.ts consumes window.__theiaHostTransport) and
        // the main process relays bytes to the server with the Bearer injected
        // at the head rewrite (theia/ipc-transport.ts). The whole run must
        // show ZERO TCP ws upgrades for the artifact — the TCP plane is the
        // fallback for un-preloaded pages and must stay silent here — and the
        // duplex channels must open AND close with byte accounting.
        {
            const ipcOpens = hostLog.filter(l => l.includes('[ipc-transport] #') && l.includes(' open ')).length;
            const ipcClosedWithBytes = hostLog.filter(l => /\[ipc-transport\] #\d+ closed \([^)]*; ↑\d+ ↓\d+ bytes\)/.test(l)).length;
            const tcpWsOpens = hostLog.filter(l => l.includes('ws open')).length;
            // Mile B ticket ⑤: the 7777 TCP listener is RETIRED — a connect
            // must be REFUSED (the pane's origin is the per-machine
            // `<uid>.localhost` vhost served by the session interception).
            const port7777Refused = await new Promise(resolve => {
                const sock = net.connect({ host: '127.0.0.1', port: 7777 });
                sock.setTimeout(1500, () => { sock.destroy(); resolve(false); });
                sock.on('error', e => resolve(e.code === 'ECONNREFUSED'));
                sock.on('connect', () => { sock.destroy(); resolve(false); });
            });
            gate('G2.24 RPC plane rides the host IPC duplex: channels opened + closed with byte accounting, ZERO TCP ws upgrades — the 7777 TCP listener RETIRED (connection refused)',
                ipcOpens > 0 && ipcClosedWithBytes > 0 && tcpWsOpens === 0 && port7777Refused,
                `ipcOpens=${ipcOpens} ipcClosedWithBytes=${ipcClosedWithBytes} tcpWsOpens=${tcpWsOpens} port7777=${port7777Refused ? 'refused' : 'LISTENING'}`);
        }
    }

    // G3: lifecycle — the shell does NOT own the remote (§9 / connect-never-spawn).
    // SIGTERM to the app must exit cleanly AND leave the FLEET RUNNING: the
    // edges were started by the operator (this probe), not by the shell, so a
    // desktop app that killed them would be managing somebody else's lifecycle.
    // (The retired gate asserted the opposite — "SIGTERM disposes the runtime" —
    // which encoded the spawn-era contract and no longer describes anything.)
    let g3Exited = false, g3RemoteSurvives = false;
    try {
        const exitDone = new Promise(resolve => electron.on('exit', code => resolve(code)));
        // GROUP signal: xvfb-run swallows plain SIGTERM (it dies, electron gets
        // orphaned) — the group kill reaches the electron main.
        process.kill(-electron.pid, 'SIGTERM');
        const code = await Promise.race([exitDone, wait(30_000).then(() => 'timeout')]);
        g3Exited = code !== 'timeout';
        // NOT gated on code===0: Chromium's teardown under an open window reports
        // 0 or 1 depending on where the quit lands (measured both ways on
        // macOS). What the demo owes is TERMINATION without a hang; the
        // ownership property is G3.2.
        gate('G3.1 SIGTERM -> electron app terminates (group signal reaches the main, no timeout)', g3Exited, `exit=${code}`);
        await wait(2500); // give any (wrong) teardown a chance to happen
        const alive = await fleetPids();
        g3RemoteSurvives = alive.length === machines.length * 2;
        gate('G3.2 the remote SURVIVES the app (connect-never-spawn): every edge + its backend still up',
            g3RemoteSurvives, `alive=${alive.length} expected=${machines.length * 2}`);
    } catch (e) {
        console.log('[probe] G3 error:', String(e.message).slice(0, 160));
        gate('G3.1 SIGTERM -> electron app terminates (group signal reaches the main, no timeout)', false, String(e.message).slice(0, 120));
        gate('G3.2 the remote SURVIVES the app (connect-never-spawn): every edge + its backend still up', false);
    }
    electron = null;
    if (browser) { try { browser.disconnect(); } catch { /* gone */ } browser = null; }

    // --- G4: the SLIM shell face (2026-12-16, §9 裁定 1: a shell never runs
    //     a runtime, so its dist carries only its consumption face). Two
    //     gates: the shape (no runtime/install tar — those are the operator's
    //     artifact-source face) and the one rejection face that remains
    //     (ui tar integrity; platform/backend-tamper retired with the
    //     consumption they tested).
    {
        const allowed = new Set(['manifest.json', 'ui.tgz']);
        const present = fs.readdirSync(DIST).filter(f => !f.startsWith('.'));
        const fat = present.filter(f => !allowed.has(f));
        gate('G4.1 shell dist = the consumption face only (manifest.json + ui.tgz; backend/install tars live in the ARTIFACT SOURCE for the deployer; no default-backends.json — no shipped fleet)',
            fat.length === 0, fat.length === 0 ? `present=[${present.join(', ')}]` : `fat present: ${fat.join(', ')}`);
    }
    const appendByte = (f) => {
        const original = fs.readFileSync(f);
        fs.appendFileSync(f, '\n');
        return () => fs.writeFileSync(f, original);
    };
    await rejectGate(
        'G4.2 frontend tar integrity (byte tampered) — pre-serve',
        () => appendByte(path.join(DIST, JSON.parse(fs.readFileSync(PAIR_JSON, 'utf8')).ui.tar)),
        'integrity',
    );

    // --- E2: boot brand mismatch against a REAL server of a different pair ------
    // machine-c's server is alive and answering /brand with an `servercore` that is
    // not this pair's. The consumer must refuse BEFORE listening (zero window, zero
    // socket). (The server serves the lie happily: brand is a pairing SIGNAL,
    // refusing it is the shell's duty.)
    {
        const c = machineOf('machine-c');
        fs.writeFileSync(WRONG_MANIFEST_FILE, JSON.stringify({
            machines: [{ prefix: c.prefix, host: c.host, port: c.port, token: c.token }],
        }, null, 2));
        const { code, err } = await runElectronOnce({ __seedFrom: WRONG_MANIFEST_FILE, THEIA_REMOTE_EDGE: c.prefix });
        const refused = code !== 0 && /REFUSED \[boot\]/.test(err);
        const beforeServe = !err.includes('[vhost] http interception registered');
        gate('E2 boot brand mismatch (edge servercore != pair) -> REFUSED before serving (zero window/socket)',
            refused && beforeServe,
            `exit=${code} refused=${refused}${beforeServe ? ' pre-serve' : ' SERVED (late reject!)'}`);
        // A refusal that only says "mismatch" makes the operator guess which
        // build to move. The prescription names both sides and says what can be
        // done — and the remedy has to be the TRUE one: this server needs a
        // different ui artifact, not a different host.
        const hasEdgeLine = /\[electron-host\]\s+edge code \S+ · deps \S+ · servercore \S+/.test(err);
        const hasHostLine = /\[electron-host\]\s+host code \S+ · deps \S+ · servercore \S+/.test(err);
        const hasRemedy = /→ this edge needs a different frontend artifact than the one this host ships/.test(err);
        gate('E2b the refusal is a prescription: both sides printed, the differing key named, and the remedy says the edge needs a different frontend artifact',
            hasEdgeLine && hasHostLine && /differs servercore/.test(err) && hasRemedy,
            `edge=${hasEdgeLine} host=${hasHostLine} remedy=${hasRemedy}`);
    }


    // --- A5: the three-key decision, against a REAL server -------------------
    // A-5 is three sentences, not one — which is why the decision returns a
    // KIND instead of a boolean:
    //   same deps/servercore, different code → wide pairing: a window OPENS
    //   servercore differs (machine-c)        → hard refusal (E2/E2b above)
    //   deps differ                         → "this host does not ship it"
    //   keys absent (old tar)               → cannot be judged = refused
    // machine-d is re-armed between the cases. The brand is read once per
    // launch, so a restart is enough — and it is also the point: no cached
    // verdict may survive into the next decision.
    {
        const d = machineOf('machine-d');
        const A5_MANIFEST_FILE = `/tmp/ed-backends-a5-${process.pid}.json`;
        fs.writeFileSync(A5_MANIFEST_FILE, JSON.stringify({
            machines: [{ prefix: d.prefix, host: d.host, port: d.port, token: d.token }],
        }, null, 2));
        const yamlOf = () => path.join(`${EDGE_ROOT}-${d.prefix}`, 'config', 'server.yaml');
        /** Rewrite the server's stamp and let the DEPLOYER bring it back (the
         *  probe's restart watcher, same port, same data dir — a new port would
         *  be a different machine to the manifest). */
        const rearm = async (mutate) => {
            const exited = new Promise(res => d.child.once('exit', res));
            d.child.kill('SIGTERM');
            await exited;
            fs.writeFileSync(yamlOf(), mutate(fs.readFileSync(yamlOf(), 'utf8')));
            await waitBrandReady(d);
        };
        // A5a — wide pairing: the codes differ, the two keys do not.
        {
            const profile = `/tmp/ed-a5-wide-${process.pid}`;
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before A5a'); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix }, profile);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900')), 90_000).catch(() => false);
            const line = hostLog.slice(mark).find(l => l.includes('brand ok')) || '(none)';
            // A1 — the inventory OWNS the cache. The probe is the operator's
            // hand here, so the app's own cache is visible from outside: one
            // slot per code, keyed by the code, self-describing (the manifest
            // rides in the slot so a fetched slot and a bundled slot are the
            // same shape), and the pre-inventory flat `ui-<code>` gone.
            const cacheDir = path.join(profile, 'cache');
            const fronts = fs.existsSync(path.join(cacheDir, 'frontends')) ? fs.readdirSync(path.join(cacheDir, 'frontends')) : [];
            const slotOk = fronts.length === 1
                && fs.existsSync(path.join(cacheDir, 'frontends', fronts[0], 'ui', 'index.html'))
                && fs.existsSync(path.join(cacheDir, 'frontends', fronts[0], 'manifest.json'))
                && /^b\d+-[0-9a-f]{12}$/.test(fronts[0]);
            const legacyGone = fs.readdirSync(cacheDir).every(n => !n.startsWith('frontend-'));
            gate('A1 the frontend inventory owns the cache: one slot per code at cache/frontends/<code>/{frontend/,manifest.json}, the legacy flat frontend-<code> gone',
                slotOk && legacyGone, `slots=${fronts.length} slot=${fronts[0] ?? '-'} legacyGone=${legacyGone}`);
            // the GROUP signal (xvfb-run swallows a plain SIGTERM) — same idiom
            // as G3.1, without touching the fleet this probe owns
            const done = new Promise(resolve => electron.once('exit', resolve));
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await Promise.race([done, wait(30_000)]);
            gate('A5a wide pairing: an edge whose code differs but whose deps/servercore match OPENS a window (served the bundled frontend, the code never compared)',
                opened && /≠ pair .*wide pairing/.test(line) && /serving b\d+-/.test(line), line);
        }
        // A5b — the shell's surface agrees, the artifact is missing. That is NOT
        // an incompatibility: the operator must not be told to move a host that
        // is already the right build.
        {
            await rearm(y => y.replace(/^deps: .*$/m, 'deps: b2-probe-other-deps'));
            const { code, err } = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix });
            const namesIt = /needs a frontend this host does not ship/.test(err) && /deps b2-probe-other-deps ≠ pair b\d+-/.test(err);
            gate('A5b deps differ -> refused as "this host does not ship that frontend", not as an unreachable / unjudgeable edge',
                code !== 0 && namesIt, `exit=${code} namesIt=${namesIt}`);
        }
        // A5c — a v3 tar (no keys at all). The rule is "the presence of the keys
        // decides": missing keys are REFUSED, never defaulted to compatible.
        {
            await rearm(y => y.replace(/^(deps|servercore): .*\n/gm, ''));
            const { code, err } = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix });
            const namesIt = /no deps\/servercore — an old install tar/.test(err);
            gate('A5c an edge with no identity keys (old tar) is refused — presence decides, nothing is defaulted',
                code !== 0 && namesIt, `exit=${code} namesIt=${namesIt}`);
        }

        // --- A2/A3/A6: the FETCH path, against a release MIRROR on disk -----
        // Production derives the source from `package.json.repository`
        // (github.com/<owner>/<repo>/releases/download). A gate must not depend
        // on GitHub being up, so the mirror is a directory laid out exactly like
        // a release — same asset names, same manifest.json, same sha256 — reached
        // through THEIA_REMOTE_PAIR_SOURCE. What is asserted is the FETCHER;
        // the derivation is asserted by check-release-graph (A8).
        const dist = path.join(HOST_DIR, 'dist');
        const mirror = `/tmp/ed-mirror-${process.pid}`;
        const CODE2 = 'b2-5eed5eed5eed';
        // The fetched artifact must be one the BUNDLED ui cannot stand in
        // for, or wide pairing serves the bundled tree and no fetch happens
        // (measured: that is exactly what the first version of A2 did). So the
        // fixture's server reports a DIFFERENT deps/servercore, and the mirror
        // carries a ui stamped with those keys. The BYTES are the shipped
        // ones (a second real build would cost a full Theia rebuild); what these
        // gates measure is the decision and the fetch mechanics, and the bytes
        // are checked by sha256 (A3).
        const DEPS2 = 'b2-222222222222';
        const EDGECORE2 = 'b2-333333333333';
        const ship = JSON.parse(fs.readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
        const mirrorSlot = () => path.join(mirror, CODE2);
        /** Lay out the mirror: the REAL ui tar under a code this host does
         *  not ship, with the two keys left alone (so the decision is
         *  `acquire`, not `refuse`). `mutate` edits the manifest afterwards. */
        const writeMirror = (mutate) => {
            fs.rmSync(mirror, { recursive: true, force: true });
            fs.mkdirSync(mirrorSlot(), { recursive: true });
            fs.copyFileSync(path.join(dist, ship.ui.tar), path.join(mirrorSlot(), ship.ui.tar));
            const pair = { ...ship, identity: { ...ship.identity, code: CODE2, deps: DEPS2, servercore: EDGECORE2 } };
            mutate?.(pair, path.join(mirrorSlot(), ship.ui.tar));
            fs.writeFileSync(path.join(mirrorSlot(), 'manifest.json'), JSON.stringify(pair, null, 2));
        };
        /** The consent the user would have given (Q-2 records it; the probe is
         *  playing the person who already said yes — a native dialog cannot be
         *  driven, and the dialog is not what these gates measure). */
        const consentProfile = (name, base = `file://${mirror}`) => {
            const dir = `/tmp/ed-${name}-${process.pid}`;
            fs.rmSync(dir, { recursive: true, force: true });
            fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'cache', 'acquire-state.json'), JSON.stringify({
                version: 1,
                sources: { [base]: { acceptedAt: new Date().toISOString(), declined: false } },
            }, null, 2));
            return dir;
        };
        // A2 — end to end: not shipped, not cached, three keys agree, source
        // reachable and approved ⇒ fetch + verify + assemble + OPEN A WINDOW.
        {
            writeMirror();
            // RESTORE the three keys as well: A5c stripped them from this same
            // server, and a fixture that "forgot" them would measure the v3
            // refusal instead of the fetch path.
            await rearm(y => y
                .replace(/^(deps|servercore|code): .*\n/gm, '')
                .replace(/^identityVersion: .*$/m, line => `${line}\ndeps: ${DEPS2}\nservercore: ${EDGECORE2}\ncode: ${CODE2}`));
            const profile = consentProfile('a2');
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before A2'); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, profile);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900')), 150_000).catch(() => false);
            // WAIT for the static face, do not race it: the window line is logged
            // before the pane's first request, so reading the log right after it
            // measures the probe's timing, not the host's serving.
            const served = await until(() => hostLog.slice(mark).some(l => l.includes('[vhost] static (index)')), 90_000).catch(() => false);
            const fetched = hostLog.slice(mark).find(l => l.includes('[acquire] ok')) || '(none)';
            const brandLine = hostLog.slice(mark).find(l => l.includes('brand ok')) || '(none)';
            const slot = path.join(profile, 'cache', 'frontends', CODE2);
            const slotOk = fs.existsSync(path.join(slot, 'ui', 'index.html')) && fs.existsSync(path.join(slot, ship.ui.tar));
            const done = new Promise(resolve => electron.once('exit', resolve));
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await Promise.race([done, wait(30_000)]);
            gate('A2 a frontend this host does not ship is FETCHED, verified, assembled and served — the window opens on the edge\'s code',
                opened && served && slotOk && fetched.includes(CODE2) && brandLine.includes(CODE2),
                `opened=${opened} served=${served} slot=${slotOk} fetch="${fetched.slice(0, 60)}" brand="${brandLine.slice(-60)}"`);
        }
        // A2b — the RESTART, with the source DELETED. This is the difference
        // between "fetched" and "fetched until the next restart": discovery puts
        // the slot back in the inventory (after re-verifying the archive in it)
        // before the prune runs, so a cache slot serves with no network at all.
        {
            fs.rmSync(mirror, { recursive: true, force: true }); // no source to fetch from
            const profile = `/tmp/ed-a2-${process.pid}`; // the SAME profile A2 filled
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before A2b'); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, profile);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900')), 150_000).catch(() => false);
            const discovered = hostLog.slice(mark).some(l => l.includes(`[inventory] ${CODE2}`));
            const noFetch = !hostLog.slice(mark).some(l => l.includes('[acquire]'));
            const served = await until(() => hostLog.slice(mark).some(l => l.includes('[vhost] static (index)')), 90_000).catch(() => false);
            const done = new Promise(resolve => electron.once('exit', resolve));
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await Promise.race([done, wait(30_000)]);
            gate('A2b a fetched frontend survives a restart with the SOURCE DELETED: the cache slot is discovered (archive re-verified), never pruned, and serves with zero network',
                opened && served && discovered && noFetch,
                `opened=${opened} served=${served} discovered=${discovered} noFetch=${noFetch}`);
        }
        // --- A4: the TWO-LAYER cache (archive stays, tree is disposable) ----
        // All three cases run on the cache A2/A2b built: CODE2 was fetched (its
        // slot holds manifest.json + ui.tgz + frontend/), the source is gone.
        // The policy is a KEEP-SET (bundled ∪ the codes the CONFIGURED machines
        // report ∪ what this run served) and an UNPACK-SET (bundled ∪ the codes a
        // window is on right now) — so an idle code costs 37.6 MB of disk instead
        // of 250 MB, and a used one is restored locally.
        const code1 = ship.identity.code;
        const cacheOf = (profile) => path.join(profile, 'cache', 'frontends');
        const bothManifest = `/tmp/ed-backends-both-${process.pid}.json`;
        const a = machineOf('machine-a');
        const both = (file) => fs.writeFileSync(file, JSON.stringify({
            machines: [
                { prefix: a.prefix, host: a.host, port: a.port, token: a.token },
                { prefix: d.prefix, host: d.host, port: d.port, token: d.token },
            ],
        }, null, 2));
        // A4a — a code the config still names, but no window is on it: the tree
        // goes, the archive stays.
        {
            both(bothManifest);
            const profile = `/tmp/ed-a2-${process.pid}`;
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before A4a'); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: bothManifest, THEIA_REMOTE_EDGE: a.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, profile);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900')), 150_000).catch(() => false);
            const done = new Promise(resolve => electron.once('exit', resolve));
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await Promise.race([done, wait(30_000)]);
            const slot2 = path.join(cacheOf(profile), CODE2);
            const treeGone = !fs.existsSync(path.join(slot2, 'ui'));
            const archiveKept = fs.existsSync(path.join(slot2, ship.ui.tar)) && fs.existsSync(path.join(slot2, 'manifest.json'));
            const bundledTree = fs.existsSync(path.join(cacheOf(profile), code1, 'ui', 'index.html'));
            const logged = hostLog.slice(mark).some(l => l.includes('[cache] archive only (tree dropped)'));
            gate('A4a an idle but still-configured code loses its unpacked tree (213 MB) and keeps its archive (37.6 MB) — the bundled tree is untouched',
                opened && treeGone && archiveKept && bundledTree && logged,
                `opened=${opened} treeGone=${treeGone} archiveKept=${archiveKept} bundledTree=${bundledTree} logged=${logged}`);
        }
        // A4c — the tree comes back LOCALLY: the source is deleted, the slot has
        // its archive, and opening that machine re-unpacks it. Both trees now
        // exist at once (two machines, two codes).
        {
            const profile = `/tmp/ed-a2-${process.pid}`;
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before A4c'); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: bothManifest, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, profile);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900')), 150_000).catch(() => false);
            const served = await until(() => hostLog.slice(mark).some(l => l.includes('[vhost] static (index)')), 90_000).catch(() => false);
            const restored = hostLog.slice(mark).some(l => l.includes(`[cache] ${CODE2} unpacked from its archive (no network)`));
            const noFetch = !hostLog.slice(mark).some(l => l.includes('[acquire]'));
            const done = new Promise(resolve => electron.once('exit', resolve));
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await Promise.race([done, wait(30_000)]);
            const bothTrees = fs.existsSync(path.join(cacheOf(profile), CODE2, 'ui', 'index.html'))
                && fs.existsSync(path.join(cacheOf(profile), code1, 'ui', 'index.html'));
            gate('A4c a pruned tree is restored from its own archive with ZERO network, and two codes\' trees coexist while both machines have windows',
                opened && served && restored && noFetch && bothTrees,
                `opened=${opened} served=${served} restored=${restored} noFetch=${noFetch} bothTrees=${bothTrees}`);
        }
        // A4b — a machine that leaves the CONFIG takes its unique code's whole
        // slot with it; the code still in use is untouched.
        {
            const onlyA = `/tmp/ed-backends-onlya-${process.pid}.json`;
            fs.writeFileSync(onlyA, JSON.stringify({
                machines: [{ prefix: a.prefix, host: a.host, port: a.port, token: a.token }],
            }, null, 2));
            const profile = `/tmp/ed-a2-${process.pid}`;
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before A4b'); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: onlyA, THEIA_REMOTE_EDGE: a.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, profile);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900')), 150_000).catch(() => false);
            const dropped = await until(() => hostLog.slice(mark).some(l => l.includes(`[cache] dropped ${CODE2}`)), 20_000).catch(() => false);
            const done = new Promise(resolve => electron.once('exit', resolve));
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await Promise.race([done, wait(30_000)]);
            const gone = !fs.existsSync(path.join(cacheOf(profile), CODE2));
            const kept = fs.existsSync(path.join(cacheOf(profile), code1, 'ui', 'index.html'));
            gate('A4b a machine removed from the config takes its code\'s whole slot with it; the code still in use is untouched',
                opened && dropped && gone && kept, `opened=${opened} dropped=${dropped} slotGone=${gone} kept=${kept}`);
        }

        // A8 — consent (Q-2) is a PRECONDITION, not a formality. The source is
        // REACHABLE in both cases, so the only variable is the recorded answer:
        // nothing about these two runs can be blamed on the network.
        {
            writeMirror();
            const fresh = `/tmp/ed-a8a-${process.pid}`;
            fs.rmSync(fresh, { recursive: true, force: true });
            // A host that does NOT refuse never exits, and `runElectronOnce`
            // treats that as a fixture failure. Here "no refusal" IS the finding,
            // so a throw becomes a red gate instead of a probe abort.
            const noRefusal = { code: -1, err: '' };
            const a = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, fresh).catch(() => noRefusal);
            const unasked = /\[acquire\] not fetched — no-consent/.test(a.err) && /REFUSED \[boot\]/.test(a.err);
            const downloaded = fs.existsSync(path.join(fresh, 'cache', 'incoming', CODE2))
                || fs.existsSync(path.join(fresh, 'cache', 'frontends', CODE2));
            const dec = consentProfile('a8b');
            fs.writeFileSync(path.join(dec, 'cache', 'acquire-state.json'), JSON.stringify({
                version: 1,
                sources: { [`file://${mirror}`]: { acceptedAt: new Date().toISOString(), declined: true } },
            }, null, 2));
            const b = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, dec).catch(() => noRefusal);
            const said = /was declined — the host will not ask again for this source/.test(b.err) && /REFUSED \[boot\]/.test(b.err);
            const downloaded2 = fs.existsSync(path.join(dec, 'cache', 'frontends', CODE2));
            gate('A8 consent is a precondition, not a formality: without an approval nothing is downloaded, and a DECLINED source is refused without asking again — both against a REACHABLE source, so only the answer differs',
                a.code !== 0 && unasked && !downloaded && b.code !== 0 && said && !downloaded2,
                `unasked=${unasked} downloaded=${downloaded} declined=${said} downloaded2=${downloaded2}`);
        }

        // A3 — the bytes are checked: a tampered archive is refused, and no
        // half-assembled slot is left behind.
        {
            writeMirror((_pair, tarPath) => { fs.appendFileSync(tarPath, 'tampered'); });
            const profile = consentProfile('a3');
            const { code, err } = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}` }, profile);
            const said = /\[acquire\] not fetched — integrity/.test(err);
            const noSlot = !fs.existsSync(path.join(profile, 'cache', 'frontends', CODE2, 'ui'));
            const noIncoming = !fs.existsSync(path.join(profile, 'cache', 'incoming', CODE2));
            gate('A3 integrity is not bypassable: a tampered ui.tgz is refused (integrity, not manifest) with NO half-assembled slot and no leftover incoming dir',
                code !== 0 && said && noSlot && noIncoming, `exit=${code} said=${said} noSlot=${noSlot} noIncoming=${noIncoming}`);
        }
        // A6 — the failure surface is a prescription, not a crash, and the
        // fetch has an off switch (R-6.3): an unreachable source and
        // THEIA_REMOTE_ACQUIRE=off both end in the SAME refusal the host gave
        // before the fetch path existed.
        {
            writeMirror();
            const gone = `/tmp/ed-mirror-gone-${process.pid}`;
            fs.rmSync(gone, { recursive: true, force: true });
            // consent is PER SOURCE (Q-2): approving the mirror says nothing about
            // another base, so the unreachable case approves ITS base and fails on
            // reachability alone — one variable per gate.
            const a = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${gone}` }, consentProfile('a6a', `file://${gone}`));
            const unreachable = /\[acquire\] not fetched — unreachable/.test(a.err) && /REFUSED \[boot\]/.test(a.err);
            const b = await runElectronOnce({ __seedFrom: A5_MANIFEST_FILE, THEIA_REMOTE_EDGE: d.prefix, THEIA_REMOTE_PAIR_SOURCE: `file://${mirror}`, THEIA_REMOTE_ACQUIRE: 'off' }, consentProfile('a6b'));
            const offSaid = /\[acquire\] not fetched — off/.test(b.err) && /REFUSED \[boot\]/.test(b.err);
            const noFetchWhenOff = !fs.existsSync(path.join(`/tmp/ed-a6b-${process.pid}`, 'cache', 'frontends', CODE2));
            gate('A6 an unreachable source and THEIA_REMOTE_ACQUIRE=off both end in the SAME refusal (prescription, no crash, nothing written)',
                a.code !== 0 && unreachable && b.code !== 0 && offSaid && noFetchWhenOff,
                `unreachable=${unreachable} off=${offSaid} nothingWritten=${noFetchWhenOff}`);
        }
        fs.rmSync(mirror, { recursive: true, force: true });
    }

    // --- Part A G5: the shared schema's field layer on the REAL shell -------
    // (Action electron-config-line Part A; probe-written manifests — the id
    //  rule below is the same 3 lines the shells carry, reproduced as a
    //  LITERAL per the independence rule, never imported.)
    {
        const a = machineOf('machine-a');
        const b = machineOf('machine-b');

        /** Boot the shell once against a fixture manifest, wait for the
         *  listening line, then kill (the app boots fine — these fixtures
         *  have a valid machine; the assertion face is the BOOT LOG's skip
         *  lines, so no CDP is needed). */
        const bootLog = (env, profile = `${PROFILE_DIR}-g5`) => new Promise((resolve, reject) => {
            const { cmd, args } = electronCommand();
            const child = spawn(cmd, [...args, '--no-sandbox', ...ANTI_THROTTLE, `--user-data-dir=${profile}`, HOST_DIR], {
                stdio: ['ignore', 'pipe', 'pipe'], detached: true,
                env: materializeProfile(profile, { ...process.env, __seedFrom: MANIFEST_FILE, ...env }),
            });
            bootChildren.add(child);
            child.on('exit', () => bootChildren.delete(child));
            let out = '';
            const feed = (stream) => stream.setEncoding('utf8').on('data', (d) => {
                out += d;
                for (const line of String(d).split('\n')) { if (line.trim()) { hostLog.push(line); console.log('[g5host]', line); } }
            });
            feed(child.stdout); feed(child.stderr);
            const timer = setTimeout(() => {
                try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
                reject(new Error('bootLog: never saw "[vhost] http interception registered" (45s)'));
            }, 45_000);
            (function poll() {
                // BOTH lines, not just the first: the vhost line lands one line
                // BEFORE `<n> target(s) registered`, and this helper used to
                // resolve on the former — so a gate asserting the latter lost a
                // millisecond-level race and went red on a run where the boot
                // was perfect (measured 2026-12-22 under a mutation). A helper
                // that returns a PARTIAL boot log makes every caller flaky.
                if (out.includes('[vhost] http interception registered') && /\d+ target\(s\) registered/.test(out)) {
                    clearTimeout(timer);
                    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
                    resolve(out);
                } else { setTimeout(poll, 250); }
            })();
        });

        // G5.2 — the validation face: 6 loud, NAMED skips and the valid
        // machine still boots (an invalid entry is never silently normalized
        // and never takes the fleet down).
        const P5_VALIDATE = `/tmp/ed-backends-p5v-${process.pid}.json`;
        fs.writeFileSync(P5_VALIDATE, JSON.stringify({ machines: [
            { name: 'machine-a', host: '127.0.0.1', port: a.port, token: a.token },
            { name: 'bad-trailing', host: '127.0.0.1', port: 3001, pathname: '/rc/x/' },
            { name: 'bad-leading', host: '127.0.0.1', port: 3001, pathname: 'rc/x' },
            { name: 'bad-empty-seg', host: '127.0.0.1', port: 3001, pathname: '/rc//x' },
            { name: 'bad-char', host: '127.0.0.1', port: 3001, pathname: '/rc/x!' },
            { name: 'bad-host', host: '***', port: 3001 },
            { name: 'conflicted', prefix: 'something-else', host: '127.0.0.1', port: 3002 },
        ]}, null, 2));
        const log52 = await bootLog({ __seedFrom: P5_VALIDATE });
        const skip52 = (needle) => log52.includes(needle);
        gate('G5.2 schema validation face: illegal pathname x4 / slug-empty host / name≠prefix alias conflict — each loudly skipped AND named, valid machine still boots',
            skip52('bad-trailing (invalid pathname "/rc/x/"')
            && skip52('bad-leading (invalid pathname "rc/x"')
            && skip52('bad-empty-seg (invalid pathname "/rc//x"')
            && skip52('bad-char (invalid pathname "/rc/x!"')
            && skip52('bad-host (host "***" has no [a-z0-9]')
            && skip52('conflicted (name "conflicted" ≠ legacy prefix "something-else" — pick one)')
            && /skipped target\(s\):/.test(log52) && /1 target\(s\) registered/.test(log52)
            && log52.includes('[boot] brand ok — edge machine-a'),
            'skips named=' + [skip52('bad-trailing'), skip52('bad-leading'), skip52('bad-empty-seg'), skip52('bad-char'), skip52('bad-host'), skip52('conflicted')].map(Boolean).length + '/6 valid-registered=' + /1 target\(s\) registered/.test(log52));
        fs.rmSync(P5_VALIDATE, { force: true });

        // G5.3 — uniqueness: two declared keys (folded name / address) + one
        // DERIVED key (id; 3-line rule as a probe literal). Keep first, loud
        // skip, never a whole-file rejection.
        const slugLit = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        const idLit = (host, port, pathname) => slugLit(host) + '-' + port + (pathname ? '-' + slugLit(pathname) : '');
        const P5_UNIQUE = `/tmp/ed-backends-p5u-${process.pid}.json`;
        fs.writeFileSync(P5_UNIQUE, JSON.stringify({ machines: [
            { name: 'machine-a', host: '127.0.0.1', port: a.port, token: a.token },
            { name: 'machine-a ', host: '127.0.0.1', port: 3009, token: 'x' },      // folds onto machine-a
            { name: 'machine-b', host: '127.0.0.1', port: a.port, token: 'x' },      // duplicate address
            { name: 'machine-x', host: '127.0.0.1', port: a.port, pathname: '/c-d' },
            { name: 'machine-y', host: '127.0.0.1', port: a.port, pathname: '/c/d' }, // id collision with machine-x
        ]}, null, 2));
        const log53 = await bootLog({ __seedFrom: P5_UNIQUE });
        const idExpected = idLit('127.0.0.1', a.port, '/c-d');
        gate('G5.3 uniqueness: folded name / address / derived id — keep FIRST + loud skip each (id rule reproduced as the 3-line literal)',
            log53.includes('machine-a (duplicate name — keeping machine-a)')
            && log53.includes(`machine-b (duplicate address 127.0.0.1:${a.port} — keeping machine-a)`)
            && log53.includes(`machine-y (id collision ${idExpected} vs machine-x)`)
            && /2 target\(s\) registered/.test(log53),   // machine-a + machine-x survive (x's address differs by pathname)
            `id=${idExpected} name-dup=${log53.includes('duplicate name — keeping machine-a')} addr-dup=${log53.includes('duplicate address')} id-dup=${log53.includes('id collision')} registered=2`);
        fs.rmSync(P5_UNIQUE, { force: true });

        // G5.1 — `pathname` end-to-end through a REAL strip-prefix proxy: the
        // upstream base is the JOINED `<host:port><pathname>`, and every plane
        // (assets, WS, /brand) must go through it — a path that forgot its
        // pathname is a different machine.
        const PROXY_PREFIX = '/rc/machine-b';
        const proxyPort = await freePort();
        const proxy = await new Promise((resolve) => {
            const srv = http.createServer((req, res) => {
                const u = new URL(req.url, 'http://x');
                if (!u.pathname.startsWith(PROXY_PREFIX)) { res.writeHead(404); res.end('no prefix'); return; }
                const headers = { ...req.headers };
                delete headers.connection; delete headers['keep-alive']; delete headers['transfer-encoding']; delete headers.upgrade;
                const up = http.request({ host: '127.0.0.1', port: b.port, method: req.method, path: (u.pathname.slice(PROXY_PREFIX.length) || '/') + u.search, headers });
                up.on('response', (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
                up.on('error', () => { res.writeHead(502); res.end('proxy upstream error'); });
                req.pipe(up);
            });
            srv.on('upgrade', (req, socket, head) => {
                const u = new URL(req.url, 'http://x');
                const upstream = net.connect(b.port, '127.0.0.1');
                upstream.on('error', () => socket.destroy());
                socket.on('error', () => upstream.destroy());
                upstream.on('connect', () => {
                    // replay the head with the STRIPPED path (probe-local copy)
                    let bytes = `${req.method} ${(u.pathname.slice(PROXY_PREFIX.length) || '/') + u.search} HTTP/1.1\r\n`;
                    for (let i = 0; i < req.rawHeaders.length; i += 2) { bytes += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`; }
                    upstream.write(bytes + '\r\n');
                    if (head && head.length) { upstream.write(head); }
                    socket.pipe(upstream); upstream.pipe(socket);
                });
            });
            srv.listen(proxyPort, '127.0.0.1', () => resolve(srv));
        });
        const P5_PROXY = `/tmp/ed-backends-p5p-${process.pid}.json`;
        fs.writeFileSync(P5_PROXY, JSON.stringify({ machines: [
            { name: 'proxied-b', host: '127.0.0.1', port: proxyPort, pathname: PROXY_PREFIX, token: b.token },
        ]}, null, 2));
        if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port ${CDP_PORT} busy before G5.1`); }
        electron = launchElectron({ __seedFrom: P5_PROXY, THEIA_REMOTE_EDGE: 'proxied-b' });
        const brandViaProxy = await until(() => hostLog.some(l => l.includes('[boot] brand ok — edge proxied-b')), 90_000).then(() => true).catch(() => false);
        let tree5 = false, saved5 = false, ws5 = false, brandHttp5 = 0, page5 = null;
        if (brandViaProxy) {
            await until(async () => { try { return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch { return false; } }, UI_TIMEOUT_MS, 500);
            browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${CDP_PORT}`, defaultViewport: null, protocolTimeout: 240_000 });
            page5 = await until(async () => {
                const pages = await browser.pages();
                return pages.find(pg => pg.url().startsWith('http://') && pg.url().includes('.localhost')) || false;
            }, UI_TIMEOUT_MS, 800);
            await page5.bringToFront().catch(() => {});
            // workbench one-shot notices hold the tree behind a modal on a
            // fresh profile (same recipe as the main run — see G2.2's note).
            try {
                await until(() => page5.evaluate(() => {
                    const txt = document.body.innerText || '';
                    if (txt.includes('README.md')) return 'tree';
                    const buttons = Array.from(document.querySelectorAll('button, .theia-button'));
                    const trust = buttons.find(b => (b.textContent || '').includes('Yes, I trust'));
                    if (trust) { trust.click(); return 'clicked'; }
                    const answer = ['OK', 'Never', 'Always']
                        .map(label => buttons.find(bb => (bb.textContent || '').trim() === label))
                        .find(Boolean);
                    if (answer) { answer.click(); return 'dismissed'; }
                    return false;
                }), 45_000, 500);
            } catch { /* neither prompt nor tree — the tree assertion reports */ }
            // The explorer view starts COLLAPSED on a fresh profile — open it
            // with the same real CDP click the main run uses (a synthetic
            // dispatchEvent does not trip dockview's activation; measured
            // 2026-12-15: without this the tree reads as absent in BOTH the
            // direct and the proxied form while the workbench is fine).
            const sideOpen5 = await page5.evaluate(() => {
                const lsp = document.getElementById('theia-left-side-panel');
                return Boolean(lsp && lsp.getBoundingClientRect().width > 100);
            });
            if (!sideOpen5) {
                await page5.click('#shell-tab-explorer-view-container', { timeout: 10_000 }).catch(() => {});
            }
            tree5 = await treeVisible(page5);
            const needle5 = `G5-PATHNAME-${Date.now()}`;
            try {
                await openTreeRow(page5, 'README.md');
                await until(() => page5.evaluate(() => Boolean(document.querySelector('.monaco-editor'))), UI_TIMEOUT_MS);
                await page5.click('.monaco-editor');
                await until(() => page5.evaluate(() => {
                    const ta = document.querySelector('.monaco-editor textarea');
                    return Boolean(ta && document.activeElement === ta);
                }), 20_000, 200).catch(() => {});
                await page5.keyboard.press('End');
                await page5.keyboard.type(`\n${needle5}\n`);
                await page5.keyboard.down(MOD); await page5.keyboard.press('s'); await page5.keyboard.up(MOD);
                await wait(2500);
                saved5 = fs.readFileSync(path.join(wsOf('machine-b'), 'README.md'), 'utf8').includes(needle5);
            } catch (e) { console.log('[probe] G5.1 edit error:', String(e.message).slice(0, 160)); }
            ws5 = hostLog.some(l => l.includes('[ipc-transport] #') && l.includes(' open ') && l.includes('proxied-b')); // the WS evidence = the IPC duplex face (the TCP 'ws open' line retired with the 7777 listener, P-020)
            brandHttp5 = await fetch(`http://127.0.0.1:${proxyPort}${PROXY_PREFIX}/brand`).then(r => r.status).catch(() => 0);
        }
        await page5?.screenshot({ path: path.join(SHOTS_DIR, 'electrondemo-pathname-proxy.png') }).catch(() => {});
        // teardown FIRST (the app dies, the FLEET must not — a pathname machine
        // is still just a consumer; connect-never-spawn), then one gate covering
        // the whole e2e + the survival assertion (the plan's +3 gate budget).
        try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
        await wait(1500);
        electron = null;
        if (browser) { try { browser.disconnect(); } catch { /* gone */ } browser = null; }
        const fleetAfterG5 = await fleetPids();
        const fleetOk = fleetAfterG5.length === machines.length * 2;
        gate('G5.1 pathname e2e (strip-prefix proxy): boot brand / tree / edit+save to disk / WS / /brand all through <host:port><pathname>, and the fleet survives the proxied run',
            brandViaProxy && tree5 && saved5 && ws5 && brandHttp5 === 200 && fleetOk,
            `brand=${brandViaProxy} tree=${tree5} saved=${saved5} ws=${ws5} /brand=${brandHttp5} fleet=${fleetAfterG5.length}/${machines.length * 2}`);
        proxy.close();
        fs.rmSync(P5_PROXY, { force: true });
    }

    // --- G7: config ownership (Action electron-config-line Part B: WHERE the
    //     machine list lives; first-run seeding REMOVED 2026-12-16 — out of
    //     the box the app is empty, machines come from the user). env
    //     override = read-only face, a missing/broken override = refusal;
    //     userData/backends.json = the runtime authority — a missing file is
    //     the fresh-install EMPTY fleet and the app writes NOTHING on its own
    //     (the file appears on the first user write); a bad user file is a
    //     refusal (zero window/socket, path+reason named), a bad ENTRY is a
    //     loud skip; hand edits hot-reload (bad mid-edit = keep last valid);
    //     restart honors the USER file. The repo's examples/backends.json is
    //     never written (sha asserted unchanged).
    {
        const shaOf = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
        // short-lived boot log collector (same recipe as G5's, with the
        // profile parameter; resolves on 'shell listening', SIGTERMs the app)
        const bootLogG7 = (env, profile) => new Promise((resolve, reject) => {
            const { cmd, args } = electronCommand();
            const child = spawn(cmd, [...args, '--no-sandbox', ...ANTI_THROTTLE, `--user-data-dir=${profile}`, HOST_DIR], {
                stdio: ['ignore', 'pipe', 'pipe'], detached: true,
                env: materializeProfile(profile, { ...process.env, __seedFrom: MANIFEST_FILE, ...env }),
            });
            bootChildren.add(child);
            child.on('exit', () => bootChildren.delete(child));
            let out = '';
            const feed = (stream) => stream.setEncoding('utf8').on('data', (d) => {
                out += d;
                for (const line of String(d).split('\n')) { if (line.trim()) { hostLog.push(line); console.log('[g7host]', line); } }
            });
            feed(child.stdout); feed(child.stderr);
            const timer = setTimeout(() => {
                try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
                reject(new Error('bootLogG7: never saw "[vhost] http interception registered" or the onboarding face (45s)'));
            }, 45_000);
            (function poll() {
                if (out.includes('[vhost] http interception registered') || out.includes('no machines — onboarding')) {
                    clearTimeout(timer);
                    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
                    resolve(out);
                } else { setTimeout(poll, 250); }
            })();
        });
        const REPO_MANIFEST = path.join(__dirname, '..', 'examples', 'backends.json');
        const G7 = (tag) => `${PROFILE_DIR}-g7${tag}`;
        for (const tag of ['a', 'b', 'c', 'd', 'e']) fs.rmSync(G7(tag), { recursive: true, force: true });
        const repoShaBefore = shaOf(REPO_MANIFEST);

        // G7.1 — ONE face (2026-12-18): the PROFILE IS the fleet. Seeded by the
        // operator → the host boots that fleet and never rewrites the seed (the
        // seed is an input, not a template); unseeded → a FRESH install = the
        // EMPTY fleet (onboarding) and the app writes NOTHING on its own
        // (first-run seeding removed 2026-12-16: out of the box the app is
        // empty, machines come from the user).
        const seededDir = G7('a');
        const g71aEnv = await bootLogG7({}, seededDir); // default: MANIFEST_FILE seeded into the profile
        // app.getPath('userData') returns the RESOLVED path (on macOS /tmp →
        // /private/tmp) — compare against the realpath of the DIRECTORY.
        const seededFileReal = path.join(fs.realpathSync(seededDir), 'backends.json');
        const seededFace = g71aEnv.includes(`config=${seededFileReal}`)
            && fs.existsSync(seededFileReal)
            && shaOf(seededFileReal) === shaOf(MANIFEST_FILE); // read, never rewritten
        const g71bEnv = await bootLogG7({ __seedFrom: '' }, G7('b')); // no seed = a fresh install
        const userFile = path.join(G7('b'), 'backends.json');
        // The file itself never exists in this face — the config path still does.
        const userFileReal = path.join(fs.realpathSync(G7('b')), 'backends.json');
        const freshEmptyOk = g71bEnv.includes('no machines — onboarding')
            && !fs.existsSync(userFile) // nothing auto-written at boot
            && g71bEnv.includes(`config=${userFileReal}`);
        const repoUntouched = shaOf(REPO_MANIFEST) === repoShaBefore;
        gate('G7.1 config ownership: ONE face — a seeded profile boots its fleet and the seed is never rewritten; an unseeded profile = the EMPTY fleet → onboarding, and the app writes NOTHING on its own (no first-run seeding); the repo manifest is never read or written',
            seededFace && freshEmptyOk && repoUntouched,
            `seededFace=${seededFace} onboarding=${g71bEnv.includes('no machines — onboarding')} fileAutoWritten=${fs.existsSync(userFile)} repoUntouched=${repoUntouched}`);

        // G7.2 — the SOURCE is untrusted: bad JSON in the profile's file is a
        // REFUSAL (nonzero exit, zero window/socket, path AND reason named) —
        // never a silent empty fleet. (A MISSING file is NOT this face: that is
        // the fresh-install EMPTY fleet, G7.1/G7.3 — the "missing deployment
        // input" refusal retired WITH the env override 2026-12-18, because a
        // delivered host has no deployment input other than this file.)
        fs.writeFileSync(userFile, '{ not json');
        const r72a = await runElectronOnce({ __seedFrom: '' }, G7('b'));
        const badJsonOk = typeof r72a.code === 'number' && r72a.code !== 0
            && r72a.err.includes('[config]') && r72a.err.includes('is not JSON')
            && !r72a.err.includes('[vhost] http interception registered');
        gate('G7.2 untrusted config: bad JSON in userData/backends.json is a REFUSAL (nonzero exit, zero socket, path+reason named) — never a silent empty fleet',
            badJsonOk, `badJson=${badJsonOk}(exit=${r72a.code})`);

        // G7.3 — delete the user config → the next boot is the EMPTY fleet
        // again (first-run semantics follow the FILE, not the calendar) and
        // still nothing is auto-written.
        fs.rmSync(userFile, { force: true });
        const g73 = await bootLogG7({ __seedFrom: '' }, G7('b'));
        const emptyAgainOk = g73.includes('no machines — onboarding') && !fs.existsSync(userFile);
        gate('G7.3 deleting userData/backends.json → the next boot is the EMPTY fleet again (onboarding, nothing re-created — first-run semantics follow the file, never the calendar)',
            emptyAgainOk, `onboarding=${g73.includes('no machines — onboarding')} fileRecreated=${fs.existsSync(userFile)}`);

        // G7.4 — hand edits are a first-class input, on the LIVE app: a
        // hand-written 5-machine file (the demo manifest's content) boots 5;
        // remove a machine → hot reload; write bad JSON mid-edit → keep LAST
        // VALID; restore → reload again; restart → the USER file is the
        // authority.
        {
            if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port ${CDP_PORT} busy before G7.4`); }
            const mark74 = hostLog.length;
            fs.rmSync(G7('d'), { recursive: true, force: true });
            fs.mkdirSync(G7('d'), { recursive: true });
            fs.writeFileSync(path.join(G7('d'), 'backends.json'),
                JSON.stringify({ version: 1, machines: JSON.parse(fs.readFileSync(REPO_MANIFEST, 'utf8')).machines }, null, 2));
            electron = launchElectron({ __seedFrom: '' }, G7('d'));
            const booted74 = await until(() => hostLog.slice(mark74).some(l => l.includes('5 target(s) registered')), 25_000).then(() => true).catch(() => false);
            await until(async () => { try { return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch { return false; } }, UI_TIMEOUT_MS, 500);
            browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${CDP_PORT}`, defaultViewport: null, protocolTimeout: 240_000 });
            const st5 = booted74 ? await sessionStateOf() : null;
            const fourDoc = JSON.parse(fs.readFileSync(path.join(G7('d'), 'backends.json'), 'utf8'));
            fourDoc.machines = fourDoc.machines.filter((m) => (m.name ?? m.prefix) !== 'machine-e');
            const reloadLines = () => hostLog.slice(mark74).filter((l) => l.includes('[config] reloaded —')).length;
            fs.writeFileSync(path.join(G7('d'), 'backends.json'), JSON.stringify(fourDoc, null, 2));
            await until(() => reloadLines() >= 1, 8_000).catch(() => false);
            const st4 = await sessionStateOf();
            fs.writeFileSync(path.join(G7('d'), 'backends.json'), '{ broken mid-edit');
            await until(() => hostLog.slice(mark74).some(l => l.includes('keeping last valid (4 target(s))')), 8_000).catch(() => false);
            const stKeep = await sessionStateOf();
            fs.writeFileSync(path.join(G7('d'), 'backends.json'), JSON.stringify(fourDoc, null, 2));
            await until(() => reloadLines() >= 2, 8_000).catch(() => false);
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await wait(1500);
            electron = null;
            if (browser) { try { browser.disconnect(); } catch { /* gone */ } browser = null; }
            // restart: the USER file (4 machines) is the authority — not the seed
            if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port ${CDP_PORT} busy before G7.4 restart`); }
            const mark74b = hostLog.length;
            electron = launchElectron({ __seedFrom: '' }, G7('d'));
            const restart4 = await until(() => hostLog.slice(mark74b).some(l => l.includes('4 target(s) registered')), 25_000).then(() => true).catch(() => false);
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await wait(1500);
            electron = null;
            gate('G7.4 hand edits hot-reload on the live app: a hand-written 5 boots 5; remove → 4; bad JSON mid-edit → last valid kept (4); restore → 4; restart → the user file is the authority (4, not the shipped 5)',
                st5 !== null && st5.targets.length === 5 && st4 !== null && st4.targets.length === 4
                && stKeep !== null && stKeep.targets.length === 4 && restart4,
                `boot5=${st5?.targets?.length ?? 'x'} reload4=${st4?.targets?.length ?? 'x'} keep4=${stKeep?.targets?.length ?? 'x'} restart4=${restart4} reloads=${reloadLines()}`);
        }

        // G7.5 — the SAME validation rules guard the USER file (no per-source
        // fork): the G5.3 shapes, written into userData, loud skips + keep first.
        fs.mkdirSync(G7('e'), { recursive: true }); // userData dir exists only after a boot — create it for the hand-written file
        fs.writeFileSync(path.join(G7('e'), 'backends.json'), JSON.stringify({ machines: [
            { name: 'machine-a', host: '127.0.0.1', port: 3001, token: 't' },
            { name: 'machine-a ', host: '127.0.0.1', port: 3009, token: 'x' },        // folds onto machine-a
            { name: 'machine-b', host: '127.0.0.1', port: 3001, token: 'x' },         // duplicate address
            { name: 'machine-x', host: '127.0.0.1', port: 3002, pathname: '/c-d' },
            { name: 'machine-y', host: '127.0.0.1', port: 3002, pathname: '/c/d' },  // id collision
        ] }, null, 2));
        const log75 = await bootLogG7({ __seedFrom: '' }, G7('e'));
        gate('G7.5 the same validation face guards the USER file: folded name / address / id collisions → loud skips, keep first, valid machine still boots',
            log75.includes('machine-a (duplicate name — keeping machine-a)')
            && log75.includes('machine-b (duplicate address 127.0.0.1:3001 — keeping machine-a)')
            && log75.includes('machine-y (id collision 127-0-0-1-3002-c-d vs machine-x)')
            && /2 target\(s\) registered/.test(log75),
            `skips=${['duplicate name', 'duplicate address', 'id collision'].filter((s) => log75.includes(s)).length}/3 registered2=${/2 target\(s\) registered/.test(log75)}`);

        // G7.6 — the packaging faces: [paths] audit, the renderer copy, no
        // torn writes (*.tmp) in any profile this section used.
        const rendererOk = fs.existsSync(path.join(HOST_DIR, 'lib', 'renderer', 'session.html'))
            && fs.existsSync(path.join(HOST_DIR, 'lib', 'renderer', 'theia-preload.js'));
        const tmpLeak = ['a', 'b', 'c', 'd', 'e'].some((tag) => {
            try { return fs.readdirSync(G7(tag)).some((f) => f.endsWith('.tmp')); } catch { return false; }
        });
        gate('G7.6 packaging faces: [paths] audit line (userData/dist/renderer/config) + lib/renderer copy present + no *.tmp torn writes in any profile',
            g71bEnv.includes('[paths] userData=') && g71bEnv.includes('renderer=') && rendererOk && !tmpLeak,
            `paths=${g71bEnv.includes('[paths] userData=')} renderer=${rendererOk} tmpLeak=${tmpLeak}`);
    }

    // --- G6: onboarding + the machine form (R-B09..R-B11; the form went to
    //     its OWN window 2026-12-16 and "Reset to defaults" retired — the
    //     machine list is 100% user-owned: add / edit / remove all live in
    //     server-modify.html, a separate window the list opens via
    //     session:open-form). Zero machines is an INTERFACE, not a failure:
    //     the LIST window alone, empty face (no IDE window; size evidence =
    //     the [servers] log line, CDP cannot read BaseWindow bounds); the
    //     form's Add → write + the Theia window opens ([theia] log lines);
    //     inline rejections never move the file; closing windows in the
    //     empty state exits 0 without writing; Test is advice, never a
    //     gate; edit + remove persist through the same write discipline. All
    //     boots: prewritten {version:1,machines:[]} in userData (two machines
    //     for G6.6), env override REMOVED ('' = the userData face).
    {
        const G6 = (tag) => `${PROFILE_DIR}-g6${tag}`;
        const shaOf = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
        const prewrite = (dir) => {
            fs.rmSync(dir, { recursive: true, force: true });
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'backends.json'), '{\n  "version": 1,\n  "machines": []\n}\n');
        };
        // the form's address is ONE `host:port` field (f-endpoint) — the
        // probe fills it the way a user types it
        const fillForm = async (side, { name, host, port, token }) => {
            await side.evaluate(() => { for (const id of ['f-name', 'f-endpoint', 'f-pathname', 'f-token']) document.getElementById(id).value = ''; });
            if (name) await side.type('#f-name', name);
            if (host && port) await side.type('#f-endpoint', `${host}:${port}`);
            if (token) await side.type('#f-token', token);
        };
        const noteOf = (side) => side.evaluate(() => ({ text: document.getElementById('note').textContent || '', err: document.getElementById('note').classList.contains('err') }));
        // two file:// documents exist now (the sidebar + the machine form
        // window) — pick by URL, never by "the only file:// target"
        const connectSide = async () => {
            await until(async () => { try { return (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch { return false; } }, UI_TIMEOUT_MS, 500);
            browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${CDP_PORT}`, defaultViewport: null, protocolTimeout: 240_000 });
            return until(async () => (await browser.pages()).find(p => p.url().includes('session.html')) || false, 30_000, 500);
        };
        const connectForm = () => until(async () => {
            const p = (await browser.pages()).find(p => p.url().includes('server-modify.html'));
            if (!p) return false;
            // DOM-ready gate: the page target exists the moment the window
            // opens, but its renderer/DOM may still be mid-load — typing into
            // that window races its first paint and dies as TargetCloseError
            // (the G6.2 second-add flake, twice seen).
            try { return (await p.evaluate(() => Boolean(document.getElementById('f-save')))) ? p : false; } catch { return false; }
        }, 15_000, 400);
        const formGone = async () => {
            // the form closes itself AFTER main's submit reply (write +
            // transition can take a moment on a slow machine) — poll for the
            // close instead of sampling once at +400ms (G6.2 flake 2026-12-17)
            return until(async () => !(await browser.pages()).some(p => p.url().includes('server-modify.html')), 8_000, 300)
                .then(() => true).catch(() => false);
        };
        const killApp = async () => {
            try { process.kill(-electron.pid, 'SIGTERM'); } catch { /* gone */ }
            await wait(1500);
            electron = null;
            if (browser) { try { browser.disconnect(); } catch { /* gone */ } browser = null; }
        };

        // G6.1 + G6.2 + G6.3 share one app: onboarding asserts → the Add
        // transition (+ a SECOND add from the list footer: the .bak/version
        // faces) → inline rejections on the live form.
        {
            const a = machines[0], b = machines[1];
            prewrite(G6('a'));
            if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port busy before G6`); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: '' }, G6('a'));
            const onboardingBooted = await until(() => hostLog.slice(mark).some(l => l.includes('[servers] window 380x520')), 25_000).then(() => true).catch(() => false);
            const side = await connectSide();
            const g61 = onboardingBooted && Boolean(side) && await side.evaluate(() =>
                document.getElementById('empty').hidden === false
                && Boolean(document.getElementById('empty-add'))
                && document.getElementById('empty-reset') === null   // "Reset to defaults" retired 2026-12-16 — no shipped fleet to restore
                && document.getElementById('list').hidden === true
                && (document.getElementById('empty-config').textContent || '').endsWith('backends.json'));
            const isPaneUrl = u => u.startsWith('http://') && u.includes('.localhost'); // <uid>.localhost vhost (7777 retired)
            const noIde = !(await browser.pages()).some(p => isPaneUrl(p.url()));
            const noListen = !hostLog.slice(mark).some(l => l.includes('[vhost] http interception registered'));
            const noMachines = hostLog.slice(mark).some(l => l.includes('no machines — onboarding'));
            gate('G6.1 zero machines = the LIST window alone (empty face, 380x520 log line — no IDE window): Add Server present (and NO Reset button — retired), config path shown, NO IDE target, NO vhost registration',
                g61 && noIde && noListen && noMachines,
                `window=${onboardingBooted} empty=${g61} noIde=${noIde} noListen=${noListen}`);

            // G6.2 — the transition: the form is its OWN WINDOW now — the
            // sidebar's "Add machine" opens it (server-modify.html), the form's
            // Add → write + 1440x900 + IDE + title, and the form window CLOSES
            // itself on success; then a SECOND add from the list footer (the
            // ready-state entry): .bak appears, version stays, 2 machines.
            await side.click('#empty-add');
            const formA = await connectForm();
            const formIsSeparate = formA !== side && formA.url().includes('server-modify.html')
                && (await formA.evaluate(() => document.getElementById('f-title').textContent)) === 'ADD SERVER';
            await fillForm(formA, { name: 'machine-a', host: '127.0.0.1', port: a.port, token: a.token });
            await formA.click('#f-save');
            const formAClosed = await formGone();
            const ready2 = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900'))
                && hostLog.slice(mark).some(l => l.includes('[vhost] http interception registered')), 40_000).then(() => true).catch(() => false);
            const idePage = ready2 ? await until(async () => {
                const p = (await browser.pages()).find(x => x.url().startsWith('http://') && x.url().includes('.localhost'));
                if (!p) return false;
                return (await p.evaluate(() => Boolean(window.theia && window.theia.container)).catch(() => false)) ? p : false;
            }, UI_TIMEOUT_MS, 800).catch(() => null) : null;
            const fileA = JSON.parse(fs.readFileSync(path.join(G6('a'), 'backends.json'), 'utf8'));
            const noTmp = !fs.readdirSync(G6('a')).some(f => f.endsWith('.tmp'));
            const titleLine = hostLog.slice(mark).some(l => l.includes('[theia] title RemoteCode — machine-a'));
            // second add from the list footer's + (ready state — the list grows
            // in place; A-B05's .bak face comes from THIS overwrite)
            await side.click('#footer-add');
            const formB = await connectForm();
            await fillForm(formB, { name: 'machine-b', host: '127.0.0.1', port: b.port, token: b.token });
            // puppeteer's ElementHandle.click hangs on the OCCLUDED form window
            // (its box/layout query never returns under the pane — measured
            // 60-240s timeouts, G6.2 flake, root-caused 2026-12-17): dispatch
            // via plain evaluate instead — the page is healthy, only the
            // layout-querying click pipeline freezes (same pattern as the
            // E-series clickSidebar / G2.9 openTreeRow).
            await formB.evaluate(() => { document.getElementById('f-save').click(); });
            await until(() => hostLog.slice(mark).some(l => l.includes('added machine-b')), 10_000).catch(() => false);
            const fileB = JSON.parse(fs.readFileSync(path.join(G6('a'), 'backends.json'), 'utf8'));
            const bakOk = fs.existsSync(path.join(G6('a'), 'backends.json.bak'));
            gate('G6.2 the machine form is its OWN WINDOW: the list footer + or the empty-face button opens it (a separate file:// document, ADD SERVER title), the form Add → write (JSON valid, version 1, no .tmp) + the IDE window opens (1440x900) + title carries the name + the form window closes itself; a SECOND add from the list footer leaves .bak + 2 servers',
                formIsSeparate && formAClosed && ready2 && Boolean(idePage) && fileA.version === 1 && fileA.machines.length === 1 && fileA.machines[0].name === 'machine-a'
                && noTmp && titleLine && fileB.machines.length === 2 && fileB.version === 1 && bakOk,
                `separateWindow=${formIsSeparate} formClosed=${formAClosed} ready=${ready2} ide=${Boolean(idePage)} v1=${fileA.version === 1} firstOk=${fileA.machines[0]?.name} noTmp=${noTmp} title=${titleLine} second=${fileB.machines.length === 2} bak=${bakOk}`);

            // G6.3 — inline rejections: invalid name / duplicate name /
            // duplicate address → inline error + the file sha NEVER moves.
            const cfgA = path.join(G6('a'), 'backends.json');
            const sha3 = () => shaOf(cfgA);
            const before3 = sha3();
            const rejectInline = async (entry) => {
                // after a refusal the form window STAYS OPEN for correction —
                // only the first attempt needs the footer entry point
                const open = await connectForm().catch(() => null);
                if (!open) {
                    await side.click('#footer-add');
                }
                const form = open ?? await connectForm();
                await fillForm(form, entry);
                await form.evaluate(() => { document.getElementById('f-save').click(); });
                await wait(600); // the refusal is a fast IPC round trip
                const note = await noteOf(form);
                const stillThere = (await browser.pages()).some(pg => pg.url().includes('server-modify.html'));
                return { refused: note.err && note.text.length > 0, text: note.text, formStillOpen: stillThere };
            };
            // names are FREE-FORM (owner call 2026-12-16) — 'Bad Name!' is a
            // legal label now; the refusal face for the name is EMPTY
            const r1 = await rejectInline({ name: '', host: '127.0.0.1', port: 3001 });
            const r2 = await rejectInline({ name: 'machine-a', host: '127.0.0.1', port: 3999 });
            const r3 = await rejectInline({ name: 'machine-z', host: '127.0.0.1', port: b.port });
            gate('G6.3 form-window inline rejections: empty name / duplicate name / duplicate address → inline error each time, Save blocked (window stays open), file sha unchanged',
                r1.refused && r2.refused && r3.refused && sha3() === before3,
                `emptyName=${r1.refused} dupName=${r2.refused} dupAddr=${r3.refused} shaStable=${sha3() === before3} [${r1.text} | ${r2.text} | ${r3.text}]`.slice(0, 220));
            await killApp();
        }

        // G6.4 — closing every window in the EMPTY state: a clean quit that
        // writes NOTHING (the empty face owns no state).
        //
        // PLATFORM NOTE (measured 2026-12-17, macOS): the darwin branch used to
        // claim the macOS shape ("a windowless app STAYS ALIVE") from a 3 s
        // liveness window after `browser.close()`. That is unmeasurable from
        // CDP: `Browser.close` QUITS Electron outright (exit 0 in ~310 ms, no
        // window-all-closed — the handler never runs), the renderer's
        // `window.close()` is IGNORED for a host-owned window (measured: no
        // window-all-closed, the window stays up), and CDP has no verb for a
        // BaseWindow. So the old branch resolved `stillAlive = false`, then
        // registered a SECOND `once('exit')` on an already-dead child and hung
        // the whole run (46/49 green, no FAIL). The observable that IS
        // scriptable is the one asserted here: the app ends and the config
        // stays untouched. The macOS liveness shape lives in main.ts's
        // window-all-closed handler and is a host property, not a gate.
        {
            prewrite(G6('d'));
            if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port busy before G6.4`); }
            const cfgD = path.join(G6('d'), 'backends.json');
            const shaBefore = shaOf(cfgD);
            electron = launchElectron({ __seedFrom: '' }, G6('d'));
            await until(() => hostLog.some(l => l.includes('[servers] window 380x520')), 25_000).catch(() => false);
            await connectSide();
            // ONE exit promise, registered BEFORE the action that may cause it:
            // a `once('exit')` added after the child is already gone never
            // fires (that is how the old branch hung).
            const exitCode = new Promise((resolve) => electron.once('exit', (code) => resolve(code)));
            void browser.close().catch(() => { /* already gone */ }); // every window gone → window-all-closed → quit
            const code = await exitCode;
            const shaAfter = shaOf(cfgD);
            gate('G6.4 closing every window in the empty state: the app exits 0 and the config file is untouched (no windowless state is auto-created)',
                code === 0 && shaBefore === shaAfter, `exit=${code} shaStable=${shaBefore === shaAfter}`);
            electron = null; browser = null;
        }

        // G6.9 — which SCREEN the host windows open on. The probe drives real
        // windows for minutes at a time; a gate that takes the keyboard from
        // whoever is at the machine is a gate people stop running.
        // THEIA_REMOTE_DISPLAY=secondary sends every host window to the first
        // non-primary display — and when that is impossible it must SAY so,
        // because a clamped window looks exactly like success.
        {
            if (!await ensurePortFree(CDP_PORT)) { throw new Error('CDP port busy before G6.9'); }
            const mark = hostLog.length;
            electron = launchElectron({ THEIA_REMOTE_DISPLAY: 'secondary' }, G6('g'));
            const decided = await until(() => hostLog.slice(mark).some(l => /\[display\] windows go to display \d+/.test(l)
                || /\[display\] THEIA_REMOTE_DISPLAY=secondary names no attached display/.test(l)), 40_000).catch(() => false);
            const opened = await until(() => hostLog.slice(mark).some(l => l.includes('[servers] window 380x520')), 40_000).catch(() => false);
            const line = hostLog.slice(mark).find(l => l.includes('[display]')) || '(none)';
            await killApp();
            gate('G6.9 THEIA_REMOTE_DISPLAY=secondary puts the host windows on the first non-primary display — or says why it cannot — and the window still opens',
                decided && opened, line);
        }

        // G6.5 — Test three faces: a REAL server → ✓ ready; the brand-tampered
        // server → ✗ naming BOTH servercore values; a dead port → ✗ unreachable. And
        // after all three, Add still works (advice, never a gate).
        {
            const a = machines[0], c = machines[2];
            prewrite(G6('e'));
            if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port busy before G6.5`); }
            const mark = hostLog.length;
            // THEIA_REMOTE_ACQUIRE=off: a key disagreement is an `acquire` now
            // (the host CAN serve the server, it just does not hold that ui
            // yet), and the Test form is the one place a person is asked — a
            // native dialog a CDP probe cannot drive. Off keeps the sentence the
            // gate is about (both sides + the remedy) and skips the question.
            electron = launchElectron({ __seedFrom: '', THEIA_REMOTE_ACQUIRE: 'off' }, G6('e'));
            await until(() => hostLog.slice(mark).some(l => l.includes('[servers] window 380x520')), 25_000).catch(() => false);
            const side = await connectSide();
            const testOnce = async (entry) => {
                // each Test run opens the form window fresh (the previous one
                // closed itself on success or stayed open on ✗ — reopen anyway)
                await side.click('#empty-add').catch(() => {});
                const form = await connectForm();
                await fillForm(form, entry);
                await form.evaluate(() => { document.getElementById('f-test').click(); });
                const text = await until(async () => {
                    const n = await noteOf(form);
                    return n.text && n.text !== 'testing…' ? n.text : false;
                }, 10_000, 300).catch(() => '(timeout)');
                await form.evaluate(() => { document.getElementById('f-cancel').click(); }).catch(() => {});
                return text;
            };
            const t1 = await testOnce({ name: 'machine-a', host: '127.0.0.1', port: a.port });
            const t2 = await testOnce({ name: 'machine-c', host: '127.0.0.1', port: c.port });
            const t3 = await testOnce({ name: 'machine-x', host: '127.0.0.1', port: 1 });
            // Add still works after the ✗ history
            await side.click('#empty-add');
            const formAdd = await connectForm();
            await fillForm(formAdd, { name: 'machine-a', host: '127.0.0.1', port: a.port, token: a.token });
            await formAdd.click('#f-save');
            const added = await until(() => hostLog.slice(mark).some(l => l.includes('[theia] window 1440x900'))
                && hostLog.slice(mark).some(l => l.includes('[vhost] http interception registered')), 40_000).then(() => true).catch(() => false);
            // The form's note is the user-visible half of the same prescription
        // (R-6.4): the ✗ text must carry both sides and the remedy, not just
        // "mismatch".
        gate('G6.7 the Test note carries the prescription (edge line + host line + remedy), not just "mismatch"',
            t2.includes('edge code') && t2.includes('host code') && t2.includes('→ this edge needs a different frontend artifact'),
            `note=${JSON.stringify(t2).slice(0, 120)}`);
        gate('G6.5 Test: ✓ ready on a real edge / ✗ naming BOTH servercore values on the tampered one / ✗ unreachable on a dead port — and Add still works after (advice, never a gate)',
                t1.includes('✓ ready')
                && t2.includes('probe-wrong-brand') && t2.includes('≠ pair') && t2.includes(pairEdgecore)
                && t3.includes('✗ unreachable')
                && added,
                `t1=${t1} t2=${t2.slice(0, 80)} t3=${t3} addAfter=${added}`);
            await killApp();
        }

        // G6.6 — the form window's EDIT and REMOVE (the management face,
        // 2026-12-16): the row's ✎ opens the form window in EDIT mode
        // (prefilled, "Save" + "Remove this machine"); an edit persists
        // through the same write discipline (.bak + version); a remove
        // deletes the machine from the file and the list.
        {
            const a = machines[0], b = machines[1];
            const dir = G6('f');
            fs.rmSync(dir, { recursive: true, force: true });
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'backends.json'), JSON.stringify({ version: 1, machines: [
                { name: 'machine-a', host: '127.0.0.1', port: a.port, token: a.token },
                { name: 'machine-b', host: '127.0.0.1', port: b.port, token: b.token },
            ] }, null, 2));
            if (!await ensurePortFree(CDP_PORT)) { throw new Error(`CDP port busy before G6.6`); }
            const mark = hostLog.length;
            electron = launchElectron({ __seedFrom: '' }, dir);
            await until(() => hostLog.slice(mark).some(l => l.includes('[vhost] http interception registered')), 25_000).catch(() => false);
            const side = await connectSide();
            const cfgF = path.join(dir, 'backends.json');
            const rowNames = () => side.evaluate(() => [...document.querySelectorAll('.row[data-name]')].map(r => r.dataset.name));

            // edit: the row's ✎ (back on the rows — the list window has
            // room for it) → the form window in EDIT mode, prefilled
            await side.click('.row[data-name="machine-a"] .edit');
            const form = await connectForm();
            const prefill = await form.evaluate(() => ({
                title: document.getElementById('f-title').textContent,
                save: document.getElementById('f-save').textContent,
                removeRow: !document.getElementById('f-remove-row').hidden,
                name: document.getElementById('f-name').value,
                endpoint: document.getElementById('f-endpoint').value,
            }));
            // R-7.1: the edit form shows the server's OWN three keys, read-only —
            // one GET /brand on open, the same words the refusal prints, so the
            // operator compares like with like.
            const pairAll = JSON.parse(fs.readFileSync(PAIR_JSON, 'utf8')).identity;
            const identText = await until(async () => {
                const t = await form.evaluate(() => document.getElementById('identity').textContent || '');
                return t.includes(pairAll.code) ? t : false;
            }, 10_000, 300).catch(() => '(timeout)');
            gate('G6.8 the edit form shows the edge\'s three keys, read-only (one GET /brand, the same words as the refusal)',
                typeof identText === 'string'
                && ['deps', 'servercore', 'code'].every(k => identText.includes(pairAll[k])),
                `identity=${JSON.stringify(identText).slice(0, 140)}`);
            await fillForm(form, { name: 'machine-a', host: '127.0.0.1', port: 3999, token: a.token });
            await form.evaluate(() => { document.getElementById('f-save').click(); });
            const editClosed = await formGone();
            await until(() => hostLog.slice(mark).some(l => l.includes('edited machine-a')), 10_000).catch(() => false);
            const fileE = JSON.parse(fs.readFileSync(cfgF, 'utf8'));
            const bakE = fs.existsSync(`${cfgF}.bak`);
            const rowsE = await rowNames();
            const rowAddrE = await side.evaluate(() => {
                const r = document.querySelector('.row[data-name="machine-a"] .addr');
                return r ? (r.textContent || '') : '';
            });

            // remove: machine-b's ✎ → the form window → "Remove this server"
            await side.click('.row[data-name="machine-b"] .edit');
            const form2 = await connectForm();
            await form2.click('#f-remove');
            const removeClosed = await formGone();
            await until(() => hostLog.slice(mark).some(l => l.includes('removed machine-b')), 10_000).catch(() => false);
            const fileR = JSON.parse(fs.readFileSync(cfgF, 'utf8'));
            const rowsR = await rowNames();

            // removing the LAST server → the IDE window closes and the LIST
            // window flips to the empty face (the same interface as first
            // boot, not a dead ready window)
            await side.click('.row[data-name="machine-a"] .edit');
            const form3 = await connectForm();
            await form3.click('#f-remove');
            await until(() => hostLog.slice(mark).some(l => l.includes('removed machine-a')), 10_000).catch(() => false);
            const ideClosed = hostLog.slice(mark).some(l => l.includes('[theia] window closed'));
            const onboardingBack = ideClosed
                && hostLog.slice(mark).some(l => l.includes('no machines — onboarding'));
            const emptyFace = Boolean(side) && await side.evaluate(() => document.getElementById('empty').hidden === false
                && document.getElementById('empty-add') !== null);
            const file0 = JSON.parse(fs.readFileSync(cfgF, 'utf8'));

            gate('G6.6 the form window manages servers: a row ✎ opens the form in EDIT mode (prefilled, Save + Remove visible) → an edit persists (.bak + version, the list rows + the edited row address update); Remove deletes the server (file + list); removing the LAST server CLOSES the IDE window and returns the app to the LIST window empty face (the onboarding interface, zero servers in the file)',
                prefill.title === 'EDIT SERVER — machine-a' && prefill.save === 'Save' && prefill.removeRow
                && prefill.name === 'machine-a' && prefill.endpoint === `127.0.0.1:${a.port}`
                && editClosed && fileE.version === 1 && fileE.machines.length === 2
                && fileE.machines[0].port === 3999 && bakE && rowsE.length === 2 && rowAddrE.includes('3999')
                && removeClosed && fileR.machines.length === 1 && fileR.machines[0].name === 'machine-a' && rowsR.length === 1
                && onboardingBack && emptyFace && file0.machines.length === 0,
                `prefill=${prefill.title}/${prefill.name}@${prefill.endpoint} save=${prefill.save} editClosed=${editClosed} edited=${fileE.machines[0]?.port === 3999} bak=${bakE} addr=${rowAddrE} removeClosed=${removeClosed} left=${rowsR.join(',')} backToOnboarding=${onboardingBack} emptyFace=${emptyFace} file0=${file0.machines.length}`);
            await killApp();
        }
    }

    // --- G3.3: the DEPLOYER's teardown is the only thing that ends the fleet --
    // (the shell already proved it does not touch it, G3.2). SIGTERM the edges —
    // the server forwards it to its runtime child, Theia's stop contributions
    // take seconds — then assert the ledger is empty. THEIA_PARENT_PID covers
    // stragglers after a SIGKILL.
    {
        stopping = true; // no restarts from here on
        for (const m of machines) { try { m.child?.kill('SIGTERM'); } catch { /* gone */ } }
        await until(async () => (await fleetPids()).length === 0, 30_000, 700).catch(() => false);
        let left = await fleetPids();
        for (const pid of left) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        if (left.length) {
            await wait(3000);
            left = await fleetPids();
        }
        gate('G3.3 deployer teardown -> zero edge/backend orphans', left.length === 0, `left=${JSON.stringify(left)}`);
        // the installs themselves are ~250 MB per machine: drop this run's
        fs.rmSync(MANIFEST_FILE, { force: true });
        fs.rmSync(WRONG_MANIFEST_FILE, { force: true });
        removeRunDirs();
        fs.rmSync(EDGE_DATA_DIR, { recursive: true, force: true });
        console.log('[probe] deployer teardown complete (edges + backends + this run\'s installs)');
    }

    // --- verdict --------------------------------------------------------------
    const ok = results.every(r => r.pass);
    console.log('\n===== PROBE RESULT =====');
    console.log(`electron-demo gates: ${results.filter(r => r.pass).length}/${results.length}`);
    console.log('========================');
    process.exitCode = ok ? 0 : 1;
    // The summary is the END of the run, so say so: `exitCode` alone waits for the
    // loop to drain, and one open CDP socket or a child's stdio keeps it alive
    // indefinitely — measured, a probe still running 44 minutes after its last
    // line, holding its ports and fixtures, so the next run died on a busy port.
    // The web probe always exits explicitly; this one did not. `setImmediate`
    // (not an immediate `process.exit`) lets the exit handlers — kill children,
    // then sweep fixtures — run in order.
    setImmediate(() => process.exit(process.exitCode ?? 0));
}

main().catch((err) => { console.error('[probe] fatal:', err); cleanup(); process.exit(1); });

// LAST handler: exit handlers run in registration order, so the SIGTERM/SIGKILL
// backstops above get to run before the fixture sweep tries to unlink a profile a
// dying child still holds open.
process.on('exit', pruneFixtures);
