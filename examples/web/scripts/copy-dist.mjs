#!/usr/bin/env node
/**
 * copy-dist.mjs — §2.6 deployment-unit step: copy the SHELL's consumption
 * face of the artifact delivery set (manifest.json + ui.tgz; the runtime
 * half and the server install tar are the DEPLOYER's face and stay in
 * packages/theia/dist — §9 裁定 1: a shell never runs a runtime) into
 * THIS example's dist/.
 *
 * The shell is thereby a self-contained deployable: it reads the dist
 * next to itself (no monorepo-layout knowledge — the retired form's
 * `resolve(__dirname, '../../..')` hop was exactly that leak). Rerun
 * after every theia rebuild — a stale dist shows up as a brand mismatch
 * at boot (the edges the operator installs are fresh), which is the
 * drift guard.
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(__dirname, '..', '..', '..', 'packages', 'theia', 'dist');
const DST = resolve(__dirname, '..', 'dist');
mkdirSync(DST, { recursive: true });
for (const f of ['manifest.json', 'ui.tgz']) {
    copyFileSync(join(SRC, f), join(DST, f));
}
// Clean the fat this step used to copy (dist is gitignored; nothing else
// would notice a stale full copy).
for (const f of readdirSync(DST)) {
    if (/^backend-.*\.tar(\.gz)?$/.test(f) || /^theia-remote-server-.*\.tar\.gz$/.test(f) || f === 'product.json' || f === 'pair.json' || f === 'frontend.tgz') {
        rmSync(join(DST, f));
        console.log(`[copy-dist] removed stale fat: ${f}`);
    }
}
rmSync(join(DST, '.unpacked', 'backend'), { recursive: true, force: true });
console.log(`[copy-dist] ${SRC} → ${DST} (manifest.json + ui.tgz — the shell face only)`);
