#!/usr/bin/env node
/**
 * copy-dist.mjs — §2.6 deployment-unit step for the electron host: copy
 * the SHELL's consumption face of the artifact delivery set (manifest.json +
 * ui.tgz; the runtime half and the server install tar are the
 * operator's face and stay in packages/theia/dist) into THIS example's
 * dist/. Rerun after every theia
 * rebuild — a stale dist shows up as a brand mismatch at boot (the edges
 * the operator installs are fresh; a stale pair fails reconciliation) —
 * the drift guard.
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(__dirname, '..', '..', '..', 'packages', 'theia', 'dist');
const DST = resolve(__dirname, '..', 'dist');
mkdirSync(DST, { recursive: true });
// SLIM copy (§9 裁定 1: a shell never runs a runtime, so its dist carries
// only its consumption face): manifest.json + ui.tgz. The delivery install
// tar stays in the ARTIFACT SOURCE (packages/theia/dist)
// — it is the DEPLOYER's face (examples/backend, the probes' operator
// role), never a shell's. (No default-backends.json either: seeding and
// "Reset to defaults" were removed 2026-12-16 — the machine list is 100%
// user-owned, there is no shipped fleet.)
for (const f of ['manifest.json', 'ui.tgz']) {
    copyFileSync(join(SRC, f), join(DST, f));
}
// Clean the fat this step used to copy (an old full-copy dist keeps its
// stale bytes otherwise — dist is gitignored, nothing else would notice).
for (const f of readdirSync(DST)) {
    if (/^backend-.*\.tar(\.gz)?$/.test(f) || /^theia-remote-server-.*\.tar\.gz$/.test(f) || f === 'product.json' || f === 'default-backends.json' || f === 'pair.json' || f === 'frontend.tgz') {
        rmSync(join(DST, f));
        console.log(`[copy-dist] removed stale fat: ${f}`);
    }
}
console.log(`[copy-dist] ${SRC} → ${DST} (manifest.json + ui.tgz — the shell face only)`);
