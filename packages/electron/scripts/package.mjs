#!/usr/bin/env node
/**
 * package.mjs — build the INSTALLABLE app (electron-builder), UNSIGNED.
 *
 * usage: node scripts/package.mjs [mac|win]        (default: the host platform)
 *
 * SIGNING IS DEFERRED (owner call 2026-12-18). Consequences, stated in the
 * delivery notes and NOT fixable here: macOS shows "unidentified developer" on
 * first launch (right-click → Open), Windows shows SmartScreen (More info →
 * Run anyway). Auto-update stays postponed with it — an unsigned app cannot
 * update itself safely, and there is nothing to sign an update with.
 *
 * THE ARTIFACT NAME CARRIES THE buildId. This app is bound to exactly ONE
 * pairing (it ships `pair.json` + `frontend.tgz`), so a rebuild is a NEW app:
 * `theia-remote-electron-<version>+<buildId>-mac-arm64.dmg` says which pairing
 * you are installing. Release discipline (the corollary): a rebuild requires
 * re-releasing the app.
 *
 * PRE-FLIGHT (refuses before spending minutes on a build):
 *   - dist/pair.json + dist/frontend.tgz exist, schemaVersion is one we serve;
 *   - the tar's sha256 matches the manifest (a stale copy-dist is caught here,
 *     not by a user's first launch).
 *
 * Windows on macOS needs Wine — cross-building is not the point: the Windows
 * artifact is produced on a Windows runner (or a machine with Wine installed).
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { build } = require('electron-builder');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, '..');
const DIST = path.join(PKG_DIR, 'dist');
const OUT = path.join(PKG_DIR, 'release');

const want = (process.argv[2] ?? (process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : undefined));
if (want !== 'mac' && want !== 'win') {
    console.error(`usage: node scripts/package.mjs [mac|win]   (no delivery target for ${process.platform})`);
    process.exit(2);
}

// ---- pre-flight: the pairing this build is bound to -------------------------
const manifestPath = path.join(DIST, 'pair.json');
if (!fs.existsSync(manifestPath)) {
    console.error(`[package] no pairing at ${manifestPath} — run: make pack && node packages/electron/scripts/copy-dist.mjs`);
    process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.schemaVersion !== 3) {
    console.error(`[package] unsupported schemaVersion ${manifest.schemaVersion} (this app serves 3)`);
    process.exit(2);
}
const buildId = manifest.pair?.buildId;
if (!buildId) {
    console.error('[package] pair.json carries no pair.buildId — refusing to ship an unidentifiable app');
    process.exit(2);
}
const tarPath = path.join(DIST, manifest.frontend.tar);
if (!fs.existsSync(tarPath)) {
    console.error(`[package] frontend tar missing: ${manifest.frontend.tar} — run copy-dist`);
    process.exit(2);
}
const sha = 'sha256:' + createHash('sha256').update(fs.readFileSync(tarPath)).digest('hex');
if (sha !== manifest.frontend.sha256) {
    console.error(`[package] frontend tar does not match its manifest (${sha.slice(0, 19)}… vs ${manifest.frontend.sha256.slice(0, 19)}…) — re-run copy-dist`);
    process.exit(2);
}
console.log(`[package] pairing ${buildId} (version ${manifest.pair.version}), tar verified`);

// ---- build -----------------------------------------------------------------
const version = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')).version;
const artifactName = `theia-remote-electron-${version}+${buildId}-\${os}-\${arch}.\${ext}`;
// The CLI-flag shape (electron-builder's `build()` takes CliOptions, not the
// Platform map — `Platform.MAC.createTarget` is the OTHER entry point and it
// silently drops the arch list here, which produced an arch-less artifact).
// Delivery matrix (owner call 2026-12-18): macOS = arm64 + x64 as SEPARATE
// dmgs (no universal binary: it doubles the download for no benefit), Windows =
// x64 only.
const platformOpts = want === 'mac'
    ? { mac: ['dmg'], arm64: true, x64: true }
    : { win: ['nsis'], x64: true };

fs.rmSync(OUT, { recursive: true, force: true });
await build({
    ...platformOpts,
    // projectDir is EXPLICIT: the script is run from the repo root, and
    // electron-builder would otherwise adopt the workspace's package.json as
    // the app (wrong name, wrong files, no productName).
    projectDir: PKG_DIR,
    config: { artifactName },
    publish: 'never',
}).catch(e => {
    console.error(`[package] FAILED: ${e.message}`);
    process.exit(1);
});

// ---- the receipt: what got made, and what it hashes to ---------------------
const files = fs.existsSync(OUT)
    ? fs.readdirSync(OUT).filter(f => !f.endsWith('.blockmap') && !f.endsWith('.yml') && fs.statSync(path.join(OUT, f)).isFile())
    : [];
if (!files.length) {
    console.error('[package] build reported success but produced no artifact');
    process.exit(1);
}
for (const f of files.sort()) {
    const digest = createHash('sha256').update(fs.readFileSync(path.join(OUT, f))).digest('hex');
    console.log(`[package] ${f}  ${digest}`);
}
console.log(`[package] pairing ${buildId} · unsigned (signing deferred) — the delivery notes say how first launch behaves.`);
