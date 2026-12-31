#!/usr/bin/env node
/**
 * check-pack-merge.mjs — the release's terminal assembly step, run locally.
 *
 * `--merge` is the one pack-dist path the probes never touch: it only runs in
 * the release workflow, on two platform dists that do not exist on a dev
 * machine. That is exactly how a rename can ship: every local gate was green
 * while the merge step died on `loaded[0].m.ui` being undefined
 * (2026-12-31, the ui rename — a second release failure from an unexercised
 * path).
 *
 * So this gate exercises it for real: it builds a two-platform fixture out of
 * whatever `packages/theia/dist` currently holds and runs the merge.
 *
 * Usage: node scripts/check-pack-merge.mjs   (exit 1 on any violation)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'packages', 'theia', 'dist');
const PACK = path.join(ROOT, 'packages', 'theia', 'scripts', 'pack-dist.mjs');

const violations = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
    if (!ok) violations.push(name);
};

if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    console.log('[check-pack-merge] skipped — no packages/theia/dist/manifest.json (run `make all` first)');
    process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-merge-'));
try {
    const src = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
    const code = src.identity.code;
    const inputs = [];
    for (const [platform, arch] of [['linux', 'x64'], ['darwin', 'arm64']]) {
        const dir = path.join(tmp, `${platform}-${arch}`);
        fs.mkdirSync(dir, { recursive: true });
        const m = JSON.parse(JSON.stringify(src));
        const old = m.servers[0].tar;
        const tar = `theia-remote-server-${code}-${platform}-${arch}.tar.gz`;
        fs.copyFileSync(path.join(DIST, old), path.join(dir, tar));
        fs.copyFileSync(path.join(DIST, m.ui.tar), path.join(dir, m.ui.tar));
        m.servers[0].platform = platform;
        m.servers[0].arch = arch;
        m.servers[0].tar = tar;
        fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
        inputs.push(dir);
    }

    const out = path.join(tmp, 'out');
    let ok = true;
    let err = '';
    try {
        execFileSync(process.execPath, [PACK, '--merge', '--out', out, ...inputs], { cwd: ROOT, stdio: 'pipe' });
    } catch (e) {
        ok = false;
        err = String(e.stderr ?? e.message).trim().split('\n').slice(-3).join(' | ');
    }
    check('a two-platform merge produces a release set (manifest.json + ui.tgz + both install tars)', ok, ok ? '' : err);
    if (!ok) throw new Error('merge failed');

    const merged = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
    check('the merged manifest carries both platforms in servers[]',
        merged.servers.length === 2 && merged.servers.every((s) => s.tar && s.sha256),
        `servers=[${merged.servers.map((s) => s.platform + '-' + s.arch).join(', ')}]`);
    check('the merged manifest keeps the ui block verbatim (tar + sha256 + entry)',
        merged.ui?.tar === src.ui.tar && merged.ui?.sha256 === src.ui.sha256 && merged.ui?.entry === src.ui.entry,
        `ui=${JSON.stringify(merged.ui?.tar)}`);
    check('the merged manifest keeps the identity keys verbatim',
        merged.identity.code === code && merged.identity.deps === src.identity.deps
        && merged.identity.servercore === src.identity.servercore,
        `code=${merged.identity.code}`);
    check('the merged release set carries the ui tarball and one install tar per platform',
        fs.existsSync(path.join(out, src.ui.tar)) && merged.servers.every((s) => fs.existsSync(path.join(out, s.tar))));
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

if (violations.length) {
    console.error(`[check-pack-merge] ${violations.length} failed`);
    process.exit(1);
}
console.log('[check-pack-merge] ok — the merge path really runs');
