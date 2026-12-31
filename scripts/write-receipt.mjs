#!/usr/bin/env node
/**
 * write-receipt.mjs — write `SHA256SUMS.txt` for one release's asset directory.
 *
 * Why this is a script and not three lines inline in the workflow: the receipt is
 * the only part of a release a downloader can check without trusting us, so it is
 * asserted by a gate — and a gate can only assert a writer it can run. An inline
 * `node -e` in YAML can be read but never executed outside CI, which is how the
 * v0.0.2 receipt shipped four paths that did not exist.
 *
 * Rules, in the order they bite:
 *   1. The asset tree must be FLAT. A receipt's paths are asset names; a nested
 *      path names a file the release does not have.
 *   2. The receipt never lists itself, and never lists a sidecar (`.blockmap`,
 *      `.yml`/`.yaml`) that the release does not attach — an exclusion list that
 *      is really "everything except" turns every future sidecar into a phantom.
 *   3. Sorted by byte order, so two machines write the same receipt.
 *
 * usage: node scripts/write-receipt.mjs --dir <asset dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
const dirAt = argv.indexOf('--dir');
const dir = dirAt >= 0 ? argv[dirAt + 1] : '';
if (!dir) {
    console.error('usage: write-receipt.mjs --dir <asset dir>');
    process.exit(2);
}

const NOT_ASSETS = (name) => name === 'SHA256SUMS.txt' || /\.(blockmap|ya?ml)$/i.test(name);

const entries = fs.readdirSync(dir, { withFileTypes: true });
const nested = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
if (nested.length) {
    console.error(`[receipt] the asset tree is not flat: ${nested.join(', ')} — a receipt names files the release has`);
    process.exit(1);
}

const names = entries.filter((e) => e.isFile() && !NOT_ASSETS(e.name)).map((e) => e.name);
names.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));

const rows = names.map((n) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex') + '  ' + n);
fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), rows.join('\n') + '\n');
console.log(rows.join('\n'));
