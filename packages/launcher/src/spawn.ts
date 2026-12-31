/**
 * spawn.ts — the runtime lifecycle: spawn + readiness + signal/exit plumbing.
 *
 * The server is the EDGE (proxy.ts) + supervisor-LITE; the runtime is a
 * CHILD process on an internal-only Unix domain socket (`--socket-path` —
 * carried by patches/@theia/core+<pinned version>.patch — currently
 * core+1.78.0.patch; the file name tracks the pin, so a version bump makes
 * patch-package fail loudly rather than silently skip — since the Theia
 * version line has no socketPath upstream). The in-process form (owner 2026-12-11) was
 * retired when auth moved to the server (owner 2026-12-12 — that decision
 * predated the auth design): a network-facing server parsing untrusted input
 * deserves a process boundary from the app it fronts (the code-server shape),
 * and the server stops self-proxying — two event loops, one each.
 *
 * Reuses Theia's own electron-style spawn protocol instead of inventing one:
 *   - readiness: the generated src-gen main.js process.send()s
 *     server.address() when spawned with an ipc channel — stdio [...,'ipc']
 *     is all it takes (a UDS listener's address() is the PATH STRING);
 *   - orphan protection: @theia/core's checkParentAlive() polls
 *     THEIA_PARENT_PID at load — we set it, so a SIGKILLed server still
 *     takes the runtime down (stock mechanism, zero code).
 *
 * The socket path is PID-SCOPED in the OS temp dir: self-cleaning by name (a
 * leftover file belongs to a previous boot's pid — unlink best-effort guards
 * pid reuse), never collides between launchers, and needs no admin-visible
 * persistent state. win32 = named pipe (`\\.\pipe\...`), same
 * net.connect/http.request API, vanishes with the process.
 *
 * Discipline: NO restart policy here — runtime death propagates 1:1 (same
 * exit code) and signals are forwarded; liveness/restart is systemd/launchd's
 * jurisdiction (the server must not become a mini-init). Theia's own
 * graceful shutdown handlers run on the forwarded signal; if the child ever
 * ignores it, the supervisor above us (systemd) still has its
 * KillMode/TimeoutStopSec teeth, and the runtime dies with us regardless
 * (THEIA_PARENT_PID).
 */
import {spawn} from 'node:child_process';
import {closeSync, existsSync, openSync, renameSync, unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {BackendTarget} from './proxy';

/** The internal listener's address: UDS on POSIX, named pipe on win32. */
export function internalListenPath(): string {
    return process.platform === 'win32'
        ? `\\\\.\\pipe\\theia-remote-${process.pid}`
        : join(tmpdir(), `theia-remote-${process.pid}.sock`);
}

export interface SpawnOptions {
    /** Absolute entry path, inside the install root (cli.ts gate). */
    entryPath: string;
    /** Launch workspace (P-011's positional param; the server spawns with
     *  --socket-path instead of the shell-facing --port/--hostname flags —
     *  it is an INTERNAL consumer, not a manifest.json shell). */
    workspace: string;
    /** Child cwd — the app-root convention (projectPath derivation). */
    installRoot: string;
    /** COMPLETE child env, pre-assembled (cli.ts) — not a patch set. */
    env: NodeJS.ProcessEnv;
    /** Theia's own log sink (cli.ts resolves it): absolute path, '' = none.
     *  Runtime-only lines, rotated per start by Theia itself. */
    backendLogFile: string;
    /** Where the child's stdout/stderr go instead of this console (cli.ts
     *  derives it next to backendLogFile). '' = inherit (console only). */
    backendConsoleLogFile: string;
    /** Receives the runtime's reported bind (IPC addressInfo). */
    onTarget: (target: BackendTarget) => void;
}

export function spawnBackend(o: SpawnOptions): void {
    const listenPath = internalListenPath();
    try {
        // Best-effort: a stale file from pid reuse would make listen EADDRINUSE.
        unlinkSync(listenPath);
    } catch { /* absent = the normal case */ }
    // `--log-file` is a TEE: Theia prints to the console AND writes the file, so
    // an inherited stdio would keep spraying the runtime's lines into the server's
    // stream — the very interleaving this feature exists to remove. The child's
    // stdout/stderr therefore go to their own file. What lands there and not in
    // `runtime.log` is exactly what Theia's ILogger sink does not carry: the
    // generated entry's raw progress lines and third-party warnings.
    const consoleFd = o.backendConsoleLogFile ? openRotatedFd(o.backendConsoleLogFile) : undefined;
    const child = spawn(process.execPath, [
        o.entryPath,
        o.workspace,                  // P-011 positional, unchanged
        '--socket-path', listenPath,  // internal-only — the server forwards to it
        // Theia's own log sink (@theia/core logger-cli-contribution): the
        // BACKEND's lines land in this file, and Theia rotates it per start
        // (the previous file is renamed `<name>.<time>.old`). The EDGE's own
        // lines deliberately do NOT go here — they stay on the server console,
        // which is what makes the two logs separable at all (stdio is
        // inherited, so both used to land in one stream).
        ...(o.backendLogFile ? ['--log-file', o.backendLogFile] : []),
    ], {
        cwd: o.installRoot,
        env: {...o.env, THEIA_PARENT_PID: String(process.pid)},
        stdio: ['ignore', consoleFd ?? 'inherit', consoleFd ?? 'inherit', 'ipc'],
    });

    // The child inherited its own dup of the fd; the parent's copy is dead weight.
    if (consoleFd !== undefined) {
        try { closeSync(consoleFd); } catch { /* already gone */ }
    }

    // Readiness: the UDS/named-pipe listener's address() is the path string
    // (src-gen main.js process.send's it verbatim).
    child.on('message', (addressInfo: unknown) => {
        if (typeof addressInfo === 'string') {
            o.onTarget({path: addressInfo});
        } else if (addressInfo && typeof (addressInfo as {port?: unknown}).port === 'number') {
            o.onTarget({host: '127.0.0.1', port: (addressInfo as {port: number}).port});
        }
    });

    // Spawn-time failure (entry vanished between gate and spawn, etc.).
    child.on('error', e => {
        console.error(`[theia-remote-server] backend spawn failed: ${e.message}`);
        process.exit(1);
    });

    // Signals: forward and let the runtime's graceful handlers run.
    // (A terminal Ctrl-C delivers SIGINT to the whole foreground group, so
    // the child may already have it — the duplicate kill is harmless.)
    let stopping = false;
    const forward = (sig: NodeJS.Signals): void => {
        stopping = true;
        child.kill(sig);
    };
    process.on('SIGINT', () => forward('SIGINT'));
    process.on('SIGTERM', () => forward('SIGTERM'));

    // Exit propagation 1:1: our own shutdown → clean 0; runtime death → its
    // code (signal death without a code → 1). No restart, no retry. The
    // socket FILE outlives a dead listener (SIGKILL leaves it behind) —
    // unlink best-effort before exiting; the pre-spawn unlink above is the
    // pid-reuse backstop.
    child.on('exit', (code, _signal) => {
        try {
            unlinkSync(listenPath);
        } catch { /* win32 named pipe / already gone */ }
        process.exit(stopping ? 0 : (code ?? 1));
    });
}

/** Open `path` for append after rotating any previous file to `<path>.<iso>.old`
 *  — the same rule Theia applies to its own log file, so a restart never
 *  overwrites the run you are trying to read. undefined = could not open; the
 *  caller then falls back to inheriting the console (loudly, see below). */
function openRotatedFd(path: string): number | undefined {
    try {
        if (existsSync(path)) {
            renameSync(path, `${path}.${new Date().toISOString().replace(/:/g, '-')}.old`);
        }
        return openSync(path, 'a');
    } catch (e) {
        console.error(`[theia-remote-server] WARNING: cannot open ${path} — the backend's console stays on the edge console (${(e as Error).message})`);
        return undefined;
    }
}
