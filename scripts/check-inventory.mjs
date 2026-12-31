#!/usr/bin/env node
/**
 * check-inventory.mjs — the retired name has an inventory, and the inventory is true.
 *
 * When a concept is retired, the dangerous state is not "some documents still say
 * it" — that is visible. The dangerous state is "nobody knows which documents
 * still say it", because then every later reader trusts whichever one they
 * happened to open. A hand-maintained list of files rots the same way the
 * documents did; a list checked against the tree cannot.
 *
 * So: the inventory file lists every SHIPPED file that still contains the retired
 * name, with a count and a reason, and this gate recomputes both directions. A
 * file that starts saying it again fails; a line that stops being true fails.
 *
 * Where the inventory lives and what "shipped" means are declared BY THE
 * INVENTORY (`<!-- scan: … -->`, `<!-- exclude: … -->`), not by this script: the
 * inventory is an internal document, so it may name internal paths; a public
 * script may not. With no inventory present (the exported tree), the scan is
 * skipped and says so — there is no internal surface to scan there.
 *
 * Usage: node scripts/check-inventory.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(new URL('.', import.meta.url).pathname, '..');
const SCANNED = ['.md', '.mjs', '.cjs', '.js', '.ts', '.json', '.yml', '.yaml', '.sh', '.html'];
const INVENTORY_NAME = 'naming-inventory.md';

const tracked = execFileSync('git', ['ls-files'], {cwd: ROOT, encoding: 'utf8'}).split('\n').filter(Boolean);
const inventoryFile = tracked.find(f => f === INVENTORY_NAME || f.endsWith('/' + INVENTORY_NAME));
if (!inventoryFile) {
    console.log(`[check-inventory] skipped — no ${INVENTORY_NAME} in this tree (nothing to reconcile)`);
    process.exit(0);
}
const inventory = readFileSync(join(ROOT, inventoryFile), 'utf8');
const NAME = (inventory.match(/<!--\s*scan:\s*(\S+)\s*-->/) || [])[1];
const EXCLUDE = [...inventory.matchAll(/<!--\s*exclude:\s*(\S+)\s*-->/g)].map(m => m[1]);
if (!NAME) {
    console.error(`[check-inventory] FAIL — ${inventoryFile} declares no <!-- scan: <name> -->`);
    process.exit(1);
}

const shipped = tracked.filter(f => !EXCLUDE.some(p => f.startsWith(p)));
const actual = new Map();
for (const file of shipped) {
    if (!SCANNED.some(e => file.endsWith(e))) continue;
    const text = readFileSync(join(ROOT, file), 'utf8');
    const n = text.split(NAME).length - 1;
    if (n > 0) actual.set(file, n);
}

const declared = new Map();
for (const line of inventory.split('\n')) {
    const m = line.match(/^\|\s*`([^`]+)`\s*\|\s*(\d+)\s*\|/);
    if (m) declared.set(m[1], Number(m[2]));
}

const violations = [];
for (const [file, n] of actual) {
    if (!declared.has(file)) violations.push(`${file}: ${n} occurrence(s) of ${NAME} — not in the inventory`);
    else if (declared.get(file) !== n) violations.push(`${file}: inventory says ${declared.get(file)}, the tree says ${n}`);
}
for (const [file, n] of declared) {
    if (!actual.has(file)) violations.push(`${file}: the inventory says ${n}, the tree says none — the line is no longer true`);
}

if (violations.length) {
    console.error(`[check-inventory] FAIL — the ${NAME} inventory disagrees with the tree`);
    for (const v of violations) console.error('  ' + v);
    process.exit(1);
}
const total = [...actual.values()].reduce((a, b) => a + b, 0);
console.log(`[check-inventory] ok — ${NAME}: ${total} occurrence(s) in ${actual.size} shipped file(s), all accounted for`);
