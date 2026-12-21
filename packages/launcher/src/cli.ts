/**
 * cli.ts — theia-remote-server LAUNCHER (the installable backend's CLI front).
 *
 * This is the standalone runner for the SELF-CONTAINED backend distribution
 * (the code-server-style "installable" form). It runs from an ALREADY-UNPACKED
 * install root (the release archive), reads a YAML config, applies CLI
 * overrides, and boots ONE Theia backend as a CHILD process behind a TCP
 * EDGE: the launcher binds the user-facing port and proxies every byte
 * (proxy.ts), the backend binds an internal-only listener (spawn.ts) —
 * owner decision 2026-12-12. The in-process form of 2026-12-11 was retired
 * when auth moved into the launcher: that decision predated the auth design;
 * an edge that parses untrusted input deserves a process boundary from the
 * app it fronts, and a spawned backend stops the edge from self-proxying
 * (two event loops). It remains the config-driven cousin of
 * examples/backend/src/host.mjs (batch topology, always spawned); here the
 * archive is unpacked by the USER (tar xf) and this launcher boots one
 * backend from it.
 *
 * Bundle: esbuild (see build.mjs) produces a SINGLE-FILE bin/theia-remote-server
 * with commander + yaml bundled in — the install root needs NO node_modules.
 * Runtime prereq: a `node` >= config.backend.node.min on PATH (NOT bundled —
 * owner decision 2026-12-10: 不捆 Node); the child runs on this same node.
 *
 * Source shape (split 2026-12-12): this file is the MAIN LINE (commander
 * surface + boot gates + edge/spawn orchestration); config.ts owns the
 * server.yaml contract and the CLI > file > default chain (resolveConfig);
 * home.ts owns the persistent home; spawn.ts owns the backend lifecycle
 * (IPC readiness, signal forward, exit propagation); proxy.ts owns the
 * TCP edge. esbuild inlines the imports — the artifact stays one file.
 * Placeholders: `<installRoot>` in config `env` values is replaced by the
 * real install root at boot (same idea as pair.json's `<unpackRoot>`).
 *
 * Layout this expects (the release archive, unpacked):
 *   <installRoot>/bin/theia-remote-server      ← this launcher (bundled)
 *   <installRoot>/config/server.yaml           ← default config (--config overrides)
 *   <installRoot>/lib/backend/main.js          ← the backend bundle entry
 *   <installRoot>/lib/webview/…                ← webview static assets (Theia's
 *   <installRoot>/package.json, product.json   ←   hardcoded projectPath/lib/…)
 *   <installRoot>/plugins/<name>/...           ← builtin plugins (THEIA_DEFAULT_PLUGINS)
 *
 *   The lib/ layer is NOT optional: the generated backend main
 *   (src-gen/backend/server.js) hardcodes
 *   `process.env.THEIA_APP_PROJECT_PATH = path.resolve(__dirname,'..','..')`
 *   (an UNCONDITIONAL assignment that overrides env), so projectPath = two levels
 *   up from the entry — a flat `<installRoot>/backend/` entry would derive the
 *   PARENT of the install root and break every projectPath-relative path
 *   (webview static root <projectPath>/lib/webview/pre). The tar layout must
 *   keep Theia's app-root convention.
 */
import {Command} from 'commander';
import {existsSync, mkdirSync} from 'node:fs';
import {join, resolve, dirname, isAbsolute, sep} from 'node:path';
import {die, defaultConfigPath, resolveConfig} from './config';
import {prepareHome} from './home';
import {spawnBackend} from './spawn';
import {startEdge, type BackendTarget, type BrandInfo} from './proxy';

// The bundle is emitted as CommonJS (.cjs), so the cjs `__filename` is available
// (an ESM `import.meta.url` would be undefined here). Install root = the dir
// that CONTAINS bin/ (this launcher), config/, backend/, plugins/ — one level
// up from bin/.
const __dirname = dirname(__filename);
declare const __filename: string;

// Install root = the dir that CONTAINS bin/ (this launcher), config/, backend/,
// plugins/. From the bundled <installRoot>/bin/theia-remote-server that is one
// level up from bin/. (If run unbundled from source, adjust here.)
const INSTALL_ROOT = resolve(__dirname, '..');

/** Loopback bind? (Everything else — '', '0.0.0.0', '::', LAN IPs — is
 * network-facing and gets the no-auth warning when auth is off.) */
function isLoopback(hostname: string): boolean {
    return hostname === 'localhost' || hostname === '::1' || hostname.startsWith('127.');
}

async function main() {
    const program = new Command();
    program
        .name('theia-remote-server')
        .description('theia-remote installable backend — TCP edge + one spawned self-contained Theia backend')
        .option('--config <path>', 'path to a server.yaml config', defaultConfigPath(INSTALL_ROOT))
        .option('--port <n>', 'edge listen port', v => parseInt(v, 10))
        .option('--hostname <host>', 'edge listen hostname')
        .option('--workspace <dir>', 'launch workspace directory')
        .option('--data-dir <dir>', 'persistent data root (<data-dir>/<prefix>/{config,workspace})')
        .showHelpAfterError();

    // 1. parse CLI (need --config before reading the file).
    program.parse(process.argv);
    const cli = program.opts();

    // 2. load the config file + resolve every key: CLI > config > built-in
    //    default (config.ts owns the chain; installRoot is an explicit param).
    const cfg = resolveConfig(cli, INSTALL_ROOT);

    // 3. node version gate (NOT bundled — fail fast with a clear message).
    const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
    if (nodeMajor < cfg.nodeMin) {
        die(`node >= ${cfg.nodeMin} required, found ${process.versions.node} (this launcher does not bundle node)`);
    }

    // 4. resolve backend entry + confirm the install root is populated.
    //    The CHILD's cwd = install root (app-root convention, step 5), so the
    //    entry must resolve INSIDE the install root — an outside entry would
    //    run against the wrong app root. The default 'lib/backend/main.js'
    //    ships in the archive right next to this launcher. (resolve() first,
    //    THEN the prefix check — a raw join would let '../..' sneak past
    //    startsWith.)
    const entryPath = resolve(isAbsolute(cfg.entry) ? cfg.entry : join(INSTALL_ROOT, cfg.entry));
    if (!entryPath.startsWith(INSTALL_ROOT + sep)) {
        die(`backend entry must live inside the install root: ${entryPath} is outside ${INSTALL_ROOT}`);
    }
    if (!existsSync(entryPath)) {
        die(`backend entry not found: ${entryPath} (is this an unpacked theia-remote-server archive?)`);
    }

    // 5. persistent home + the CHILD env (the launcher's own env stays clean).
    const {workspace, configDir} = prepareHome(cfg.dataDir, cfg.prefix, cfg.workspace);
    const childEnv: NodeJS.ProcessEnv = {...process.env};
    for (const [k, v] of Object.entries(cfg.env)) {
        childEnv[k] = typeof v === 'string' ? v.replaceAll('<installRoot>', INSTALL_ROOT) : v;
    }
    childEnv.THEIA_CONFIG_DIR = configDir;
    // (no gate env is set for the child: the artifact-internal WS gate stays
    //  vacant — the installable form's token check lives in the EDGE; the
    //  browser-facing B-route carrying system is the protocol §8 track.)

    // 5b. the backend's OWN log file. A directory we cannot create is a WARNING,
    //     not a failure: an edge without a log file beats no edge at all.
    let backendLogFile = cfg.backendLogFile;
    if (backendLogFile) {
        try {
            mkdirSync(dirname(backendLogFile), {recursive: true});
        } catch (e) {
            console.error(`[theia-remote-server] WARNING: cannot create the backend log directory for ${backendLogFile} — console only (${(e as Error).message})`);
            backendLogFile = '';
        }
    }

    console.log(`[theia-remote-server] edge starting → ${cfg.hostname}:${cfg.port} (workspace ${workspace})`);
    console.log(`[theia-remote-server] backend log → ${backendLogFile || 'console only (server.yaml backend.logFile: "off")'} (raw stdout/stderr → ${backendLogFile ? join(dirname(backendLogFile), 'backend.console.log') : 'the same console'})`);
    console.log(`[theia-remote-server] config ${cli.config} · data ${cfg.dataDir}/${cfg.prefix}`);
    if (cfg.authToken) {
        console.log('[theia-remote-server] auth: Bearer token on — every request (HTTP + WS) without credentials is rejected 401 (GET /brand stays pre-auth)');
    } else if (!isLoopback(cfg.hostname)) {
        console.error(`[theia-remote-server] WARNING: auth is OFF while the edge binds ${cfg.hostname} — anyone who can reach this port gets a full IDE. Set server.yaml auth.token.`);
    }

    // 6. bind the edge FIRST (EADDRINUSE fails in milliseconds, before
    //    spending a spawn), then spawn the backend. Requests arriving mid-boot
    //    park on the readiness promise — the boot window is seamless. The
    //    promise never rejects: a backend that dies before reporting is
    //    propagated by exit code (spawn.ts), not by this handle.
    let reportTarget!: (t: BackendTarget) => void;
    const backendTarget = new Promise<BackendTarget>(resolve => {
        reportTarget = resolve;
    });
    try {
        // The brand the edge serves pre-auth at GET /brand: the stamped
        // identity from server.yaml. Product = same string as the app-root
        // product.json name — the product the pair belongs to.
        const brand: BrandInfo = {
            product: 'theia-remote-server',
            platform: cfg.platform,
            identityVersion: cfg.identityVersion,
            deps: cfg.deps,
            ecore: cfg.ecore,
            edgecore: cfg.edgecore,
            code: cfg.code,
        };
        await startEdge({hostname: cfg.hostname, port: cfg.port, target: backendTarget, authToken: cfg.authToken, brand});
    } catch (e) {
        die(`edge cannot listen on ${cfg.hostname}:${cfg.port} — ${(e as Error).message}`);
    }
    backendTarget.then(t => {
        console.log(`[theia-remote-server] backend ready — edge forwarding → ${'host' in t ? `${t.host}:${t.port}` : t.path}`);
    });
    // The child's raw stdout/stderr: the same directory, its own file. Only the
    // edge's own lines are left on the console — one process, one stream.
    const backendConsoleLogFile = backendLogFile ? join(dirname(backendLogFile), 'backend.console.log') : '';
    spawnBackend({entryPath, workspace, installRoot: INSTALL_ROOT, env: childEnv, backendLogFile, backendConsoleLogFile, onTarget: reportTarget});

    // From here the edge serves; the launcher exits with the backend's exit
    // code (spawn.ts exit propagation) — a launcher that outlives its server
    // would be a zombie for systemd.
}

main().catch(e => die((e as Error).stack || String(e)));
