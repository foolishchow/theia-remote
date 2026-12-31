#!/usr/bin/env node
/**
 * check-published.mjs — reconcile THIS tree with the public face (G3).
 *
 * The snapshot exporter proves the export is clean (no internal identifiers) and,
 * since G1, that the exported tree carries the same four identity keys. What it
 * cannot know is whether what sits on GitHub is still THIS tree: the push is a
 * human action (`make snapshot` prints "not pushed"), so "the public main is
 * current" was a fact nobody checked. A stale snapshot can be tagged and
 * released — `code-gate` recomputes the code from the snapshot's own tree and
 * passes, because the tag and the tree agree with each other; they just agree
 * with an old tree.
 *
 * This answers the one question a tag gate cannot: is this tree published?
 *
 *   main snapshot's code  ==  this tree's code   → the public face is current
 *   main snapshot's surface == this tree's surface → every public file matches
 *   tag b<N>-<code> exists on the public repo   → it has been released
 *
 * The surface hash is the second half of the same question: `code` hashes the
 * identity face (artifact sources + recipe), so a commit touching only root
 * scripts, the Makefile, AGENTS.md or docs leaves `code` unchanged while the
 * public face changes. The snapshot commit's body carries it (`surface <sha256>`),
 * and the reconciler recomputes it from this tree.
 *
 * usage:
 *   node scripts/check-published.mjs [--json]
 *
 * env:
 *   THEIA_REMOTE_PUBLIC_REPO   owner/name (default: foolishchow/theia-remote)
 *   THEIA_REMOTE_PUBLIC_URL    clone URL (default: https://github.com/<repo>.git)
 *
 * exit: 0 = consistent (published, or mirrored and not yet released)
 *       1 = drift (the public face is a different tree than this one)
 *       2 = the public face could not be read (network / auth)
 *
 * Network: `git` only (it reads the proxy env vars on its own). No token, no
 * API — the public repository is public, and a shallow fetch of one commit is
 * the whole cost.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, deriveIdentity } from './identity.mjs';

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');

const REPO = process.env.THEIA_REMOTE_PUBLIC_REPO || 'foolishchow/theia-remote';
const URL = process.env.THEIA_REMOTE_PUBLIC_URL || `https://github.com/${REPO}.git`;

const { code: localCode } = deriveIdentity(REPO_ROOT);

// The surface hash is the exporter's own computation — run it in check mode
// (writes nothing) so the reconciler cannot drift from the exporter.
const localSurface = (() => {
    const out = execFileSync('node', [join(REPO_ROOT, 'scripts/make-snapshot.mjs'), '--check', '--json'], {
        cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    });
    return JSON.parse(out.trim()).surface;
})();

function git(args, cwd = REPO_ROOT) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function tryGit(args, cwd) {
    try {
        return git(args, cwd);
    } catch {
        return null;
    }
}

function die(code, message) {
    console.error(`[published] ${message}`);
    process.exit(code);
}

// ---- the public face's current commit --------------------------------------
let mainSha = null;
try {
    mainSha = git(['ls-remote', URL, 'refs/heads/main']).split(/\s+/)[0] || null;
} catch (err) {
    die(2, `cannot read the public repository (${URL}) — check the network/proxy: ${String(err.message).split('\n')[0]}`);
}

// A missing main is a readable fact, not a network failure.
if (!mainSha) {
    const out = { repo: REPO, localCode, publicMain: null, publicCode: null, published: false, state: 'empty' };
    if (JSON_OUT) console.log(JSON.stringify(out));
    else console.log(`[published] ${REPO} has no main branch — nothing to reconcile`);
    process.exit(0);
}

// ---- the snapshot's own code (from its single-commit message) --------------
// The snapshot is one commit whose subject is `theia-remote <code> — public
// snapshot`. Fetching that one commit into a throwaway repository keeps the
// local checkout untouched and needs no API token.
let subject = null;
let body = '';
const tmp = mkdtempSync(join(tmpdir(), 'check-published-'));
try {
    if (tryGit(['init', '-q'], tmp) === null) die(2, 'cannot create a temporary repository');
    if (tryGit(['remote', 'add', 'origin', URL], tmp) === null) die(2, 'cannot configure the temporary repository');
    if (tryGit(['fetch', '-q', '--depth=1', 'origin', 'main'], tmp) === null) {
        die(2, `cannot fetch the public main (${URL}) — check the network/proxy`);
    }
    subject = git(['log', '-1', '--format=%s', 'FETCH_HEAD'], tmp);
    body = git(['log', '-1', '--format=%b', 'FETCH_HEAD'], tmp);
} finally {
    rmSync(tmp, { recursive: true, force: true });
}

const match = /theia-remote (\S+) — public snapshot/.exec(subject || '');
const publicCode = match ? match[1] : null;
const surfaceMatch = /^surface ([0-9a-f]{64})\s*$/m.exec(body || '');
const publicSurface = surfaceMatch ? surfaceMatch[1] : null;

// ---- the tag: has this tree been released? ---------------------------------
let tags = [];
try {
    tags = git(['ls-remote', '--tags', URL])
        .split('\n')
        .map(l => l.split(/\s+/)[1])
        .filter(Boolean);
} catch {
    // A tag list we cannot read is not a reason to claim drift; report it.
    die(2, `cannot read the public tags (${URL})`);
}
const published = tags.includes(`refs/tags/${localCode}`);

// ---- verdict ---------------------------------------------------------------
const surfaceOk = publicSurface !== null && publicSurface === localSurface;
let state;
if (publicCode !== localCode || !surfaceOk) state = 'drift';
else if (published) state = 'published';
else state = 'mirrored';

const out = {
    repo: REPO,
    localCode,
    localSurface,
    publicMain: mainSha,
    publicCode,
    publicSurface,
    published,
    state,
};

if (JSON_OUT) {
    console.log(JSON.stringify(out));
} else {
    console.log(`[published] repo        ${REPO}`);
    console.log(`[published] this tree   ${localCode}  surface ${localSurface.slice(0, 16)}…`);
    console.log(`[published] public main ${publicCode ?? '(unreadable)'}  surface ${publicSurface ? publicSurface.slice(0, 16) + '…' : '(none)'}  ${mainSha.slice(0, 12)}`);
    console.log(`[published] tag         ${localCode} ${published ? 'exists' : 'missing'}`);
    if (state === 'drift') {
        if (publicCode !== localCode) {
            console.error(`[published] DRIFT — the public face is a different tree (${publicCode}) than this one (${localCode}); ` +
                're-export and push the snapshot before tagging');
        } else {
            console.error('[published] DRIFT — same code, different public surface: ' +
                (publicSurface === null
                    ? 'the public snapshot carries no surface hash (it predates the marker)'
                    : 'the public files differ from this tree') +
                '; re-export and push the snapshot');
        }
    } else if (state === 'published') {
        console.log('[published] OK — the public face matches this tree and the tag exists');
    } else {
        console.log('[published] OK — the public face matches this tree; no tag yet (not released)');
    }
}

process.exit(state === 'drift' ? 1 : 0);
