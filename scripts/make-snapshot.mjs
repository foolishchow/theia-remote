#!/usr/bin/env node
/**
 * make-snapshot.mjs — export the PUBLIC snapshot from the live tree, and prove
 * it is clean.
 *
 * Why this exists: the public face was clean by accident. Every internal
 * identifier (`code.impl.fun`, the internal repo name, the checkout name, two
 * internal project names) happened to live inside `docs/actions/**`, which is
 * excluded wholesale. "Happens to be clean" is not a property you can ship
 * twice — the orphan snapshot branch that once proved it has been pruned. This
 * script makes the cleanliness a MECHANISM: export from the tracked surface,
 * neutralize internal narrative, then scan the RESULT for forbidden strings and
 * fail loudly.
 *
 * usage:
 *   node scripts/make-snapshot.mjs [--out <dir>] [--git] [--check] [--json]
 *
 *   --out <dir>   where to write (default: <repo>/.snapshot)
 *   --git         also `git init` + ONE commit in <dir> (single-commit snapshot,
 *                 no history). Never pushes.
 *   --check       write nothing; compute the same output in memory, scan it, and
 *                 report. This is the CI form (a PR that adds an internal name
 *                 fails here instead of shipping it).
 *   --json        machine-readable receipt on stdout (CI log parsers).
 *
 * The surface is `git ls-files`: build products (`lib/`, `dist/`, `bin/`,
 * `plugins/`) are gitignored, so they cannot leak into a snapshot by
 * construction.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDENTITY_FACE_LIVE, IDENTITY_FACE_PENDING, IDENTITY_KEYS, deriveIdentity, isIdentityFace } from './identity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Whole directories that never ship. `docs/actions/**` = the internal process
 *  record (and this script's own Action docs) — excluding it is also why the
 *  internal-name scan below has nothing to find. */
const EXCLUDE_PREFIXES = ['docs/actions/'];

/* Where the rewrites may NOT go: the IDENTITY FACE.
 *
 *  Identity is derived from SOURCE (see `scripts/identity.mjs`), so every input
 *  of that derivation is a file a rewrite would silently move: the public
 *  snapshot would compute a different `code` than this tree, from
 *  the same commit. The list lives in identity.mjs — one copy, because a second
 *  hand-kept copy is exactly how the two sides drift. */

/** Internal narrative is neutralized instead of hand-edited: the internal files
 *  keep their precise attribution (it is real traceability), the public
 *  projection drops it. Order matters — most specific first. */
const REWRITES = [
    [/owner\s+\d{4}-\d{2}-\d{2}\s*裁定/g, '裁定', 'owner-verdict'],
    [/[（(]\s*owner\s+\d{4}-\d{2}-\d{2}\s*[）)]/g, '', 'owner-paren'],
    [/owner\s+\d{4}-\d{2}-\d{2}/g, '此前', 'owner-bare'],
];

/** Text suffixes the rewrites apply to. Everything else is copied byte for byte
 *  and scanned by size-bounded binary rules only. */
const TEXT_EXT = new Set(['.md', '.mjs', '.cjs', '.js', '.ts', '.json', '.yml', '.yaml', '.txt', '.patch', '.html', '.css', '.svg', '.mts', '.cts']);

/** Forbidden in the public face.
 *
 *  The personal-path rule is deliberately a SHAPE (`/Users/<someone>/`), not the
 *  literal `/Users/`: the build docs talk about absolute paths on purpose and
 *  write them as `/Users/<me>/…`. Banning the literal would ban the explanation
 *  and leave the leak unchecked; banning the shape bans the leak only. */
const DENYLIST = [
    { id: 'internal-git-host', re: /impl\.fun/ },
    { id: 'internal-repo-name', re: /theia-polymorphism/ },
    { id: 'internal-worktree', re: /tp-178/ },
    { id: 'internal-predecessor', re: /mobile-webide-proposal/ },
    { id: 'internal-component', re: /vita-token-guard/ },
    { id: 'internal-action-path', re: /docs\/actions/ },
    { id: 'personal-path', re: /\/(?:Users|home)\/[A-Za-z0-9_-][A-Za-z0-9._-]*\// },
];

/** Files allowed to NAME what the scan forbids.
 *
 *  This script is the rule that excludes the internal process-record directory —
 *  the rule has to spell the directory out, and the script itself ships (it is
 *  the mechanism). Exempting exactly one file, with its own name in the list, is
 *  the smallest honest exception; anything else that mentions the directory is a
 *  leak. */
const DENYLIST_EXEMPT = new Set(['scripts/make-snapshot.mjs']);

/** Rules for the documentation face (markdown only).
 *
 *  A stranger reads these files, so they are English and they cite conclusions,
 *  not process. A reader who meets a decision id has to go looking for a file
 *  that does not ship with the repository; a reader who meets a paragraph of
 *  Chinese in an otherwise English document stops reading. Both are drift, so
 *  both are machine-checked rather than remembered. */
const DOC_RULES = [
    { id: 'doc-not-english', re: /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/ },
    { id: 'doc-process-id', re: /\bP-0\d{2}\b/ },
];

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const optValue = (n) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
};
const OUT = path.resolve(optValue('--out') ?? path.join(ROOT, '.snapshot'));
const CHECK = flag('--check');
const GIT = flag('--git');
const JSON_OUT = flag('--json');

const fail = (msg) => {
    console.error(`[snapshot] FAIL — ${msg}`);
    process.exit(1);
};

const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean);

// The face is a promise about specific files, and a promise nobody checks
// rots. Live entries must match something (a typo or an upstream rename would
// otherwise leave the promise unkept and silent); pending entries must match
// nothing, so the day the directory appears this fails and demands the entry be
// promoted instead of quietly staying "pending" forever.
for (const prefix of IDENTITY_FACE_LIVE) {
    if (!tracked.some(f => f.startsWith(prefix))) {
        fail(`identity-face entry matches no tracked file: ${prefix}`);
    }
}
for (const prefix of IDENTITY_FACE_PENDING) {
    if (tracked.some(f => f.startsWith(prefix))) {
        fail(`identity-face entry is declared pending but now exists: ${prefix} — move it into IDENTITY_FACE_LIVE in scripts/identity.mjs`);
    }
}
const kept = tracked.filter(f => !EXCLUDE_PREFIXES.some(p => f.startsWith(p)));

if (!kept.length) fail('the tracked surface is empty — is this a git checkout?');

// ---- pass 1: read, rewrite, scan -------------------------------------------
const rewrites = [];      // { file, line, rule }
const violations = [];    // { file, line, pattern, text }
const entries = [];       // { rel, buf, mode }
let scanned = 0, skipped = 0, docsScanned = 0;

for (const rel of kept) {
    const abs = path.join(ROOT, rel);
    const buf = fs.readFileSync(abs);
    const ext = path.extname(rel).toLowerCase();
    const isText = TEXT_EXT.has(ext);
    let out = buf;

    const rewriteAllowed = !isIdentityFace(rel);

    if (isText) {
        scanned++;
        if (ext === '.md') docsScanned++;
        let text = buf.toString('utf8');
        for (const [re, replacement, rule] of rewriteAllowed ? REWRITES : []) {
            text = text.replace(re, (...m) => {
                // count hits by line for the receipt (no capture groups ⇒ the
                // tail is always (offset, string))
                const offset = m[m.length - 2];
                const input = m[m.length - 1];
                const line = String(input).slice(0, offset).split('\n').length;
                rewrites.push({ file: rel, line, rule });
                return replacement;
            });
        }
        out = Buffer.from(text, 'utf8');
    } else {
        skipped++;
    }

    if (isText && !DENYLIST_EXEMPT.has(rel)) {
        const text = out.toString('utf8');
        const rules = ext === '.md' ? DENYLIST.concat(DOC_RULES) : DENYLIST;
        text.split('\n').forEach((line, i) => {
            for (const { id, re } of rules) {
                if (re.test(line)) violations.push({ file: rel, line: i + 1, pattern: id, text: line.trim().slice(0, 140) });
            }
        });
    }
    // a forbidden token in the PATH is a violation too (binary files can't be
    // scanned by content, but their names still speak)
    for (const { id, re } of DENYLIST) {
        if (re.test(rel)) violations.push({ file: rel, line: 0, pattern: id, text: '(path)' });
    }

    entries.push({ rel, buf: out, mode: fs.statSync(abs).mode });
}

if (violations.length) {
    for (const v of violations) console.error(`[snapshot] VIOLATION ${v.file}${v.line ? ':' + v.line : ''} — "${v.pattern}"  ${v.text}`);
    fail(`${violations.length} forbidden occurrence(s) in the public face`);
}

// ---- self-check: the surface accounting must close -------------------------
const excludedCount = tracked.length - kept.length;
if (excludedCount !== tracked.filter(f => EXCLUDE_PREFIXES.some(p => f.startsWith(p))).length) {
    fail('exclusion accounting does not close (a prefix rule is matching more than it claims)');
}

// ---- pass 2: write (or not) ------------------------------------------------
const byTop = {};
for (const e of entries) {
    const top = e.rel.includes('/') ? e.rel.split('/')[0] : '(root)';
    byTop[top] = (byTop[top] ?? 0) + 1;
}

if (!CHECK) {
    if (OUT === ROOT || ROOT.startsWith(OUT + path.sep)) fail(`refusing to write into ${OUT} (would clobber the checkout)`);
    fs.rmSync(OUT, { recursive: true, force: true });
    for (const e of entries) {
        const abs = path.join(OUT, e.rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, e.buf);
        fs.chmodSync(abs, e.mode & 0o777);
    }
}

// ---- G1: the exported tree must carry the SAME identity as the source -----
// The commit message is labelled with ROOT's code (below), so a snapshot whose
// own tree hashes differently would ship a lie: it passes the tag gate
// (`code-gate` recomputes from the snapshot's own tree) while naming the
// internal tree's identity. Exclusion or a narrative rewrite that cut into the
// identity face shows up here and nowhere else — a rewrite of a bundled source
// file moves `code`, and the snapshot would be tagged with a value its own tree
// cannot produce.
let identityChecked = false;
if (!CHECK) {
    let fromSnapshot;
    try {
        fromSnapshot = deriveIdentity(OUT);
    } catch (err) {
        fail(`G1: the exported tree has no derivable identity — ${err.message}`);
    }
    const fromTree = deriveIdentity(ROOT);
    const drift = IDENTITY_KEYS.filter(k => fromTree[k] !== fromSnapshot[k]);
    if (drift.length) {
        fail('G1: snapshot identity drifted from the tree — ' +
            drift.map(k => `${k}: tree=${fromTree[k]} snapshot=${fromSnapshot[k]}`).join('; '));
    }
    identityChecked = true;
}

// ---- the public surface's own hash -----------------------------------------
// `code` hashes the identity face (artifact sources, the recipe); it does NOT
// cover root scripts, the Makefile, AGENTS.md or docs — a commit touching only
// those leaves `code` unchanged while the public face changes. The commit body
// carries this surface hash so the reconciler can tell the two apart.
const surface = (() => {
    const h = createHash('sha256');
    for (const e of [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.rel), Buffer.from(b.rel)))) {
        h.update(e.rel);
        h.update('\0');
        h.update(e.buf);
        h.update('\0');
    }
    return h.digest('hex');
})();

let commit = null;
if (GIT) {
    if (CHECK) fail('--git cannot be combined with --check (check writes nothing)');
    const git = (...args) => execFileSync('git', ['-C', OUT, ...args], { encoding: 'utf8' });
    git('init', '-q');
    git('add', '-A');
    // The snapshot is named by its `code`, not by a version: there is no release
    // version number, and `package.json`'s `version` is a label no consumer
    // reads. The code is derived from the source this commit contains, so the
    // name on the commit and the tag on it are the same string.
    const { code } = deriveIdentity(ROOT);
    git('-c', 'user.name=theia-remote', '-c', 'user.email=snapshot@localhost',
        'commit', '-q', '-m', `theia-remote ${code} — public snapshot`,
        '-m', `surface ${surface}`);
    commit = git('rev-parse', 'HEAD').trim();
    const count = Number(git('rev-list', '--count', 'HEAD').trim());
    if (count !== 1) fail(`snapshot has ${count} commits (must be exactly 1)`);
}

// ---- receipt ---------------------------------------------------------------
const receipt = {
    mode: CHECK ? 'check' : 'write',
    out: CHECK ? null : OUT,
    tracked: tracked.length,
    excluded: excludedCount,
    files: entries.length,
    textScanned: scanned,
    docsScanned,
    binarySkipped: skipped,
    rewrites: rewrites.length,
    keptAttributions: kept.filter(f => isIdentityFace(f))
        .filter(f => /owner\s+\d{4}-\d{2}-\d{2}/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))).length,
    violations: violations.length,
    identityChecked,
    surface,
    byTop,
    commit,
};
if (JSON_OUT) {
    console.log(JSON.stringify(receipt));
} else {
    console.log(`[snapshot] ${CHECK ? 'check (nothing written)' : 'wrote ' + OUT}`);
    console.log(`[snapshot] surface: ${receipt.files} files (tracked ${receipt.tracked} − excluded ${receipt.excluded})`);
    console.log(`[snapshot] scan: ${receipt.textScanned} text / ${receipt.binarySkipped} binary skipped · violations 0`);
    if (identityChecked) console.log(`[snapshot] identity: four keys identical to the source tree (G1)`);
    console.log(`[snapshot] surface hash ${surface.slice(0, 16)}…`);
    console.log(`[snapshot] docs: ${receipt.docsScanned} markdown file(s) — English, no process ids`);
    console.log(`[snapshot] narrative neutralized: ${receipt.rewrites} occurrence(s)` +
        ` (identity-face files keep theirs: ${receipt.keptAttributions} — rewriting them would change the identity keys)`);
    if (rewrites.length) {
        const shown = rewrites.slice(0, 12);
        for (const r of shown) console.log(`[snapshot]   ${r.file}:${r.line}  ${r.rule}`);
        if (rewrites.length > shown.length) console.log(`[snapshot]   … ${rewrites.length - shown.length} more`);
    }
    console.log(`[snapshot] top: ${Object.entries(byTop).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    if (commit) console.log(`[snapshot] single commit ${commit} (not pushed)`);
}
