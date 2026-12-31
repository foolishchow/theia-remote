#!/usr/bin/env node
/**
 * check-install.mjs — runs install.sh against a local mirror and asserts the
 * contract it claims to implement.
 *
 * A gate, not a demo: every assertion below is a negative or a file-system
 * fact, because "the installer printed something" is not evidence. The mirror
 * is built from whatever `packages/theia/dist` currently holds, so the run is
 * about the shipped bytes rather than a fixture someone hand-maintained.
 *
 * Two artifacts are needed for upgrade/rollback. The second is produced here by
 * re-stamping the first inside the tarball and re-digesting it — a real second
 * release would be a build, and the point being tested is the swap, not the
 * build.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'packages', 'theia', 'dist');
const SCRIPT = path.join(ROOT, 'install.sh');
const pass = [];
const fail = [];
const check = (name, ok, detail = '') => (ok ? pass : fail).push(`${name}${detail ? ' — ' + detail : ''}`);

const sh = (args, opts = {}) => {
    const r = spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', cwd: ROOT, ...opts });
    return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};

if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    console.log('[check-install] skipped — no packages/theia/dist/manifest.json (run `make all` first)');
    process.exit(0);
}

const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
const CODE = manifest.identity.code;
const platform = `${process.platform}-${process.arch}`;
const entry = (manifest.servers ?? []).find((b) => `${b.platform}-${b.arch}` === platform);
if (!entry) {
    console.log(`[check-install] skipped — this dist has no ${platform} backend`);
    process.exit(0);
}

/** A free port, so a parallel run never fights this one. */
const freePort = () => new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address();
        srv.close(() => resolve(port));
    });
    srv.on('error', reject);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (url, ms = 30_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        try { const r = await fetch(url); if (r.ok) return r; } catch { /* not yet */ }
        await sleep(300);
    }
    return null;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-install-'));
const mirror = path.join(tmp, 'mirror');
const OLD = CODE;
const GEN = Number((CODE.match(/^b(\d+)/) ?? [])[1] ?? '1');
const NEW = `b${GEN}-aaaaaaaaaaaa`;
const TOKEN = 'gate-token-0123456789abcdef';
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** The fake unit's process: `/brand` on the port its own config names, reporting
 *  the code that config carries. `SYSTEMCTL_FAKE_CODE` overrides the code so the
 *  gate can drive the "ready:true from the wrong build" case. */
const FAKE_BRAND_JS = `require('http').createServer((q, s) => {
    s.setHeader('content-type', 'application/json');
    s.end(JSON.stringify({
        product: 'theia-remote-server', platform: 'linux', identityVersion: 2,
        deps: 'b2-fake', servercore: 'b2-fake', code: process.argv[3], ready: true,
    }) + '\\n');
}).listen(Number(process.argv[2]), '127.0.0.1');
`;

/** A fake `systemctl`: records every call, simulates unit state, and "starts" a
 *  unit by running the fake brand server above. It exists so the gate can assert
 *  the CALLS (was the running unit restarted?) without a user systemd bus — a CI
 *  runner does not have one, which is how this behaviour went untested. */
const SYSTEMCTL_SHIM = `#!/bin/sh
log="\${SYSTEMCTL_LOG:?}"
state="\${SYSTEMCTL_STATE:?}"
printf '%s\\n' "$*" >> "$log"
sub=""; unit=""
for a in "$@"; do
    case "$a" in
        --user|--quiet|-q|--now|--no-block) ;;
        -*) ;;
        *) if [ -z "$sub" ]; then sub="$a"; else unit="$a"; fi ;;
    esac
done
stop() {
    if [ -f "$state/$1.pid" ]; then
        kill "$(cat "$state/$1.pid")" 2>/dev/null || true
        rm -f "$state/$1.pid"
    fi
    rm -f "$state/$1.active"
}
start() {
    u="$1"
    # starting an active unit is a no-op in systemd, so it is one here too
    if [ -f "$state/$u.active" ] && kill -0 "$(cat "$state/$u.pid" 2>/dev/null)" 2>/dev/null; then
        return 0
    fi
    f="\${SYSTEMCTL_UNITDIR:?}/$u"
    [ -f "$f" ] || exit 5
    exec_start=$(sed -n 's/^ExecStart=//p' "$f" | head -1)
    cfg=$(printf '%s' "$exec_start" | sed -n 's/.*--config \\(.*\\)$/\\1/p')
    [ -f "$cfg" ] || exit 6
    code=$(sed -n 's/^code: //p' "$cfg" | head -1)
    [ -n "\${SYSTEMCTL_FAKE_CODE:-}" ] && code="$SYSTEMCTL_FAKE_CODE"
    port=$(sed -n 's/^  port: //p' "$cfg" | head -1)
    node "$SYSTEMCTL_SHIMDIR/fake-brand.js" "$port" "$code" </dev/null >/dev/null 2>&1 &
    printf '%s' "$!" > "$state/$u.pid"
    : > "$state/$u.active"
}
case "$sub" in
    daemon-reload) exit 0 ;;
    is-active) [ -f "$state/$unit.active" ] && exit 0 || exit 3 ;;
    enable) case "$*" in *--now*) start "$unit" ;; esac; exit 0 ;;
    disable) case "$*" in *--now*) stop "$unit" ;; esac; exit 0 ;;
    restart) stop "$unit"; start "$unit"; exit 0 ;;
    start) start "$unit"; exit 0 ;;
    stop) stop "$unit"; exit 0 ;;
esac
exit 0
`;

function buildMirror() {
    const dir = path.join(mirror, OLD);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(DIST, 'manifest.json'), path.join(dir, 'manifest.json'));
    fs.copyFileSync(path.join(DIST, entry.tar), path.join(dir, entry.tar));
    // The second release: same archive, re-stamped and re-digested. That is
    // enough to exercise the swap; it is not pretending to be a real build.
    const second = path.join(tmp, 'second');
    fs.mkdirSync(second, { recursive: true });
    execFileSync('tar', ['xzf', path.join(dir, entry.tar), '-C', second]);
    const cfg = path.join(second, 'config', 'server.yaml');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/^code: .*$/m, `code: ${NEW}`));
    const inner = path.join(second, 'manifest.json');
    if (fs.existsSync(inner)) {
        const p = JSON.parse(fs.readFileSync(inner, 'utf8'));
        p.identity.code = NEW;
        fs.writeFileSync(inner, `${JSON.stringify(p, null, 2)}\n`);
    }
    const newName = entry.tar.replace(OLD, NEW);
    fs.mkdirSync(path.join(mirror, NEW), { recursive: true });
    execFileSync('tar', ['czf', path.join(mirror, NEW, newName), '-C', second, '.']);
    const newManifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    newManifest.identity.code = NEW;
    newManifest.servers = newManifest.servers.map((b) =>
        (b.tar === entry.tar ? { ...b, tar: newName, sha256: `sha256:${sha(path.join(mirror, NEW, newName))}` } : b));
    // The same tarball under the old name too: the stamp test needs a download
    // that succeeds and an archive that still says something else.
    fs.copyFileSync(path.join(dir, entry.tar), path.join(mirror, NEW, entry.tar));
    fs.writeFileSync(path.join(mirror, NEW, 'manifest.json'), `${JSON.stringify(newManifest, null, 2)}\n`);

    const index = {
        schemaVersion: 1,
        current: OLD,
        releases: [
            { version: '0.0.9', code: OLD, date: '2026-12-21', generation: Number((OLD.match(/^b(\d+)/) ?? [])[1] ?? 1), platforms: [platform] },
            { version: '0.0.2', code: 'v0.0.2', date: '2026-12-20', generation: 0, platforms: [platform], legacy: true },
        ],
    };
    fs.writeFileSync(path.join(mirror, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
    // A third code, in a different generation, with no artifact behind it: the
    // refusal must happen on the index's word alone, before any download.
    const cross = { ...index, current: `b${GEN + 1}-bbbbbbbbbbbb` };
    fs.writeFileSync(path.join(mirror, 'index-cross.json'), `${JSON.stringify(cross, null, 2)}\n`);
}

const base = ['--source', `file://${mirror}`, '--index', `file://${mirror}/index.json`];

try {
    buildMirror();

    // ── the two positive paths must produce the same tree ───────────────────
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    const data = path.join(tmp, 'data');
    const ra = sh([...base, '--prefix', a, '--data-dir', data, '--port', '3399', '--token', TOKEN]);
    const rb = sh(['--source', `file://${mirror}`, '--code', OLD, '--prefix', b, '--data-dir', data, '--port', '3399', '--token', TOKEN]);
    check('default install succeeds', ra.code === 0, `exit ${ra.code}: ${ra.out.trim().split('\n').slice(-1)}`);
    check('pinned install succeeds', rb.code === 0, `exit ${rb.code}`);
    const sameTree = fs.existsSync(a) && spawnSync('diff', ['-r', a, b]).status === 0;
    check('a default install and a pinned install are the same tree, file for file', sameTree);
    check('the three keys are printed before the download',
        /\[install\] keys\s+deps .+ servercore .+/.test(ra.out)
        && ra.out.indexOf('[install] keys') < ra.out.indexOf('installed '), ra.out.split('\n')[1] ?? '');
    const cfgA = fs.readFileSync(path.join(a, 'config', 'server.yaml'), 'utf8');
    check('the config is patched, not overwritten', /^  port: 3399$/m.test(cfgA) && /^  dataDir: /m.test(cfgA) && cfgA.includes(`identityVersion: ${manifest.identity.identityVersion}`));
    check('the config is 0600', (fs.statSync(path.join(a, 'config', 'server.yaml')).mode & 0o777) === 0o600);

    // ── idempotence: same code, same config, zero change ────────────────────
    const before = sha(path.join(a, 'config', 'server.yaml'));
    const idem = sh([...base, '--prefix', a, '--data-dir', data, '--port', '3399']);
    check('re-running the same code is a no-op',
        idem.code === 0 && /already at/.test(idem.out) && sha(path.join(a, 'config', 'server.yaml')) === before,
        idem.out.trim().split('\n').slice(-1));

    // ── upgrade, then rollback, with the same verb ──────────────────────────
    const up = sh(['--source', `file://${mirror}`, '--code', NEW, '--prefix', a, '--port', '3399']);
    check('upgrade swaps the tree and keeps one .old-<code>',
        up.code === 0 && fs.existsSync(`${a}.old-${OLD}`) && JSON.parse(fs.readFileSync(path.join(a, 'manifest.json'), 'utf8')).identity.code === NEW,
        `exit ${up.code}`);
    check('upgrade keeps the config (the token survives)', fs.readFileSync(path.join(a, 'config', 'server.yaml'), 'utf8').includes(TOKEN));
    const back = sh([...base, '--code', OLD, '--prefix', a, '--port', '3399']);
    check('rollback is the same verb with the old code',
        back.code === 0 && JSON.parse(fs.readFileSync(path.join(a, 'manifest.json'), 'utf8')).identity.code === OLD
        && fs.existsSync(`${a}.old-${NEW}`) && !fs.existsSync(`${a}.old-${OLD}`),
        `exit ${back.code}`);

    // ── negatives: each family, and nothing written ─────────────────────────
    const before_neg = fs.readdirSync(tmp).length;
    const unknown = sh([...base, '--prefix', path.join(tmp, 'n1'), '--version', '9.9.9']);
    check('an unknown label is refused with the labels that exist',
        unknown.code === 3 && /no release labelled 9\.9\.9/.test(unknown.out) && /0\.0\.9/.test(unknown.out), `exit ${unknown.code}`);
    const legacy = sh([...base, '--prefix', path.join(tmp, 'n2'), '--version', '0.0.2']);
    check('a legacy release is refused as un-pairable', legacy.code === 4 && /before the four keys/.test(legacy.out), `exit ${legacy.code}`);
    const shape = sh([...base, '--prefix', path.join(tmp, 'n3'), '--code', 'b1-NOPE']);
    check('a malformed code is refused before any URL is built', shape.code === 3, `exit ${shape.code}`);
    const cross = sh(['--source', `file://${mirror}`, '--index', `file://${mirror}/index-cross.json`, '--prefix', a]);
    check('a cross-generation default stops instead of upgrading',
        cross.code === 4 && /crossing generations is a hard break/.test(cross.out), `exit ${cross.code}`);
    const v3 = path.join(tmp, 'v3.json');
    const v3m = JSON.parse(fs.readFileSync(path.join(mirror, OLD, 'manifest.json'), 'utf8'));
    v3m.schemaVersion = 3;
    fs.writeFileSync(v3, JSON.stringify(v3m));
    const old = sh(['--manifest', v3, '--source', `file://${mirror}`, '--prefix', path.join(tmp, 'n4')]);
    check('an old manifest is a manifest refusal, not a best effort', old.code === 3 && /unsupported schemaVersion 3/.test(old.out), `exit ${old.code}`);
    const v5 = path.join(tmp, 'v5.json');
    const v5m = JSON.parse(fs.readFileSync(path.join(mirror, OLD, 'manifest.json'), 'utf8'));
    v5m.schemaVersion = 5;
    fs.writeFileSync(v5, JSON.stringify(v5m));
    const old5 = sh(['--manifest', v5, '--source', `file://${mirror}`, '--prefix', path.join(tmp, 'n4b')]);
    check('the previous schema (5) is refused too — the rename is a break, not a tolerance',
        old5.code === 3 && /unsupported schemaVersion 5/.test(old5.out), `exit ${old5.code}`);
    const oldShape = path.join(tmp, 'oldshape.json');
    const om = JSON.parse(fs.readFileSync(path.join(mirror, OLD, 'manifest.json'), 'utf8'));
    // the pre-rename shape, schema number bumped so the key names are the thing on trial
    om.pair = om.identity; delete om.identity;
    om.launcher = om.server; delete om.server;
    om.backends = om.servers; delete om.servers;
    fs.writeFileSync(oldShape, JSON.stringify(om));
    const oldKey = sh(['--manifest', oldShape, '--source', `file://${mirror}`, '--prefix', path.join(tmp, 'n4c')]);
    check('a pre-rename manifest (pair/launcher/backends) is refused by its key names',
        oldKey.code === 4 && /carries no code/.test(oldKey.out), `exit ${oldKey.code}`);
    const keyless = path.join(tmp, 'nokeys.json');
    const km = JSON.parse(fs.readFileSync(path.join(mirror, OLD, 'manifest.json'), 'utf8'));
    for (const k of ['deps', 'servercore']) delete km.identity[k];
    fs.writeFileSync(keyless, JSON.stringify(km));
    const nk = sh(['--manifest', keyless, '--source', `file://${mirror}`, '--prefix', path.join(tmp, 'n5')]);
    check('a keyless manifest is a pairing refusal, separately named',
        nk.code === 4 && /missing: deps servercore/.test(nk.out), `exit ${nk.code}`);
    const stampMismatch = path.join(tmp, 'stamp.json');
    const sm = JSON.parse(fs.readFileSync(path.join(mirror, OLD, 'manifest.json'), 'utf8'));
    sm.identity.code = NEW;
    sm.servers = sm.servers.map((x) => (x.tar === entry.tar ? { ...x, tar: entry.tar } : x));
    fs.writeFileSync(stampMismatch, JSON.stringify(sm));
    const stamp = sh(['--manifest', stampMismatch, '--source', `file://${mirror}`, '--prefix', path.join(tmp, 'n6')]);
    check('an archive stamped with another code is refused', stamp.code === 4 && /built from a different tree/.test(stamp.out), `exit ${stamp.code}`);
    check('none of the refusals wrote an install root',
        ['n1', 'n2', 'n3', 'n4', 'n4b', 'n4c', 'n5', 'n6'].every((n) => !fs.existsSync(path.join(tmp, n))) && fs.readdirSync(tmp).length >= before_neg);

    // ── integrity: a corrupted tarball, and no half-install left behind ─────
    const bad = path.join(tmp, 'mirror-bad');
    fs.cpSync(mirror, bad, { recursive: true });
    const badTar = path.join(bad, OLD, entry.tar);
    const bytes = fs.readFileSync(badTar);
    bytes[5000] ^= 0xff;
    fs.writeFileSync(badTar, bytes);
    const corrupt = sh(['--source', `file://${bad}`, '--code', OLD, '--prefix', path.join(tmp, 'c1')]);
    check('a corrupted tarball is an integrity refusal',
        corrupt.code === 5 && /sha256 mismatch/.test(corrupt.out), `exit ${corrupt.code}`);
    check('the corrupted run leaves nothing behind (no root, no .new-*)',
        !fs.existsSync(path.join(tmp, 'c1')) && !fs.existsSync(path.join(tmp, `c1.new-${OLD}`)));

    // ── an installed server really answers /brand ─────────────────────────────
    const port = await freePort();
    const edgeRoot = path.join(tmp, 'edge');
    const ri = sh([...base, '--prefix', edgeRoot, '--data-dir', path.join(tmp, 'edge-data'), '--port', String(port), '--token', TOKEN]);
    let brand = null;
    let child = null;
    if (ri.code === 0) {
        child = spawn(path.join(edgeRoot, 'bin', 'theia-remote-server'), ['--port', String(port)],
            { env: { ...process.env, PATH: process.env.PATH }, stdio: 'ignore' });
        // `/brand` answers before the runtime is up (that is what makes it
        // pre-auth), so the assertion is `ready:true`, not "the URL responded".
        const deadline = Date.now() + 60_000;
        while (Date.now() < deadline) {
            try {
                const r = await fetch(`http://127.0.0.1:${port}/brand`);
                if (r.ok) { const j = await r.json(); if (j.ready === true) { brand = j; break; } brand = j; }
            } catch { /* not listening yet */ }
            await sleep(500);
        }
    }
    check('/brand answers with the three keys and ready:true',
        brand !== null && brand.ready === true && brand.code === OLD && Boolean(brand.deps && brand.servercore),
        brand ? `code ${brand.code}` : `install exit ${ri.code} / no /brand`);
    if (child) {
        const tok = fs.readFileSync(path.join(edgeRoot, 'config', 'server.yaml'), 'utf8').match(/^  token: "(.+)"$/m)?.[1];
        const unauth = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.status).catch(() => 0);
        const auth = await fetch(`http://127.0.0.1:${port}/`, { headers: { authorization: `Bearer ${tok}` } })
            .then((r) => r.status).catch(() => 0);
        check('the edge requires the token the installer wrote', unauth === 401 && auth !== 401, `no token ${unauth} · token ${auth}`);
        child.kill('SIGTERM');
        await sleep(1500);
    }

    // ── a pinned digest is honoured, and a label resolves ───────────────────
    const wrongPin = sh([...base, '--code', OLD, '--prefix', path.join(tmp, 'p1'), '--sha256', 'deadbeef']);
    check('--sha256 pins the bytes: a wrong digest is an integrity refusal',
        wrongPin.code === 5 && /sha256 mismatch/.test(wrongPin.out), `exit ${wrongPin.code}`);
    const byLabel = path.join(tmp, 'l1');
    const labelled = sh([...base, '--prefix', byLabel, '--data-dir', data, '--port', '3399', '--token', TOKEN, '--version', '0.0.9']);
    check('--version resolves through the index to the same tree',
        labelled.code === 0 && spawnSync('diff', ['-r', byLabel, b]).status === 0, `exit ${labelled.code}`);

    // ── preflight: every refusal happens before anything is written (R-7.1/7.2) ─
    {
        const port = await freePort();
        const holder = net.createServer();
        await new Promise((r) => holder.listen(port, '127.0.0.1', r));
        const taken = sh([...base, '--code', OLD, '--prefix', path.join(tmp, 'p1'), '--port', String(port)]);
        holder.close();
        check('a taken port is refused with a prescription, before anything is written',
            taken.code === 7 && /already in use/.test(taken.out) && /--port/.test(taken.out)
            && !fs.existsSync(path.join(tmp, 'p1')), `exit ${taken.code}`);

        const shim = path.join(tmp, 'shim');
        fs.mkdirSync(shim, { recursive: true });
        fs.writeFileSync(path.join(shim, 'node'),
            `#!/bin/sh\ncase "$*" in *process.versions.node*) echo 18; exit 0;; esac\nexec "${process.execPath}" "$@"\n`,
            { mode: 0o755 });
        const low = sh([...base, '--code', OLD, '--prefix', path.join(tmp, 'p2'), '--port', String(await freePort())],
            { env: { ...process.env, PATH: `${shim}:${process.env.PATH}` } });
        check('node below the release floor is refused, with both numbers',
            low.code === 7 && /node 18/.test(low.out) && /\b24\b/.test(low.out)
            && !fs.existsSync(path.join(tmp, 'p2')), `exit ${low.code}`);
    }

    // ── two archives that pass the digest and must still be refused ─────────
    // A digest proves the bytes arrived; it says nothing about what is inside.
    // Both fixtures are re-digested on purpose, so the only reason to refuse is
    // the content: a duplicated config key, and a server that is not the one
    // the manifest names.
    const variant = (name, mutate) => {
        const dir = path.join(tmp, `mirror-${name}`, OLD);
        fs.mkdirSync(dir, { recursive: true });
        const tree = path.join(tmp, `tree-${name}`);
        fs.mkdirSync(tree, { recursive: true });
        execFileSync('tar', ['xzf', path.join(DIST, entry.tar), '-C', tree]);
        mutate(tree);
        execFileSync('tar', ['czf', path.join(dir, entry.tar), '-C', tree, '.']);
        const m = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
        m.servers = m.servers.map((b) => (b.tar === entry.tar ? { ...b, sha256: `sha256:${sha(path.join(dir, entry.tar))}` } : b));
        fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(m, null, 2)}\n`);
        return dir;
    };

    const dupDir = variant('dup', (tree) => {
        const cfg = path.join(tree, 'config', 'server.yaml');
        fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/^  port: .*$/m, (line) => `${line}\n${line}`));
    });
    const dup = sh(['--manifest', path.join(dupDir, 'manifest.json'), '--source', `file://${path.dirname(dupDir)}`,
        '--prefix', path.join(tmp, 'd1'), '--port', String(await freePort())]);
    check('a config with a duplicated key is refused, with the count and a suggested value',
        dup.code === 3 && /2 lines matching/.test(dup.out) && /suggested value/.test(dup.out)
        && !fs.existsSync(path.join(tmp, 'd1')), `exit ${dup.code}`);

    const tamperDir = variant('launcher', (tree) => {
        fs.appendFileSync(path.join(tree, 'bin', 'theia-remote-server'), '\n// not the shipped bytes\n');
    });
    const tampered = sh(['--manifest', path.join(tamperDir, 'manifest.json'), '--source', `file://${path.dirname(tamperDir)}`,
        '--prefix', path.join(tmp, 'l2'), '--port', String(await freePort())]);
    check('a launcher that is not the one the manifest names is refused as integrity',
        tampered.code === 5 && /launcher sha256 mismatch/.test(tampered.out)
        && !fs.existsSync(path.join(tmp, 'l2')), `exit ${tampered.code}`);

    // ── service: launchd gets a runtime proof; systemd gets a refusal or an
    //    honest skip, because a gate that pretends is worse than no gate ─────
    const LABEL = 'io.github.foolishchow.theia-remote-server';
    const PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
    const uid = process.getuid();
    const reachable = (url) => fetch(url).then((r) => r.ok).catch(() => false);

    if (process.platform === 'darwin') {
        const port2 = await freePort();
        const root2 = path.join(tmp, 'svc');
        try {
            const si = sh([...base, '--code', OLD, '--prefix', root2, '--port', String(port2), '--service', 'launchd']);
            const printed = spawnSync('launchctl', ['print', `gui/${uid}/${LABEL}`], { encoding: 'utf8' });
            check('--service launchd loads an agent that is running',
                si.code === 0 && printed.status === 0 && /state = running/.test(printed.stdout), `exit ${si.code}`);
            check('the installer calls the service up only after ready:true',
                /service ready at/.test(si.out) && si.out.indexOf('ready:true') === -1, 'self-proof ran');
            spawnSync('launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
            await sleep(2500);
            check('a booted-out agent stops serving', (await reachable(`http://127.0.0.1:${port2}/brand`)) === false);
            // The bug this assertion exists for: "same code ⇒ nothing to do" used
            // to answer an operator whose service was down with "nothing to do".
            const again = sh([...base, '--code', OLD, '--prefix', root2, '--port', String(port2), '--service', 'launchd']);
            check('re-running with --service restarts a stopped agent (the tree is not the promise)',
                again.code === 0 && /nothing to unpack/.test(again.out) && /service ready at/.test(again.out), `exit ${again.code}`);
            const un = sh(['uninstall', '--prefix', root2]);
            check('uninstall stops the agent and removes the tree and the plist',
                un.code === 0 && !fs.existsSync(root2) && !fs.existsSync(PLIST), `exit ${un.code}`);
        } finally {
            spawnSync('launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
            fs.rmSync(PLIST, { force: true });
        }
        const wrong = sh([...base, '--prefix', path.join(tmp, 's1'), '--service', 'systemd']);
        check('--service systemd on macOS is refused, not attempted',
            wrong.code === 7 && /needs Linux/.test(wrong.out), `exit ${wrong.code}`);
    } else {
        const wrong = sh([...base, '--prefix', path.join(tmp, 's2'), '--service', 'launchd']);
        check('--service launchd off macOS is refused, not attempted',
            wrong.code === 7 && /needs macOS/.test(wrong.out), `exit ${wrong.code}`);

        // ── systemd: driven by a fake `systemctl`, so the gate needs no user
        //    bus (a CI runner does not have one) and can assert the CALLS, not
        //    just that a unit file was written. The fake also serves /brand on
        //    the port its config names, so `wait_ready` is exercised for real.
        const sdHome = path.join(tmp, 'sd-home');
        const shimDir = path.join(tmp, 'systemctl-shim');
        const stateDir = path.join(tmp, 'systemctl-state');
        const callLog = path.join(tmp, 'systemctl.log');
        fs.mkdirSync(shimDir, { recursive: true });
        fs.mkdirSync(stateDir, { recursive: true });
        fs.writeFileSync(path.join(shimDir, 'fake-brand.js'), FAKE_BRAND_JS);
        fs.writeFileSync(path.join(shimDir, 'systemctl'), SYSTEMCTL_SHIM, { mode: 0o755 });
        const svcEnv = (extra = {}) => ({
            ...process.env,
            PATH: `${shimDir}:${process.env.PATH}`,
            HOME: sdHome,
            SYSTEMCTL_LOG: callLog,
            SYSTEMCTL_STATE: stateDir,
            SYSTEMCTL_UNITDIR: path.join(sdHome, '.config', 'systemd', 'user'),
            SYSTEMCTL_SHIMDIR: shimDir,
            ...extra,
        });
        const calls = () => (fs.existsSync(callLog)
            ? fs.readFileSync(callLog, 'utf8').trim().split('\n').filter(Boolean) : []);
        const resetCalls = () => fs.writeFileSync(callLog, '');
        const sdPort = await freePort();
        const sdRoot = path.join(tmp, 'sd-srv');
        const sdData = path.join(tmp, 'sd-data');
        const svcArgs = (code, root, port) => [...base, '--code', code, '--prefix', root,
            '--data-dir', sdData, '--port', String(port), '--token', TOKEN, '--service', 'systemd'];

        // ① a fresh install: the unit is enabled and started, and nothing was
        //   restarted — there was nothing to restart.
        resetCalls();
        const fresh = sh(svcArgs(OLD, sdRoot, sdPort), { env: svcEnv() });
        const freshCalls = calls();
        check('a fresh --service systemd install enables the unit and reports it ready',
            fresh.code === 0 && /service ready at/.test(fresh.out), `exit ${fresh.code}`);
        check('a fresh install starts the unit and does not restart it (nothing was running)',
            freshCalls.some((c) => /enable --now/.test(c)) && !freshCalls.some((c) => /restart/.test(c)),
            freshCalls.join(' | '));
        const unitPath = path.join(sdHome, '.config', 'systemd', 'user', 'theia-remote-server.service');
        if (fs.existsSync(unitPath)) {
            const text = fs.readFileSync(unitPath, 'utf8');
            check('the systemd unit names the binary, the config, node on PATH and Restart=always',
                /ExecStart=.*bin\/theia-remote-server --config /.test(text) && /Environment="PATH=/.test(text)
                && /Restart=always/.test(text) && /WantedBy=default.target/.test(text));
        } else {
            check('the systemd unit was written', false, 'no unit file');
        }

        // ② same code, same config: the tree is not the promise, the service is —
        //   but nothing changed, so nothing is restarted either.
        resetCalls();
        const idemSvc = sh(svcArgs(OLD, sdRoot, sdPort), { env: svcEnv() });
        check('a re-run with --service checks the service without restarting it',
            idemSvc.code === 0 && /nothing to unpack/.test(idemSvc.out)
            && !calls().some((c) => /restart/.test(c)), `exit ${idemSvc.code} · ${calls().join(' | ')}`);

        // ③ the upgrade. `enable --now` is a no-op for a unit that is ALREADY
        //   active, so without an explicit restart the old server keeps
        //   answering /brand — and `wait_ready` must not accept it, because it
        //   answers ready:true for the code that is being replaced.
        resetCalls();
        const sdUp = sh(svcArgs(NEW, sdRoot, sdPort), { env: svcEnv() });
        const upCalls = calls();
        const iEnable = upCalls.findIndex((c) => /enable/.test(c));
        const iRestart = upCalls.findIndex((c) => /restart/.test(c));
        check('an upgrade RESTARTS the running unit (enable --now would leave the old process alive)',
            sdUp.code === 0 && iRestart >= 0 && iRestart > iEnable, upCalls.join(' | '));
        check('the upgrade is not reported ready until /brand answers the NEW code',
            sdUp.code === 0 && JSON.parse(fs.readFileSync(path.join(sdRoot, 'manifest.json'), 'utf8')).identity.code === NEW,
            `exit ${sdUp.code}`);

        // ④ the other half, on its own: a server that says ready:true but is a
        //   DIFFERENT build must not be called ready. This is the assertion
        //   that makes ③ mean something — ③ would pass on the restart alone.
        const wrongCode = sh(svcArgs(OLD, path.join(tmp, 'sd-bad'), await freePort()),
            { env: svcEnv({ SYSTEMCTL_FAKE_CODE: 'b2-000000000000' }) });
        check('ready:true from the WRONG code is not "ready" — the installer refuses and names both',
            wrongCode.code === 7 && /never reported ready for /.test(wrongCode.out)
            && wrongCode.out.includes(OLD) && /b2-000000000000/.test(wrongCode.out),
            `exit ${wrongCode.code}`);

        // the fake servers are children of this gate; nothing may outlive it
        for (const f of fs.existsSync(stateDir) ? fs.readdirSync(stateDir) : []) {
            if (!f.endsWith('.pid')) continue;
            try { process.kill(Number(fs.readFileSync(path.join(stateDir, f), 'utf8'))); } catch { /* gone */ }
        }
    }

    // ── the surface: a dry run writes nothing, and the verbs stay narrow ────
    const dry = sh([...base, '--prefix', path.join(tmp, 'd1'), '--dry-run']);
    check('--dry-run plans without writing', dry.code === 0 && /dry run/.test(dry.out) && !fs.existsSync(path.join(tmp, 'd1')));
    const help = sh(['--help']);
    // The verbs, not every word in the prose: "install or upgrade" is a sentence,
    // `sh install.sh upgrade` would be a verb, and only the second is forbidden.
    const verbs = help.out.split('\n')
        .map((l) => /^\s+sh install\.sh\s+(\S+)/.exec(l))
        .filter(Boolean)
        .map((m) => (m[1].startsWith('[') ? 'install' : m[1]));
    check('--help offers install/uninstall only',
        verbs.join(',') === 'install,uninstall', verbs.join(',') || 'no verbs');
    check('--help names the three inputs', /--manifest/.test(help.out) && /--code/.test(help.out) && /--version/.test(help.out));
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

for (const p of pass) console.log(`PASS  ${p}`);
for (const f of fail) console.log(`FAIL  ${f}`);
console.log(`\n[check-install] ${pass.length} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
