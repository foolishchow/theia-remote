#!/usr/bin/env node
/**
 * compare-delivery.mjs — "same `code`, same delivery", in the two tiers the
 * model actually allows (protocol §9.1, R-3.6).
 *
 * Re-publishing a `code` happens for a legitimate reason (the host installers
 * were rebuilt; the release needs one more asset) and the delivery must not
 * quietly change under it. But a single rule "byte-identical" is a rule that
 * cannot hold on two of the five platforms: the macOS and Windows install tars
 * carry locally compiled native binaries, and a re-run of gyp produces
 * different bytes for the same source. A gate that must fail is a gate that
 * gets switched off, so the rule has two tiers:
 *
 *   tier 1 (bytes)      pair.json, frontend.tgz, and every install tar of a
 *                       pure-JS platform (linux-*) — identical, byte for byte.
 *   tier 2 (contents)   darwin / win32 install tars — unpacked and compared
 *                       file by file, EXCLUDING the `native/` subtree. The set
 *                       of native paths must still match: a binary appearing or
 *                       disappearing is a structural change, not drift.
 *
 * Usage:
 *   node scripts/compare-delivery.mjs --prev <dir> --next <dir> [--json]
 *
 * Both dirs are DELIVERY SETS (pair.json + frontend.tgz + install tars) — the
 * shape `pack-dist.mjs` writes and the shape `release-assets/` holds. Exit 1 on
 * any violation; every violation names the asset and the file.
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tar = createRequire(path.join(ROOT, 'noop.js'))('tar');

const args = process.argv.slice(2);
const arg = name => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};
const PREV = arg('--prev');
const NEXT = arg('--next');
if (!PREV || !NEXT) {
    console.error('usage: node scripts/compare-delivery.mjs --prev <dir> --next <dir> [--json]');
    process.exit(2);
}

/** Tier 1 = a delivery whose bytes are reproducible on every machine. */
const PURE_JS = new Set(['linux', 'freebsd', 'openbsd', 'alpine', 'aix']);
const INSTALL_TAR = /^theia-remote-server-(.+)-(linux|darwin|win32)-(.+)\.tar\.gz$/;

const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const isNative = p => p.split('/').includes('native');

const violations = [];
const lines = [];

function assetsOf(dir) {
    if (!fs.existsSync(dir)) {
        console.error(`[compare] no such delivery set: ${dir}`);
        process.exit(2);
    }
    const out = new Map();
    for (const name of fs.readdirSync(dir).sort()) {
        const full = path.join(dir, name);
        if (name === 'pair.json' || name === 'frontend.tgz') {
            out.set(name, { kind: 'file', file: full });
            continue;
        }
        const m = INSTALL_TAR.exec(name);
        if (m) out.set(name, { kind: 'tar', file: full, code: m[1], platform: m[2], arch: m[3] });
    }
    return out;
}

const prev = assetsOf(PREV);
const next = assetsOf(NEXT);

// --- the premise: this is a re-ship of the SAME code ------------------------
const readPair = dir => {
    const p = path.join(dir, 'pair.json');
    if (!fs.existsSync(p)) {
        console.error(`[compare] ${dir} has no pair.json — not a delivery set`);
        process.exit(2);
    }
    return JSON.parse(fs.readFileSync(p, 'utf8'));
};
const prevPair = readPair(PREV);
const nextPair = readPair(NEXT);
const prevCode = prevPair.pair?.code;
const nextCode = nextPair.pair?.code;
lines.push(`[compare] prev ${path.resolve(PREV)}  code ${prevCode}`);
lines.push(`[compare] next ${path.resolve(NEXT)}  code ${nextCode}`);
if (!prevCode || !nextCode) {
    violations.push('a delivery set carries no pair.code — the premise of this comparison is missing');
} else if (prevCode !== nextCode) {
    violations.push(`different codes (${prevCode} vs ${nextCode}) — this is not a re-ship; compare only re-published deliveries`);
}

// --- the asset sets must match: an asset appearing or vanishing is a change -
for (const name of prev.keys()) if (!next.has(name)) violations.push(`${name}: present before, absent now`);
for (const name of next.keys()) if (!prev.has(name)) violations.push(`${name}: absent before, present now`);

// --- tier 1: bytes ----------------------------------------------------------
for (const name of [...prev.keys()].filter(n => prev.get(n).kind === 'file').sort()) {
    if (!next.has(name)) continue;
    const a = sha256(prev.get(name).file);
    const b = sha256(next.get(name).file);
    if (a !== b) {
        violations.push(`${name}: bytes differ (${a.slice(0, 12)}… vs ${b.slice(0, 12)}…) — tier 1 requires identity`);
        lines.push(`[compare] DIFFER ${name.padEnd(18)} ${a.slice(0, 12)}… ≠ ${b.slice(0, 12)}…`);
    } else {
        lines.push(`[compare] identical ${name.padEnd(15)} ${a.slice(0, 12)}…`);
    }
}

// --- install tars: tier 1 for pure JS, tier 2 (contents) otherwise ----------
function walk(dir, base = dir, out = new Map()) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(base, full).split(path.sep).join('/');
        if (entry.isDirectory()) walk(full, base, out);
        else if (entry.isSymbolicLink()) out.set(rel, { link: fs.readlinkSync(full) });
        else out.set(rel, { sha: sha256(full) });
    }
    return out;
}

function unpack(file, into) {
    fs.mkdirSync(into, { recursive: true });
    tar.x({ file, cwd: into, sync: true });
    return into;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'reship-'));
try {
    for (const name of [...prev.keys()].filter(n => prev.get(n).kind === 'tar').sort()) {
        if (!next.has(name)) continue;
        const a = prev.get(name);
        const b = next.get(name);
        const label = `${a.platform}-${a.arch}`;
        if (PURE_JS.has(a.platform)) {
            const sa = sha256(a.file);
            const sb = sha256(b.file);
            if (sa !== sb) {
                violations.push(`${name}: bytes differ on a pure-JS platform (${sa.slice(0, 12)}… vs ${sb.slice(0, 12)}…) — tier 1 requires identity`);
                lines.push(`[compare] DIFFER ${label.padEnd(15)} ${sa.slice(0, 12)}… ≠ ${sb.slice(0, 12)}…`);
            } else {
                lines.push(`[compare] identical ${label.padEnd(15)} ${sa.slice(0, 12)}… (tier 1: pure JS)`);
            }
            continue;
        }
        const dirA = unpack(a.file, path.join(tmpRoot, `${label}-a`));
        const dirB = unpack(b.file, path.join(tmpRoot, `${label}-b`));
        const filesA = walk(dirA);
        const filesB = walk(dirB);
        const nativeA = new Set([...filesA.keys()].filter(isNative));
        const nativeB = new Set([...filesB.keys()].filter(isNative));
        const structural = [];
        for (const p of nativeA) if (!nativeB.has(p)) structural.push(`${p}: native file vanished`);
        for (const p of nativeB) if (!nativeA.has(p)) structural.push(`${p}: native file appeared`);
        for (const [p, x] of filesA) {
            if (isNative(p)) continue;
            if (!filesB.has(p)) {
                structural.push(`${p}: vanished`);
                continue;
            }
            const y = filesB.get(p);
            if (x.sha !== y.sha) violations.push(`${name}: ${p} differs (${x.sha?.slice(0, 12)}… vs ${y.sha?.slice(0, 12)}…) — tier 2 excludes only native/`);
        }
        for (const p of filesB.keys()) if (!isNative(p) && !filesA.has(p)) structural.push(`${p}: appeared`);
        // Only native paths present in BOTH can have drifted; a path that
        // vanished/appeared is structural (above), not drift. (The first
        // version of this line assumed the sets were equal and crashed on the
        // negative test that removes a native binary — a comparison tool that
        // dies on a violation is a comparison tool nobody trusts.)
        const drifted = [...nativeA].filter(p => filesB.has(p) && filesA.get(p).sha !== filesB.get(p).sha);
        for (const s of structural) violations.push(`${name}: ${s}`);
        const compared = [...filesA.keys()].filter(p => !isNative(p)).length;
        lines.push(`[compare] ${violations.some(v => v.startsWith(name)) ? 'DIFFER ' : 'identical'} ${label.padEnd(15)}`
            + ` ${compared} file(s) identical · ${drifted.length} native file(s) drifted (allowed, §9.1 tier 2)`
            + (structural.length ? ` · ${structural.length} structural change(s)` : ''));
        if (drifted.length) lines.push(`[compare]   drifted native: ${drifted.slice(0, 6).join(' ')}${drifted.length > 6 ? ` … (+${drifted.length - 6})` : ''}`);
    }
} finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// --- verdict ---------------------------------------------------------------
for (const l of lines) console.log(l);
if (args.includes('--json')) console.log(JSON.stringify({ code: nextCode, violations }, null, 2));
if (violations.length) {
    console.error(`[compare] FAIL — ${violations.length} violation(s)`);
    for (const v of violations) console.error('  ' + v);
    process.exit(1);
}
console.log(`[compare] ok — ${nextCode} re-ships the same delivery (tier 1 byte-identical, tier 2 identical outside native/)`);
