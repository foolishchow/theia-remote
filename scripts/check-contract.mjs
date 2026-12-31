#!/usr/bin/env node
/**
 * check-contract.mjs — the two gates that keep the declared surfaces honest.
 *
 * A name that crosses a boundary has to have ONE home. Without it, two things
 * go wrong silently:
 *
 *   ① a name lives bare in an implementation file — it can then change on one
 *      side and the other side simply stops seeing it (`servercore` would not
 *      move: the declared surface is what it hashes, and a bare literal is
 *      outside it);
 *   ② a name the artifact reads has no home in the declared surface — then the
 *      surface covers less than the contract it claims to describe.
 *
 * ① is a scan; ② is a set comparison. Neither can be done by a comment.
 *
 * THE SHELL SURFACE IS NO LONGER HASHED. `ecore` retired (one host serves every
 * artifact version it can load, so a shell↔artifact key would encode a refusal
 * the product does not have). Gate ① still applies to the shell: a name with no
 * home is a name that can drift on one side only.
 *
 * Usage: node scripts/check-contract.mjs   (exit 1 on any violation)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(new URL('.', import.meta.url).pathname, '..');
const violations = [];

/** Walk a directory, yielding repo-relative paths of files with one of `exts`. */
function walk(dir, exts, out = []) {
    for (const name of readdirSync(dir).sort()) {
        const abs = join(dir, name);
        if (statSync(abs).isDirectory()) walk(abs, exts, out);
        else if (exts.some(e => name.endsWith(e))) out.push(abs);
    }
    return out;
}

const rel = abs => relative(ROOT, abs).split('\\').join('/');

/** The names, read from the source of truth rather than restated here. */
function namesFrom(file, marker) {
    const src = readFileSync(join(ROOT, file), 'utf8');
    const start = src.indexOf(marker);
    if (start < 0) return [];
    const end = src.indexOf('] as const', start);
    if (end < 0) return [];
    const body = src.slice(start, end);
    // Either `'literal'` entries or identifiers; both forms are used on purpose.
    return [...body.matchAll(/'([^']+)'/g)].map(m => m[1]);
}

// --- ① bare literals in the files that must import instead ------------------
// shell: everything under src/ except the contract directory itself
// The preload is a plain-JS preload that cannot import TypeScript — so it is
// exempt, and that is exactly why its literals sit inside the face: they move
// `code`, the deployment identity.
const shellFiles = walk(join(ROOT, 'host/electron/src'), ['.ts', '.js'])
    .filter(f => !rel(f).startsWith('host/electron/src/contract/'))
    .filter(f => !rel(f).endsWith('host/electron/src/renderer/theia-preload.js'));
// edge: the launcher's implementation files, wire.ts excluded
const edgeFiles = walk(join(ROOT, 'packages/launcher/src'), ['.ts'])
    .filter(f => !rel(f).endsWith('packages/launcher/src/wire.ts'));

const SHELL_NAMES = [
    ...namesFrom('host/electron/src/contract/index.ts', 'export const CONTRACT_NAMES = ['),
];
const EDGE_NAMES = namesFrom('packages/launcher/src/wire.ts', 'export const BRAND_FIELDS = [')
    .concat(['/brand', 'authorization', 'www-authenticate']);

function scan(files, names, key) {
    for (const file of files) {
        const text = readFileSync(file, 'utf8');
        for (const name of names) {
            // A literal, i.e. quoted — and not inside a comment line.
            const quoted = `'${name}'`;
            const dquoted = `"${name}"`;
            const lines = text.split('\n');
            lines.forEach((line, i) => {
                if (line.trim().startsWith('*') || line.trim().startsWith('//')) return;
                if (line.includes(quoted) || line.includes(dquoted)) {
                    violations.push(`${rel(file)}:${i + 1} bare ${key} literal ${quoted} — import it from the declared surface instead`);
                }
            });
        }
    }
}
scan(shellFiles, SHELL_NAMES, 'contract');
scan(edgeFiles, EDGE_NAMES, 'wire');

// --- ② completeness: every name the artifact reads must exist ---------------
// The artifact half declares what it reads (`window.__theia*`, `window.ipc`,
// the channels it opens). Those names must be in the declared surface, or the
// key covers less than the contract it describes.
const accessFiles = walk(join(ROOT, 'packages/access/src'), ['.ts']);
const artifactNames = new Set();
for (const file of accessFiles) {
    const text = readFileSync(file, 'utf8');
    // Identifier-shaped, quoted or not: the artifact reaches these through
    // `window`/`globalThis`, and how it spells the access is not the point.
    for (const m of text.matchAll(/__theia[A-Za-z]+|__handleAppearance|theia-host-ipc|theia-transport:[a-z]+|window\.ipc/g)) {
        artifactNames.add(m[0]);
    }
}
const declared = new Set(SHELL_NAMES);
const uncovered = [...artifactNames].filter(n => !declared.has(n) && n !== '__from__');
for (const name of uncovered.sort()) {
    violations.push(`packages/access/src reads ${name} but the declared contract surface has no such name — add it to host/electron/src/contract/index.ts (the surface would otherwise cover less than the contract)`);
}

// --- ③ host-blind: the artifact names no host as a runtime criterion --------
// R-4.3: the product bundle must not branch on which host it is running in.
// The artifact half is `packages/access/src`; a host name in a condition there
// would make one delivery behave differently per shell, which is the thing the
// capability declaration (§10) exists to replace.
const HOST_BRANDS = ['electron', 'tauri', 'wry'];
for (const file of accessFiles) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
        if (line.trim().startsWith('*') || line.trim().startsWith('//')) return;
        for (const brand of HOST_BRANDS) {
            if (new RegExp(`['\"\`]${brand}['\"\`]`).test(line) || new RegExp(`process\\.versions\\.${brand}\\b`).test(line)) {
                violations.push(`${rel(file)}:${i + 1} the artifact names host '${brand}' as a runtime criterion — declare a capability (§10) instead`);
            }
        }
    });
}

if (violations.length) {
    console.error('[check-contract] FAIL');
    for (const v of violations) console.error('  ' + v);
    process.exit(1);
}
console.log(`[check-contract] ok — ${SHELL_NAMES.length} shell names, ${EDGE_NAMES.length} wire names, ${artifactNames.size} artifact names covered`);
