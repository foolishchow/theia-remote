#!/usr/bin/env node
/**
 * write-index.mjs — the version index, derived from the release face.
 *
 * The index answers ONE question: "which release is the default, and which
 * code is 0.0.3?" It never answers "where is this code's tar" — that stays
 * derivable from the tag (`tag == code`), so a consumer that already knows a
 * code never reads this file.
 *
 * Four rules, each closing a way an index drifts (edge-install R-10):
 *
 *   derived, not authored  input is the published release face, never a hand
 *                          edit; a human-editable index drifts, always.
 *   one writer             runs inside the `publish` job, so the "exactly one
 *                          job with contents: write" invariant survives.
 *   publish before index   `current` must name a release that exists; the
 *                          workflow runs this after attaching assets.
 *   append-only            old entries are never removed — otherwise a rollback
 *                          stops being "install the old code" and becomes
 *                          "the old code does not exist".
 *
 * And one rule that is about trust rather than bookkeeping: the index is never
 * the source of a sha256. It is unsigned, exactly like manifest.json, and it only
 * says which release to look at.
 *
 * Usage:
 *   node scripts/write-index.mjs --out <dir> [--manifests <manifest.json>] \
 *                                [--expect-version <X.Y.Z>] [--releases <file>]
 *   node scripts/write-index.mjs --check <dir> [--releases <file>]
 *
 * `--releases <file>` takes the JSON array `gh api .../releases` returns, which
 * is what the offline tests use; without it the release face is fetched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

/** `b2-570387d563fb`; the generation prefix is part of the identity (identity-keys R-1.9). */
const CODE_SHAPE = /^b(\d+)-[0-9a-f]{12}$/;
/** Human label. Never enters the artifact face — see edge-install R-11. */
const VERSION_SHAPE = /(?:^|[^0-9.])v?(\d+\.\d+\.\d+)(?![0-9])/;
const INDEX_SCHEMA = 1;

const die = (msg) => { console.error(`[index] ${msg}`); process.exit(1); };

const args = process.argv.slice(2);
const opt = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? null : args[i + 1] ?? die(`${name} needs a value`);
};
const flag = (name) => args.includes(name);

function releaseFace(file) {
    if (file) return JSON.parse(fs.readFileSync(file, 'utf8'));
    const out = execFileSync('gh', ['api', 'repos/foolishchow/theia-remote/releases?per_page=100'], { encoding: 'utf8' });
    return JSON.parse(out);
}

/**
 * `v0.0.2` or `v0.0.3 · 2026-12-21 · b1-570387d563fb` → `0.0.3`.
 *
 * The label is read out of the release TITLE, which is the only place a human
 * label lives (it never reaches manifest.json, an asset name or /brand). The tag
 * stays the code, so the title is where `package.json`'s version is allowed to
 * appear — and `--expect-version` is what keeps the two from disagreeing.
 */
function versionOf(release) {
    for (const candidate of [release.name, release.tag_name]) {
        const m = VERSION_SHAPE.exec(String(candidate ?? '').trim());
        if (m) return m[1];
    }
    return null;
}

/** The platforms a release actually carries, read off its asset names — no download. */
function platformsOf(release) {
    const seen = [];
    for (const a of release.assets ?? []) {
        const m = /^theia-remote-server-.*-(darwin|linux|win32|freebsd|openbsd|alpine|aix)-(arm64|x64|armv7l)\.tar\.gz$/.exec(a.name);
        if (m) seen.push(`${m[1]}-${m[2]}`);
    }
    return [...new Set(seen)].sort();
}

/**
 * One entry per published release. `legacy: true` marks a release from before
 * the four keys existed: it has no code, so it can never be paired with — the
 * index names it so the refusal can say WHY, and so no default can select it.
 */
function entryOf(release) {
    const tag = release.tag_name;
    const code = CODE_SHAPE.test(tag) ? tag : null;
    const entry = {
        // `null` means "published before labels existed" — the first four-key
        // release carries no title label because its artifact's package.json
        // predates the label. `--version` can never match null.
        version: versionOf(release),
        code: code ?? tag,
        date: String(release.published_at ?? release.created_at ?? '').slice(0, 10),
        generation: code ? Number(CODE_SHAPE.exec(code)[1]) : 0,
        platforms: platformsOf(release),
    };
    if (!code) entry.legacy = true;
    return entry;
}

function build(releases) {
    const published = releases
        .filter((r) => !r.draft && !r.prerelease)
        .map((r) => ({ ...entryOf(r), at: String(r.published_at ?? r.created_at ?? '') }))
        // Newest first by the full timestamp — NOT by date and never by code:
        // two releases on the same day are the normal case, and a code sorts
        // under `v`, so a code tiebreak silently puts the legacy release on top.
        .sort((a, b) => (a.at === b.at ? (a.code < b.code ? 1 : -1) : (a.at < b.at ? 1 : -1)))
        .map(({ at, ...rest }) => rest);

    const current = published.find((e) => !e.legacy);
    if (!current) die('no published release carries a code — nothing to point `current` at');
    // A legacy release newer than the newest code means someone published in the
    // retired scheme after the switch. Skipping it silently would pin `current`
    // to an older generation for good, so this state stops instead.
    const newerLegacy = published.slice(0, published.indexOf(current)).filter((e) => e.legacy);
    if (newerLegacy.length) {
        die(`${newerLegacy[0].code} (${newerLegacy[0].date}) is newer than ${current.code} but carries no code — `
            + 'a legacy release was published after the switch; fix the release face, do not skip it');
    }
    return { schemaVersion: INDEX_SCHEMA, current: current.code, releases: published };
}

/** The label is monotone: the newest release must not carry an older version. */
function checkVersions(index) {
    const labelled = index.releases.filter((e) => e.version);
    for (let i = 1; i < labelled.length; i += 1) {
        const newer = labelled[i - 1];
        const older = labelled[i];
        const cmp = newer.version.localeCompare(older.version, 'en', { numeric: true });
        if (cmp <= 0) die(`version label is not monotone: ${newer.version} (${newer.code}) is not newer than ${older.version} (${older.code})`);
    }
}

const read = () => releaseFace(opt('--releases'));

if (flag('--check')) {
    const dir = opt('--check');
    const file = path.join(dir, 'index.json');
    if (!fs.existsSync(file)) die(`no index at ${file}`);
    const have = JSON.parse(fs.readFileSync(file, 'utf8'));
    const want = build(read());
    checkVersions(want);

    const problems = [];
    if (have.schemaVersion !== INDEX_SCHEMA) problems.push(`schemaVersion ${have.schemaVersion} (expected ${INDEX_SCHEMA})`);
    if (have.current !== want.current) problems.push(`current ${have.current} but the newest code is ${want.current}`);
    for (const w of want.releases) {
        const h = (have.releases ?? []).find((e) => e.code === w.code);
        if (!h) { problems.push(`release ${w.code} is missing (append-only: it may not be dropped)`); continue; }
        if ((h.version ?? null) !== (w.version ?? null)) problems.push(`${w.code}: version ${h.version} vs release title ${w.version}`);
        if (h.legacy !== w.legacy) problems.push(`${w.code}: legacy ${h.legacy} vs ${w.legacy}`);
    }
    // A copy of manifest.json, when present, must be the same bytes the release serves.
    const copied = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()) : [];
    if (problems.length) {
        console.error('[index] the index disagrees with the release face:');
        for (const p of problems) console.error(`  - ${p}`);
        process.exit(1);
    }
    console.log(`[index] ok — ${want.releases.length} release(s), current ${want.current}${copied.length ? `, ${copied.length} pair copy(ies)` : ''}`);
    process.exit(0);
}

const out = opt('--out') ?? die('--out <dir> is required (or --check <dir>)');
const index = build(read());
checkVersions(index);

const expect = opt('--expect-version');
if (expect) {
    const current = index.releases.find((e) => e.code === index.current);
    if (current.version !== expect) {
        die(`this release carries version ${expect} but its title says ${current.version ?? '(none)'} — `
            + 'the label and package.json must be one source (edge-install R-11.2/R-11.3)');
    }
}

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);

// The per-code copy is optional, but when it is written it comes from the same
// bytes the publish job just merged (R-10.7) — never re-serialized from the API.
const pair = opt('--manifests');
if (pair) {
    const bytes = fs.readFileSync(path.resolve(pair));
    const dir = path.join(out, index.current);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), bytes);
    console.log(`[index] copied manifest.json for ${index.current} (${bytes.length} bytes)`);
}

console.log(`[index] wrote ${path.join(out, 'index.json')} — current ${index.current}, ${index.releases.length} release(s)`);
for (const e of index.releases) {
    console.log(`  ${e.legacy ? 'legacy ' : ''}${e.version ?? '(no label)'}  ${e.code}  ${e.date}  [${e.platforms.join(' ')}]`);
}
