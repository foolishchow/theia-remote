#!/usr/bin/env node
/**
 * copy-dist.mjs — §2.6 deployment-unit step for the gpui-webview host: copy
 * the SHELL's consumption face of the artifact delivery set (manifest.json +
 * frontend.tgz; the delivery install tar is the
 * operator's face and stays in packages/theia/dist — §9 裁定 1) into THIS
 * example's dist/. Same shape as web/electron's copy-dist; rerun after
 * every theia rebuild (a stale dist shows up as a brand mismatch at boot —
 * the edges the operator installs are fresh — the drift guard).
 *
 * The gpui host serves the unpacked ui from dist/.unpacked/frontend/
 * (THEIA_REMOTE_FRONTEND_DIR default). THIS script unpacks the copied
 * frontend.tgz (the pack split rework d8ff22d stopped unpacking frontend/
 * into packages/theia/dist). Refresh is MARKER-based: .unpacked/frontend.sha256
 * holds the tar's sha256 from manifest.json — a recast tar (new sha) re-unpacks,
 * the same tar is reused across runs. This closes the silent-stale-ui
 * hole the old "skip if frontend/ exists" check had. Byte-level sha recompute
 * (full v2 assembly verification) stays a follow-up — see the README's known
 * simplifications.
 */
import { copyFileSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(__dirname, '..', '..', '..', 'packages', 'theia', 'dist');
const DST = resolve(__dirname, '..', 'dist');
mkdirSync(DST, { recursive: true });
// SLIM copy (§9 裁定 1: a shell never runs a runtime): manifest.json +
// frontend.tgz only — the delivery install tar is the
// DEPLOYER's face and stays in packages/theia/dist.
for (const f of ['manifest.json', 'frontend.tgz']) {
    copyFileSync(join(SRC, f), join(DST, f));
}
for (const f of readdirSync(DST)) {
    if (/^backend-.*\.tar(\.gz)?$/.test(f) || /^theia-remote-server-.*\.tar\.gz$/.test(f) || f === 'product.json' || f === 'pair.json') {
        rmSync(join(DST, f));
        console.log(`[copy-dist] removed stale fat: ${f}`);
    }
}
console.log(`[copy-dist] ${SRC} → ${DST} (manifest.json + frontend.tgz — the shell face only)`);

// unpack frontend.tgz → dist/.unpacked/frontend/, marker-refreshed on the
// tar's sha (from the just-copied manifest.json).
const UNPACKED = join(DST, '.unpacked');
const frontendDir = join(UNPACKED, 'frontend');
const marker = join(UNPACKED, 'frontend.sha256');
const pair = JSON.parse(readFileSync(join(DST, 'manifest.json'), 'utf8'));
const want = pair.frontend.sha256;
if (existsSync(marker) && readFileSync(marker, 'utf8') === want && existsSync(frontendDir)) {
    console.log('[copy-dist] .unpacked/frontend/ present (marker sha matches manifest.json — kept)');
} else {
    rmSync(UNPACKED, { recursive: true, force: true });
    mkdirSync(UNPACKED, { recursive: true });
    execFileSync('tar', ['-xzf', join(DST, pair.frontend.tar)], { cwd: UNPACKED, stdio: 'inherit' });
    writeFileSync(marker, want);
    console.log(`[copy-dist] frontend unpacked → .unpacked/frontend/ (tar sha ${want.slice(7, 19)})`);
}
