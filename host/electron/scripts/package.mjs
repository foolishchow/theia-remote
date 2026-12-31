#!/usr/bin/env node
/**
 * package.mjs — build the INSTALLABLE app (electron-builder), UNSIGNED.
 *
 * usage: node scripts/package.mjs [mac|win] [--check]
 *        (default: the host platform; --check runs the pre-flight only and
 *        builds nothing — the pre-flight is the part that can be wrong about
 *        the identity, and it must be runnable on its own)
 *
 * SIGNING IS DEFERRED (owner call 2026-12-18). Consequences, stated in the
 * delivery notes and NOT fixable here: macOS shows "unidentified developer" on
 * first launch (right-click → Open), Windows shows SmartScreen (More info →
 * Run anyway). Auto-update stays postponed with it — an unsigned app cannot
 * update itself safely, and there is nothing to sign an update with.
 *
 * THE ARTIFACT NAME CARRIES THE PAIRING'S `code`. This app is bound to exactly
 * ONE pairing (it ships `manifest.json` + `frontend.tgz`), so a rebuild is a NEW
 * app: `theia-remote-electron-b2-<code>-mac-arm64.dmg` says which pairing you
 * are installing. Release discipline (the corollary): a rebuild requires
 * re-releasing the app.
 *
 * PRE-FLIGHT (refuses before spending minutes on a build):
 *   - dist/manifest.json + dist/frontend.tgz exist, schemaVersion is one we serve;
 *   - the three identity keys are present (presence, not a version compare);
 *   - the tar's sha256 matches the manifest (a stale copy-dist is caught here,
 *     not by a user's first launch).
 *
 * THERE IS NO shell↔artifact key to self-check. One host serves every artifact
 * version it can load, so the shell cannot be "the wrong build" — it declares
 * what it has and the artifact reads by presence. A key of its own would encode
 * the opposite promise.
 *
 * Windows on macOS needs Wine — cross-building is not the point: the Windows
 * artifact is produced on a Windows runner (or a machine with Wine installed).
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { build } = require('electron-builder');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, '..');
const DIST = path.join(PKG_DIR, 'dist');
const OUT = path.join(PKG_DIR, 'release');

const ARGS = process.argv.slice(2);
const CHECK_ONLY = ARGS.includes('--check');
const want = (ARGS.find(a => a === 'mac' || a === 'win')
    ?? (process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : undefined));
if (!CHECK_ONLY && want !== 'mac' && want !== 'win') {
    console.error(`usage: node scripts/package.mjs [mac|win] [--check]   (no delivery target for ${process.platform})`);
    process.exit(2);
}

// ---- pre-flight: the pairing this build is bound to -------------------------
const manifestPath = path.join(DIST, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
    console.error(`[package] no pairing at ${manifestPath} — run: make pack && node host/electron/scripts/copy-dist.mjs`);
    process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const KNOWN_SCHEMAS = [6];
if (!KNOWN_SCHEMAS.includes(manifest.schemaVersion)) {
    console.error(`[package] unsupported schemaVersion ${manifest.schemaVersion} (this app serves ${KNOWN_SCHEMAS.join(', ')})`);
    process.exit(2);
}
const KEYS = ['deps', 'servercore', 'code'];
const missing = KEYS.filter(k => typeof manifest.identity?.[k] !== 'string' || manifest.identity[k] === '');
if (missing.length) {
    console.error(`[package] manifest.json carries no ${missing.join('/')} — refusing to ship an unidentifiable app`);
    process.exit(2);
}
const code = manifest.identity.code;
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
console.log(`[package] pairing ${code} (deps ${manifest.identity.deps} · servercore ${manifest.identity.servercore}), tar verified`);

// ---- self-check: this shell's sources vs the manifest's keys --------------
// Not a compatibility gate (there is no shell↔artifact key): a WARN only, so a
// manifest built from another tree is visible without being a refusal.
const REPO = path.resolve(PKG_DIR, '..', '..');
// `import()` takes a URL, not a path: on Windows an absolute `C:\…` path is
// rejected by the ESM loader ("Only URLs with a scheme in: file, data, node").
// The macOS runner never saw it; the Windows runner is where it showed.
const { deriveIdentity, IDENTITY_KEYS } = await import(pathToFileURL(path.join(REPO, 'scripts', 'identity.mjs')).href);
const own = deriveIdentity(REPO);
for (const key of IDENTITY_KEYS) {
    if (own[key] !== manifest.identity[key]) {
        console.error(`[package] WARN: ${key} differs between this tree (${own[key]}) and the manifest (${manifest.identity[key]})`);
        console.error(`[package]   ${key} is derived from source — the manifest came from another tree`);
    }
}

if (CHECK_ONLY) {
    console.log(`[package] pre-flight ok — ${code} · nothing was built (--check)`);
    process.exit(0);
}

// ---- build -----------------------------------------------------------------
// No version string in the name: the pairing's code IS the name (R-4.2).
const artifactName = `theia-remote-electron-${code}-\${os}-\${arch}.\${ext}`;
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
console.log(`[package] pairing ${code} · unsigned (signing deferred) — the delivery notes say how first launch behaves.`);
