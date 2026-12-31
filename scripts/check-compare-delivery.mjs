#!/usr/bin/env node
/**
 * check-compare-delivery.mjs — the re-ship gate must be able to PASS.
 *
 * `compare-delivery.mjs` decides whether a re-published `code` still ships the
 * same delivery. Its tier 1 listed `manifest.json` among the byte-identical assets
 * while tier 2 explicitly allows the darwin/win32 tars' native binaries to
 * drift — and `manifest.json` records the sha256 of those very tars. The gate could
 * therefore never pass on a re-ship: it failed on the one thing it exists to
 * allow, and the message blamed `manifest.json` instead of the drift. It went
 * unnoticed because a re-ship is rare (b2 was the second release ever, and the
 * first re-ship attempt) and nothing exercised the script without a published
 * release to compare against.
 *
 * So this gate exercises it directly: synthetic delivery sets, in a temp
 * directory, one property per case. Both directions — the cases that must pass
 * and the cases that must fail — because a comparison tool that passes
 * everything is as broken as one that passes nothing.
 *
 * usage: node scripts/check-compare-delivery.mjs
 * exit: 0 = the gate behaves · 1 = it does not
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/compare-delivery.mjs');
const tar = createRequire(path.join(ROOT, 'noop.js'))('tar');

const CODE = 'b2-0123456789ab';
const PLATFORMS = [
    { platform: 'linux', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
    { platform: 'darwin', arch: 'arm64' },
    { platform: 'darwin', arch: 'x64' },
    { platform: 'win32', arch: 'x64' },
];
const PURE = new Set(['linux', 'freebsd', 'openbsd', 'alpine', 'aix']);

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
    if (ok) { passed += 1; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
    else { failed += 1; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

const sha256 = (file) => 'sha256:' + createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-delivery-'));

/** A synthetic delivery set: manifest.json + frontend.tgz + five install tars. The
 *  pure-JS tars are dummy bytes (tier 1 compares bytes and never unpacks), the
 *  darwin/win32 ones are real tars because tier 2 unpacks them. */
function makeSet(dir, opts = {}) {
    const {
        code = CODE,
        deps = 'b2-aaaaaaaaaaaa',
        servercore = 'b2-bbbbbbbbbbbb',
        frontend = 'frontend-bytes',
        linux = 'linux-bytes',
        native = 'native-a',
        omit = null,
    } = opts;
    fs.mkdirSync(dir, { recursive: true });
    const backends = [];
    for (const { platform, arch } of PLATFORMS) {
        const label = `${platform}-${arch}`;
        if (label === omit) continue;
        const name = `theia-remote-server-${code}-${label}.tar.gz`;
        const file = path.join(dir, name);
        if (PURE.has(platform)) {
            fs.writeFileSync(file, linux);
        } else {
            const src = path.join(tmp, `src-${Math.random().toString(36).slice(2)}`);
            fs.mkdirSync(path.join(src, 'lib', 'backend', 'native'), { recursive: true });
            fs.writeFileSync(path.join(src, 'app.js'), 'same on every platform\n');
            fs.writeFileSync(path.join(src, 'lib', 'backend', 'native', 'drivelist.node'), native);
            tar.c({ sync: true, gzip: true, file, cwd: src }, ['.']);
            fs.rmSync(src, { recursive: true, force: true });
        }
        backends.push({ platform, arch, tar: name, sha256: sha256(file) });
    }
    const frontendFile = path.join(dir, 'frontend.tgz');
    fs.writeFileSync(frontendFile, frontend);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
        schemaVersion: 6,
        identity: { identityVersion: 3, deps, servercore, code },
        frontend: { tar: 'frontend.tgz', sha256: sha256(frontendFile), entry: 'frontend/index.html' },
        server: {
            entry: 'bin/theia-remote-server',
            sha256: 'sha256:' + '0'.repeat(64),
            runtime: { node: 24 },
            launch: { argv: [], flags: { '--port': '<port>' }, defaults: { '--port': 3000 } },
            envRequired: [],
        },
        servers: backends,
    }, null, 2) + '\n');
    return dir;
}

function run(prevDir, nextDir) {
    const r = spawnSync(process.execPath, [SCRIPT, '--prev', prevDir, '--next', nextDir], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** Both directions of one property, each on its own pair of directories. */
function scenario(label, optsA, optsB) {
    const a = makeSet(path.join(tmp, `${label}-prev`), optsA);
    const b = makeSet(path.join(tmp, `${label}-next`), optsB);
    return { a, b, ...run(a, b) };
}

try {
    // ── the gate must PASS when only the tier-2 tars drift ──────────────────
    // This is the case the old rule made impossible, and the reason b2 could
    // not be re-shipped: the native binary is rebuilt by gyp and differs.
    const drift = scenario('drift', {}, { native: 'native-b' });
    check('a re-ship whose only change is native drift on darwin/win32 PASSES',
        drift.code === 0 && /identical manifest\.json \(structure; 3 tier-2 tar digest\(s\) excluded\)/.test(drift.out),
        `exit ${drift.code}`);

    const same = scenario('same', {}, {});
    check('an identical delivery PASSES', same.code === 0, `exit ${same.code}`);

    // ── and FAIL on everything manifest.json actually promises ──────────────────
    const deps = scenario('deps', {}, { deps: 'b2-cccccccccccc' });
    check('a changed identity key FAILS (manifest.json structure differs)',
        deps.code === 1 && /structure differs beyond the tier-2 tar digests/.test(deps.out),
        `exit ${deps.code}`);

    const fe = scenario('frontend', {}, { frontend: 'frontend-bytes-2' });
    check('a changed frontend.tgz FAILS (tier 1: bytes)',
        fe.code === 1 && /frontend\.tgz: bytes differ/.test(fe.out), `exit ${fe.code}`);

    const lin = scenario('linux', {}, { linux: 'linux-bytes-2' });
    check('a changed pure-JS tar FAILS (tier 1: bytes)',
        lin.code === 1 && /bytes differ on a pure-JS platform/.test(lin.out), `exit ${lin.code}`);

    const omit = scenario('omit', {}, { omit: 'win32-x64' });
    check('a missing asset FAILS (the asset set is part of the delivery)',
        omit.code === 1 && /present before, absent now/.test(omit.out), `exit ${omit.code}`);

    const other = run(
        makeSet(path.join(tmp, 'other-prev'), {}),
        makeSet(path.join(tmp, 'other-next'), { code: 'b2-dddddddddddd' }),
    );
    check('a different code is not a re-ship (premise)',
        other.code === 1 && /different codes/.test(other.out), `exit ${other.code}`);
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`[check-compare-delivery] ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
