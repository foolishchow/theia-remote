#!/usr/bin/env node
/**
 * check-snapshot-build.mjs — the exported snapshot must build byte for byte (G2).
 *
 * The public-surface discipline has four promises; three are machine-checked on
 * every export (no internal identifiers, English docs, identity unchanged).
 * This one was only written down:
 *
 *   "A snapshot built in a fresh directory produces the same frontend.tgz
 *    sha256 as this tree. If it does not, either the exclusion cut a build
 *    dependency or the neutralization touched the artifact face."
 *
 * The exclusion drops the internal process-record directory and the neutralization rewrites comments.
 * Either could silently remove a file the build reads (a generated template, an
 * imported module) or change bytes that end up in the bundle — and the snapshot
 * would still export cleanly, still carry the same four keys, and still ship a
 * DIFFERENT frontend than the one the probes ran against. Nothing else in the
 * pipeline compares the two builds, so this does.
 *
 * What it does:
 *   1. refuse a stale internal dist (pair.json's `code` must be this tree's);
 *   2. export the snapshot into a throwaway directory (the exporter's own G1
 *      identity check runs as part of that);
 *   3. `npm ci` THERE — a symlinked node_modules is not a fresh directory:
 *      esbuild resolves realpaths, so every `node_modules` source in the bundle
 *      map comes out as an absolute path of THIS tree (`file:///…/node_modules/…`
 *      instead of `webpack://theia-remote/…`), and the tar differs for a reason
 *      that has nothing to do with the snapshot;
 *   4. `make build-theia build-frontend pack-frontend` there — the three steps
 *      that produce frontend.tgz (no backend, no plugins, no network beyond npm)
 *      — and compare its sha256 with this tree's.
 *
 * usage: node scripts/check-snapshot-build.mjs [--keep]
 *
 * exit: 0 = identical · 1 = the snapshot builds a different frontend (or the
 *       build failed) · 2 = the internal dist is stale (run `make build` first)
 *
 * Cost: npm ci + one frontend build (≈1 min), so it is not in `check-repo` — it
 * is the gate you run before exporting a release, not on every commit.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, deriveIdentity } from './identity.mjs';

const ROOT = REPO_ROOT;
const argv = process.argv.slice(2);
const KEEP = argv.includes('--keep');

function die(code, message) {
    console.error(`[snapshot-build] ${message}`);
    process.exit(code);
}

const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

// ---- 1. the internal dist must describe THIS tree --------------------------
const pairPath = join(ROOT, 'packages/theia/dist/pair.json');
if (!existsSync(pairPath)) die(2, 'no internal dist (packages/theia/dist/pair.json) — run `make build` first');
const internalPair = JSON.parse(readFileSync(pairPath, 'utf8'));
const { code } = deriveIdentity(ROOT);
if (internalPair.pair?.code !== code) {
    die(2, `internal dist is stale — pair.json says ${internalPair.pair?.code}, this tree is ${code}. Run \`make build\` first.`);
}
const internalTar = join(ROOT, 'packages/theia/dist/frontend.tgz');
if (!existsSync(internalTar)) die(2, 'no internal frontend.tgz — run `make build` first');

// ---- 2. export the snapshot ------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), 'snapshot-build-'));
console.log(`[snapshot-build] exporting the snapshot to ${tmp}`);
try {
    execFileSync('node', [join(ROOT, 'scripts/make-snapshot.mjs'), '--out', tmp], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
} catch {
    rmSync(tmp, { recursive: true, force: true });
    die(1, 'the snapshot export failed — fix that first');
}

// ---- 3. install dependencies there (a fresh tree, not a symlink) ------------
console.log('[snapshot-build] npm ci in the snapshot …');
try {
    execFileSync('npm', ['ci'], { cwd: tmp, stdio: ['ignore', 'ignore', 'inherit'] });
} catch {
    if (!KEEP) rmSync(tmp, { recursive: true, force: true });
    die(1, 'npm ci failed in the snapshot directory — check the network/proxy (the check needs the registry once)');
}

// ---- 4. build the frontend there, compare it -------------------------------
try {
    console.log('[snapshot-build] building the frontend in the snapshot …');
    execFileSync('make', ['build-theia', 'build-frontend', 'pack-frontend'], { cwd: tmp, stdio: ['ignore', 'ignore', 'inherit'] });
} catch {
    if (!KEEP) rmSync(tmp, { recursive: true, force: true });
    die(1, 'the snapshot build failed — the exclusion cut a build dependency (this is the failure this check exists for)');
}

const snapshotTar = join(tmp, 'packages/theia/dist/frontend.tgz');
if (!existsSync(snapshotTar)) {
    if (!KEEP) rmSync(tmp, { recursive: true, force: true });
    die(1, 'the snapshot build produced no frontend.tgz');
}

const a = sha256(internalTar);
const b = sha256(snapshotTar);
if (!KEEP) rmSync(tmp, { recursive: true, force: true });

if (a !== b) {
    console.error(`[snapshot-build] MISMATCH — the snapshot builds a different frontend`);
    console.error(`[snapshot-build]   this tree  ${a}`);
    console.error(`[snapshot-build]   snapshot   ${b}`);
    die(1, 'either the exclusion cut a build dependency or the neutralization touched the artifact face');
}
console.log(`[snapshot-build] OK — frontend.tgz is byte-identical (${a.slice(0, 12)}…)`);
process.exit(0);
