/**
 * identity.mjs — identity is three keys derived from SOURCE, in one place.
 *
 *   deps       the box contents: Theia versions + plugin name@version + node floor
 *              (ui ↔ runtime can talk)
 *   servercore   the surface the server offers the artifact on the wire — /brand shape,
 *              auth rewrite, cookie jar, __from__ parsing, REST/WS paths
 *              (ui ↔ server can talk)
 *   code       our implementation: artifact sources + the shell's contract surface
 *              + the recipe (tag, asset names, /brand id)
 *
 * THERE IS NO shell↔artifact KEY. One host must serve every artifact version it
 * can load, so there is no version axis between them: the host declares what it
 * has, the artifact reads by presence, undeclared = stock behaviour. A hash of
 * the shell's surface would encode the opposite promise ("this shell does not
 * support that ui"), which is a refusal the product no longer has.
 *
 * Bytes are NOT identity: every asset carries a sha256 and it is only verified.
 *
 * ONE IMPLEMENTATION. The packer (`pack-dist.mjs`) and the shell's builder
 * (`package.mjs`) import this module; neither may compute a key of its own.
 *
 * GENERATION. These are hashes of sources *under a set of rules*, and the rules
 * can change — normalization, input set, the algorithm. Without a generation,
 * the same string could mean two things under two rule sets and `manifest.json`
 * would have no way to say which rules made it. So every value is stamped
 * `b<generation>-<hash12>`, `pair.identityVersion` carries the same number, and
 * the two are derived from ONE constant: changing the rules means incrementing
 * it here, and values under an old prefix are never recomputed or reused.
 *
 * HASH RULES — the contract that makes "same source, same identity" mean
 * something. They are platform-independent on purpose: `code-gate` compares the
 * tag made on a developer's machine with the value CI recomputes on
 * ubuntu-22.04, and the build matrix also runs Windows.
 *
 *   - hash RELATIVE paths and contents only: no mtime, no mode, no owner;
 *   - separate paths with `/` always — never `path.sep` (Windows returns `\`);
 *   - sort by UTF-8 byte order (`Buffer.compare`), never `localeCompare`;
 *   - normalize contents to LF — a CRLF worktree must not move the identity;
 *   - entries are case-sensitive by bytes; never depend on the filesystem's
 *     case folding (macOS APFS is case-insensitive by default);
 *   - paths must be ASCII (macOS stores names NFD, Linux NFC — non-ASCII names
 *     would hash differently for the same visual path);
 *   - do not follow symlinks, do not read `.git/`, `lib/` or `dist/`.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(HERE, '..');

/** Bump when the rules change (normalization, input set, algorithm).
 *  Generation 2 = the shell↔artifact key (`ecore`) retired: the identity is
 *  three keys, not four. Values under an old prefix are never recomputed. */
export const IDENTITY_GENERATION = 3;

/** Runtime floor = a PRODUCT promise, not a build machine's by-product.
 *  It used to be `min: ${process.versions.node}` in the packer: the same source
 *  minted on node 22 promised 22, on node 24 promised 24 — changing build
 *  machines changed an outward promise, and that promise is a hard gate
 *  ("node >= 22 required, found 21.x").
 *  Measured 2026-12-31 on node 22.23.5: all three probes green — backend-contract
 *  7/7, web 36/36, electron 76/76. So the floor is 22.
 *  **Order trap**: you cannot measure on 22 before lowering this, because the
 *  launcher refuses to start below the manifest's `runtime.node`. The sequence
 *  is: lower it, build, run the probes on 22, then keep it or put it back.
 */
export const NODE_RUNTIME_FLOOR = 22;

/** The BUILD machine's floor — deliberately a second constant. Upstream Theia 1.78
 *  declares `engines.node >= 24` (TypeScript 6, ESM-only runtime packages), so a
 *  build on 22 produces an artifact nobody vouched for. One number cannot promise
 *  both "the artifact runs on 22" and "it was built on 24". */
export const NODE_BUILD_FLOOR = 24;

export const IDENTITY_KEYS = ['deps', 'servercore', 'code'];

/** `code` inputs = artifact sources + shell contract sources + recipe.
 *  `servercore` inputs are inside this set on purpose: a contract edit that moved
 *  only `servercore` would leave `code` (the tag) unchanged, and the tag would
 *  already exist, so the change could never be published. */
export const IDENTITY_FACE_LIVE = [
    // artifact sources
    'packages/access/src/',
    'packages/access/package.json',
    'packages/access/tsconfig.json',
    'packages/launcher/src/',
    'packages/launcher/package.json',
    'packages/launcher/tsconfig.json',
    'packages/theia/scripts/',
    'packages/theia/esbuild.mjs',
    'packages/theia/gen-esbuild.browser.mjs',
    'packages/theia/gen-esbuild.node.mjs',
    'packages/theia/product.json',
    'packages/theia/package.json',
    'patches/',
    // recipe inputs
    'package-lock.json',
    // the shell's declared surface (still part of `code`: a contract edit must
    // move the deployment identity, because it changes what ships)
    'host/electron/src/contract/',
    'host/electron/src/main/theia/capabilities.ts',
    'host/electron/src/renderer/theia-preload.js',
];

/** Declared but not created yet. A directory that does not exist cannot be
 *  excluded, so these are carried as an explicit promise instead of a comment:
 *  the moment one appears the exporter fails and demands it be moved up. */
export const IDENTITY_FACE_PENDING = [];

export const IDENTITY_FACE = [...IDENTITY_FACE_LIVE, ...IDENTITY_FACE_PENDING];

/** True when a repo-relative path is inside the identity face. */
export const isIdentityFace = rel => IDENTITY_FACE.some(p => rel.startsWith(p));

/** The surface each key is derived from. `deps` is not a file set (it is read
 *  from declarations), so it has no entry here. */
export const SERVERCORE_FACE = ['packages/launcher/src/wire.ts'];

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const stamp = hash => `b${IDENTITY_GENERATION}-${hash.slice(0, 12)}`;

/** Walk `rel` (file or directory) and return `path:content` lines, sorted by
 *  path bytes. Symlinks are refused rather than followed. */
function collect(root, rel, out = []) {
    const abs = join(root, rel);
    if (!existsSync(abs)) {
        throw new Error(`identity: face entry missing: ${rel} (a declared input that does not exist is a lie)`);
    }
    if (/[^\x20-\x7e]/.test(rel)) {
        throw new Error(`identity: non-ASCII path in the face: ${rel} (macOS NFD vs Linux NFC would hash differently)`);
    }
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) {
        throw new Error(`identity: refusing to follow a symlink inside the face: ${rel}`);
    }
    if (st.isDirectory()) {
        const names = readdirSync(abs).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
        for (const name of names) collect(root, `${rel}/${name}`, out);
        return out;
    }
    const body = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    out.push(`${rel}:${sha256(Buffer.from(body, 'utf8'))}`);
    return out;
}

/** Hash a declared set of paths. Sections are labelled so two sets cannot
 *  alias each other, and sorted by path bytes for a platform-independent order. */
export function hashFace(root, face, label) {
    const lines = [];
    for (const entry of face) collect(root, entry.replace(/\/$/, ''), lines);
    lines.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return sha256(Buffer.from(`${label}\n${lines.join('\n')}\n`, 'utf8'));
}

/** `deps` — the DECLARED box: Theia versions, plugin name@version, node floor.
 *  Declared, not expanded: builtin 1.108.2 expands to ~90 plugins, and hashing
 *  the expansion would move the key on every upstream repack.
 *  The node floor is read from this module's constant — never from `manifest.json`
 *  (that is an output, and reading it back would be a cycle). */
export function depsText(root = REPO_ROOT) {
    const pkg = JSON.parse(readFileSync(join(root, 'packages/theia/package.json'), 'utf8'));
    const lines = [`node:${NODE_RUNTIME_FLOOR}`];
    for (const name of Object.keys(pkg.dependencies ?? {}).filter(n => n.startsWith('@theia/')).sort()) {
        lines.push(`theia:${name}@${pkg.dependencies[name]}`);
    }
    for (const name of Object.keys(pkg.theiaPlugins ?? {}).sort()) {
        const url = String(pkg.theiaPlugins[name]);
        const matches = [...url.matchAll(/(\d+\.\d+\.\d+)/g)];
        const version = matches.length ? matches[matches.length - 1][1] : 'unknown';
        lines.push(`plugin:${name}@${version}`);
    }
    return lines.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).join('\n');
}

/** All three keys for the tree at `root`. Pure function of the sources. */
export function deriveIdentity(root = REPO_ROOT) {
    const deps = stamp(sha256(Buffer.from(depsText(root), 'utf8')));
    const servercore = stamp(hashFace(root, SERVERCORE_FACE, 'servercore'));
    const recipe = `deps:${deps}\nnode:${NODE_RUNTIME_FLOOR}\n`;
    const code = stamp(sha256(Buffer.from(
        hashFace(root, IDENTITY_FACE_LIVE, 'code') + '\n' + recipe, 'utf8')));
    return { identityVersion: IDENTITY_GENERATION, deps, servercore, code };
}

/** Face entries that do not match a tracked file — the exporter's tripwire.
 *  Live entries must match; pending entries must NOT (a directory that appears
 *  while still declared pending would silently leave the identity face). */
export function identityFaceViolations(root = REPO_ROOT) {
    const out = [];
    for (const entry of IDENTITY_FACE_LIVE) {
        if (!existsSync(join(root, entry))) {
            out.push(`identity-face entry matches no file: ${entry}`);
        }
    }
    for (const entry of IDENTITY_FACE_PENDING) {
        if (existsSync(join(root, entry))) {
            out.push(`identity-face entry is declared pending but now exists: ${entry} — move it into IDENTITY_FACE_LIVE in scripts/identity.mjs`);
        }
    }
    return out;
}

/** Repo-relative paths inside the face with uncommitted changes (R-4.3).
 *  A tree with no git metadata (the exported snapshot) has nothing uncommitted,
 *  so the check passes there — it must, because the snapshot has to reproduce
 *  the same keys. */
export function dirtyFaceFiles(root = REPO_ROOT) {
    const git = (...args) => {
        try {
            return execFileSyncQuiet(root, ['git', ...args]);
        } catch {
            return null;
        }
    };
    if (git('rev-parse', '--is-inside-work-tree') === null) return [];
    const porcelain = git('status', '--porcelain', '--', ...IDENTITY_FACE);
    if (porcelain === null) return [];
    return porcelain.split('\n').map(l => l.slice(3).trim()).filter(Boolean);
}

function execFileSyncQuiet(root, args) {
    try {
        return execFileSync(args[0], args.slice(1), { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
        return null;
    }
}

/** R-5.4 — a change inside the contract surface must move `code`, and nothing
 *  else. Checked for real (a copy of the face, one appended line), not asserted
 *  in prose: the surface is what `code` hashes, and if the face list ever
 *  stopped containing it the identity would silently stop describing the
 *  contract it ships. */
export function identitySelfCheck(root = REPO_ROOT) {
    const tmp = mkdtempSync(join(tmpdir(), 'identity-self-'));
    try {
        for (const entry of IDENTITY_FACE_LIVE) {
            cpSync(join(root, entry), join(tmp, entry), { recursive: true });
        }
        const before = deriveIdentity(tmp);
        appendFileSync(join(tmp, 'host/electron/src/contract/index.ts'), '\n// self-check: one line, one key\n');
        const after = deriveIdentity(tmp);
        const moved = before.code !== after.code;
        const others = before.deps === after.deps && before.servercore === after.servercore;
        return { ok: moved && others, moved, others, before, after };
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}

// --- CLI: `node scripts/identity.mjs [--print|--json|--check-clean] ---------
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const args = process.argv.slice(2);
    const violations = identityFaceViolations(REPO_ROOT);
    if (violations.length) {
        console.error(violations.join('\n'));
        process.exit(1);
    }
    if (args.includes('--check-clean')) {
        const dirty = dirtyFaceFiles(REPO_ROOT);
        if (dirty.length) {
            console.error(`[identity] refusing to mint an identity from a dirty tree — commit or stash these first:\n  ${dirty.join('\n  ')}`);
            process.exit(1);
        }
    }
    const id = deriveIdentity(REPO_ROOT);
    if (args.includes('--self-check')) {
        const r = identitySelfCheck(REPO_ROOT);
        console.log(`[identity] self-check — contract surface edit: code ${r.moved ? 'MOVED' : 'did NOT move'}`
            + ` (${r.before.code} -> ${r.after.code}), other keys ${r.others ? 'unchanged' : 'MOVED TOO'}`);
        process.exit(r.ok ? 0 : 1);
    }
    if (args.includes('--json')) {
        console.log(JSON.stringify(id, null, 2));
    } else {
        for (const key of IDENTITY_KEYS) console.log(`${key.padEnd(9)} ${id[key]}`);
        console.log(`identityVersion ${id.identityVersion}`);
    }
}
