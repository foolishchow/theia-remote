#!/usr/bin/env node
/**
 * check-release-graph.mjs — assert the SHAPE of the publish pipeline.
 *
 * Why: `.github/workflows/**` cannot be type-checked and has never run on a
 * runner. What CAN be checked mechanically is the shape that a careless edit
 * breaks silently:
 *
 *   - the release graph (who builds what, who depends on whom);
 *   - the single-writer rule for the Release (exactly one job holds
 *     `contents: write` — otherwise two jobs race on the same Release);
 *   - the asset surface (a host installer that is built but never attached is
 *     the exact failure this Action exists to prevent);
 *   - the CI gate names not lying about counts.
 *
 * It reads the workflows as data, so it also catches YAML that parses but is
 * structurally wrong (a job that needs nothing, a job nobody needs).
 *
 * usage: node scripts/check-release-graph.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const YAML = require('yaml');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WF = path.join(ROOT, '.github', 'workflows');

const failures = [];
const passes = [];
const check = (name, ok, detail = '') => (ok ? passes : failures).push(`${name}${detail ? ' — ' + detail : ''}`);

const load = (f) => {
    const p = path.join(WF, f);
    if (!fs.existsSync(p)) {
        failures.push(`${f} missing`);
        return null;
    }
    return YAML.parse(fs.readFileSync(p, 'utf8'));
};

const release = load('release.yml');
const ci = load('ci.yml');

const jobNames = (wf) => Object.keys(wf?.jobs ?? {});
const needsOf = (wf, job) => {
    const n = wf?.jobs?.[job]?.needs;
    return n == null ? [] : Array.isArray(n) ? n : [n];
};
/** Every string a job would execute or pass to an action. */
const stepsOf = (wf, job) => wf?.jobs?.[job]?.steps ?? [];
const runText = (wf, job) => stepsOf(wf, job).map(s => s.run ?? '').join('\n');
const usesText = (wf, job) => stepsOf(wf, job).map(s => s.uses ?? '').join('\n');
const withText = (wf, job) => JSON.stringify(stepsOf(wf, job).map(s => s.with ?? {}));

if (release) {
    // 1. the graph
    const want = ['code-gate', 'build', 'assemble', 'host', 'publish'];
    const have = jobNames(release);
    check('release: job set is code-gate/build/assemble/host/publish',
        want.every(j => have.includes(j)), `have ${have.join(',')}`);
    check('release: host needs assemble', needsOf(release, 'host').includes('assemble'));
    check('release: publish needs assemble + host',
        ['assemble', 'host'].every(j => needsOf(release, 'publish').includes(j)),
        `needs ${needsOf(release, 'publish').join(',') || '(none)'}`);
    check('release: build needs code-gate', needsOf(release, 'build').includes('code-gate'));
    check('release: assemble needs build', needsOf(release, 'assemble').includes('build'));

    // 2. single writer for the Release
    const writers = have.filter(j => {
        const perms = release.jobs[j].permissions ?? {};
        const doc = release.permissions ?? {};
        const write = (p) => p?.contents === 'write';
        return write(perms) || (write(doc) && perms.contents === undefined && j === 'publish');
    });
    // `contents: write` 是权限,写 Release 是**动作**。索引 job 拿着同一个权限去推一条
    // 分支,所以这条不变式写成动作:只有一个 job 碰 Release,其余持有者必须够不着它。
    check('release: only the publish job writes the Release',
        writers.includes('publish') && /action-gh-release/.test(usesText(release, 'publish')),
        `writers: ${writers.join(',') || '(none)'}`);
    check('release: no other write-holder can touch the Release face',
        writers.filter(j => j !== 'publish').every(j =>
            !/action-gh-release/.test(usesText(release, j))
            && !/gh release (upload|edit|delete|create)/.test(runText(release, j))),
        writers.join(','));
    check('release: workflow-level permissions do not grant contents: write',
        (release.permissions?.contents ?? 'read') !== 'write');

    // 3. the asset surface (built ⇒ attached)
    check('release: publish uses action-gh-release', /action-gh-release/.test(usesText(release, 'publish')));
    const files = withText(release, 'publish');
    check('release: publish attaches the merged set', /release-set/.test(files), files.slice(0, 120));
    check('release: publish attaches host installers', /\.dmg/.test(files) && /\.exe/.test(files), files.slice(0, 120));
    // A receipt's paths ARE the asset names, so the staging tree must be flat when it is written.
    // The host installers arrive nested (host/host-mac/…); v0.0.2 shipped a receipt that named
    // `host/host-mac/x.dmg` — every hash right, every path unresolvable. Both halves are asserted:
    // the flattening step and the refusal that catches a bypassed one.
    const publishRun = runText(release, 'publish');
    check('release: publish flattens the installers into the asset root',
        /mv[^\n]*release-assets\//.test(publishRun) && /rm -rf release-assets\/host/.test(publishRun));
    // The refusal moved into scripts/write-receipt.mjs when the writer was extracted (so that the
    // gate could RUN it); the assertion moves with it instead of matching a string that is gone.
    const writerSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'write-receipt.mjs'), 'utf8');
    check('release: the receipt writer refuses a non-flat asset tree',
        /isDirectory/.test(writerSrc) && /not flat/.test(writerSrc));
    check('release: publish writes a sha256 receipt and attaches it',
        /write-receipt\.mjs --dir release-assets/.test(publishRun) && /release-assets\/SHA256SUMS\.txt/.test(files));

    // The installer is part of the release face: an operator should not have to find the repository
    // to get the thing that installs the release. Three chances to get it wrong, in the order they
    // bite: not staged, staged after the receipt (so the receipt misses it), or not attached.
    const stageAt = publishRun.search(/cp[^\n]*install\.sh[^\n]*release-assets\/install\.sh/);
    const receiptAt = publishRun.search(/write-receipt\.mjs --dir release-assets/);
    check('release: publish stages install.sh into the asset root', stageAt >= 0);
    check('release: the installer is staged before the receipt is written',
        stageAt >= 0 && receiptAt > stageAt, `stage@${stageAt} receipt@${receiptAt}`);
    check('release: publish attaches the installer', /release-assets\/install\.sh/.test(files), files.slice(0, 160));
    // An inline `node -e` can be read but never run outside CI — which is how v0.0.2's receipt
    // shipped four paths that did not exist. The writer is a script so that a gate can execute it.
    check('release: the receipt is written by scripts/write-receipt.mjs, not by inline YAML',
        receiptAt >= 0 && !/node -e[\s\S]{0,400}SHA256SUMS/.test(publishRun));
    // One tarball kind per platform. A second "runtime tarball" was retired: it was the install
    // tarball minus bin/config, so it shipped the same bytes twice and nothing consumed it once
    // hosts stopped unpacking backends (§9). Both ends are asserted — the build job handing it to
    // assemble and the publish job attaching it are two separate chances to resurrect it.
    check('release: publish attaches one tarball kind per platform (install tar, no retired backend tar)',
        /theia-remote-server-\*\.tar\.gz/.test(files) && !/backend-\*/.test(files), files.slice(0, 160));
    const buildFiles = withText(release, 'build');
    check('release: build hands assemble that same single tarball kind',
        /theia-remote-server-\*\.tar\.gz/.test(buildFiles) && !/backend-\*/.test(buildFiles), buildFiles.slice(0, 160));

    // 4. host job really packages, and from the merged pair
    const hostRun = runText(release, 'host');
    check('release: host runs package.mjs', /package\.mjs/.test(hostRun));
    check('release: host injects the merged pair into the shell dist',
        /manifest\.json/.test(hostRun) && /frontend\.tgz/.test(hostRun));
    const hostTargets = (release.jobs.host?.strategy?.matrix?.include ?? []).map(e => e.target);
    check('release: host covers both delivery targets',
        hostTargets.includes('mac') && hostTargets.includes('win'),
        `matrix targets: ${hostTargets.join(',') || '(none)'}`);
    check('release: host targets are the ones package.mjs knows',
        hostTargets.every(t => ['mac', 'win'].includes(t)), hostTargets.join(','));
    check('release: assemble no longer attaches assets (it only produces)',
        !/action-gh-release/.test(usesText(release, 'assemble')));

    // 5. triggers + versions
    // The tag IS the code, and the code carries its rule generation — so the
    // trigger must match the generation prefix, not a version string.
    check('release: triggers on tags b*-* (generation-agnostic: b<N>-<code>)', JSON.stringify(release.on ?? release.true ?? '').includes('b*-*'));
    check('release: code gate recomputes identity from this tree',
        /scripts\/identity\.mjs/.test(runText(release, 'code-gate')));
    check('release: publish prints both version lines (artifact + host)',
        /host\/electron\/package\.json/.test(runText(release, 'publish')));
    // ── 索引面(edge-install R-10)────────────────────────────────────────────
    // 索引只有一个写者,而它**不是** publish:一个 draft 不在发布面上,所以在创建 draft
    // 的那一跑里写索引,只能写错或拒绝(2026-12-21 实测:标题读出 `(none)`、job 红、
    // draft 却是齐的 —— F-59)。写索引的入口搬进 index.yml:三个触发、一个写者。
    // `--out` 才是"写",`--check` 只是"读":只匹配文件名时,把写步骤删掉而留下校验步骤
    // 会让这条门继续绿(2026-12-21 实测,已修)。
    const WRITES_INDEX = /write-index\.mjs --out/;
    const indexWf = load('index.yml');
    const indexRun = indexWf ? runText(indexWf, 'index') : '';
    check('release: publish does not write the index itself',
        !/write-index\.mjs/.test(publishRun));
    check('release: publish hands indexing to the index workflow',
        /workflows\/index\.yml/.test(JSON.stringify(release.jobs?.index ?? {})));
    check('release: the index job is skipped while the release is a draft',
        /needs\.publish\.outputs\.draft/.test(String(release.jobs?.index?.if ?? ''))
        && /draft/.test(JSON.stringify(release.jobs?.publish?.outputs ?? {})));
    check('index: index.yml is the only place the index is written',
        WRITES_INDEX.test(indexRun)
        && [[ci, 'ci.yml'], [release, 'release.yml']].every(([wf, f]) =>
            !wf || jobNames(wf).every(j => !WRITES_INDEX.test(runText(wf, j)))), 'also written outside index.yml');
    check('index: write, push and verify all live in the index workflow',
        WRITES_INDEX.test(indexRun) && /HEAD:index/.test(indexRun) && /write-index\.mjs --check/.test(indexRun));
    check('index: the expected version comes from package.json, not from a literal',
        /package\.json'\)\.version/.test(indexRun));
    // `workflow_dispatch:` 没有 body,解析出来是 null —— 判据是键存在,不是值为真。
    const indexOn = indexWf?.on ?? {};
    check('index: the workflow is reachable from all three entry points',
        indexOn.release?.types?.includes?.('published')
        && 'workflow_dispatch' in indexOn && 'workflow_call' in indexOn,
        Object.keys(indexOn).join(','));
    check('index: runs are serialized, so the branch has one writer at a time',
        /index-branch/.test(String(indexWf?.concurrency?.group ?? '')));
    // A step that shells out to `gh` needs the token in its own `env:` — the action context is not
    // inherited, and the failure lands after the release looks complete (F-58). Per step, because
    // one missing env is all it takes.
    for (const step of stepsOf(indexWf, 'index')) {
        if (!step.run || !/write-index\.mjs/.test(step.run)) continue;
        check(`index: "${step.name}" passes GH_TOKEN to the index writer`,
            Boolean(step.env && step.env.GH_TOKEN));
    }
    check('release: the label is composed from package.json + the tag date',
        /git log -1 --format=%cs/.test(publishRun) && /package\.json'\)\.version/.test(publishRun),
        publishRun.slice(0, 0));
    check('release: the release title carries the label',
        // withText() is JSON, so the field reads `"name":"${{ … }}"` — match the shape, not the YAML spelling
        /"name"\s*:\s*"\$\{\{ steps\.label\.outputs\.title \}\}"/.test(withText(release, 'publish')),
        withText(release, 'publish').slice(0, 160));

}

if (ci) {
    const all = jobNames(ci).map(j => runText(ci, j)).join('\n');
    check('ci: runs the web probe', /make test-web/.test(all));
    check('ci: runs the backend probe', /make test-backend/.test(all));
    check('release: assemble re-checks a re-ship (same code, same delivery)',
        /compare-delivery\.mjs/.test(runText(release, 'assemble')));
    check('ci: runs the snapshot check', /make-snapshot\.mjs --check/.test(all));
    check('ci: runs the contract surfaces gate', /check-contract\.mjs/.test(all));
    check('ci: runs the installer contract gate',
        /check-install/.test(all), all.includes('check-install') ? '' : 'no check-install in ci');
    check('ci: syntax-checks the installer with dash (Debian sh)',
        /dash -n install\.sh/.test(all));
    check('ci: runs the retired-name inventory gate', /check-inventory\.mjs/.test(all));
    check('ci: runs this graph check', /check-release-graph\.mjs/.test(all));
    check('ci: runs the re-ship gate self-test (the gate must be able to pass)',
        /check-compare-delivery\.mjs/.test(all));
    check('ci: triggers on push + pull_request',
        !!ci.on?.push && !!ci.on?.pull_request);
}

// 6. gate names must not lie: no stale counts anywhere in the workflows
for (const [f, wf] of [['ci.yml', ci], ['release.yml', release]]) {
    if (!wf) continue;
    const raw = fs.readFileSync(path.join(WF, f), 'utf8');
    check(`${f}: no stale gate counts`, !/\b(?:20|25|46|52|55|56|58|96|98)\s*(?:gate|个 gate)/i.test(raw));
}

// The receipt writer is RUN, not read: a receipt nobody can execute is a receipt nobody checks.
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-'));
    const writer = path.join(ROOT, 'scripts', 'write-receipt.mjs');
    fs.writeFileSync(path.join(dir, 'install.sh'), '#!/bin/sh\n');
    fs.writeFileSync(path.join(dir, 'manifest.json'), '{}\n');
    fs.writeFileSync(path.join(dir, 'frontend.tgz'), 'x');
    fs.writeFileSync(path.join(dir, 'theia-remote-server-b1-x-linux-x64.tar.gz'), 'y');
    const ok = spawnSync('node', [writer, '--dir', dir], { encoding: 'utf8' });
    const rows = ok.status === 0
        ? fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')
        : [];
    const names = rows.map((l) => l.slice(l.indexOf('  ') + 2));
    check('release: the receipt writer lists the installer', names.includes('install.sh'), names.join(','));
    check('release: every receipt path is an asset name (no slash, no self-reference)',
        rows.length === 4 && names.every((n) => !n.includes('/') && n !== 'SHA256SUMS.txt'));
    check('release: the receipt is sorted in byte order',
        names.join(',') === [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).join(','));
    fs.mkdirSync(path.join(dir, 'host'));
    const bad = spawnSync('node', [writer, '--dir', dir], { encoding: 'utf8' });
    check('release: the writer refuses a nested tree instead of writing a lie',
        bad.status === 1 && /not flat/.test(bad.stderr), `exit ${bad.status}`);
    fs.rmSync(dir, { recursive: true, force: true });
}

// A8 (pair-acquire) — the release SOURCE is DERIVED, never written down: a fork
// that changes `repository` ships a host that fetches from the fork, with no
// second URL literal to forget. Grep over the shipped host source, plus a check
// that the derivation still HAS an input at runtime (a packaged app reads its
// own package.json, so `repository` must survive packaging).
{
    const hostSrc = path.join(ROOT, 'host', 'electron', 'src');
    const files = [];
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) { walk(f); } else if (/\.ts$/.test(e.name)) { files.push(f); }
        }
    };
    walk(hostSrc);
    // A CONCRETE owner/repo, not the template: `github.com/${slug}/releases` is
    // the derivation and must stay; `github.com/foolishchow/…` is a hardcoded
    // source that a fork would silently inherit.
    const hardcoded = files.filter(f => /https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases/.test(fs.readFileSync(f, 'utf8')));
    check('source: no hardcoded release URL in the host — the base is derived from package.json.repository',
        hardcoded.length === 0, hardcoded.map(f => path.relative(ROOT, f)).join(','));
    const acquire = fs.readFileSync(path.join(hostSrc, 'main', 'theia', 'acquire.ts'), 'utf8');
    check('source: the fetch base is composed from `repository` (owner/repo → /releases/download)',
        /repository/.test(acquire) && /releases\/download/.test(acquire) && /repoSlug/.test(acquire));
    const hostPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'host', 'electron', 'package.json'), 'utf8'));
    check('source: the app package.json carries `repository` — the derivation needs an input at runtime',
        typeof hostPkg.repository?.url === 'string' && /github\.com/.test(hostPkg.repository.url));
}

// A10 (pair-acquire A-10 / edge-install R-10) — OLD RELEASES ARE NEVER REMOVED.
// The rule is OPERATIONAL, so this asserts the two halves that can be asserted:
// nothing in the workflows can delete a release, and the index has no hidden
// memory — it mirrors the face, so a deletion would be VISIBLE, never masked.
{
    const deleting = [...fs.readdirSync(WF)].filter(f =>
        /gh release delete|releases\/[^\s]*\bDELETE\b|--cleanup-tag/.test(fs.readFileSync(path.join(WF, f), 'utf8')));
    check('index: no workflow can delete a release (an old release IS the rollback path, R-10)',
        deleting.length === 0, deleting.join(','));
    const writer = path.join(ROOT, 'scripts', 'write-index.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'index-retain-'));
    const rel = (tag, version, at) => ({
        tag_name: tag, name: `${version} · ${at.slice(0, 10)} · ${tag}`, draft: false, prerelease: false,
        published_at: at, assets: [{ name: `theia-remote-server-${version}-darwin-arm64.tar.gz` }],
    });
    const NEW = rel('b1-ffffffffffff', '0.0.4', '2026-12-22T10:00:00Z');
    const OLD = rel('b1-aaaaaaaaaaaa', '0.0.3', '2026-12-21T10:00:00Z');
    const LEG = { tag_name: 'v0.0.2', name: 'v0.0.2', draft: false, prerelease: false, published_at: '2026-12-20T10:00:00Z', assets: [] };
    const face = (list, name) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(list)); return f; };
    const wrote = spawnSync('node', [writer, '--out', dir, '--releases', face([NEW, OLD, LEG], 'all.json')], { encoding: 'utf8' });
    const index = wrote.status === 0 ? JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')) : { releases: [] };
    const kept = ['b1-ffffffffffff', 'b1-aaaaaaaaaaaa', 'v0.0.2'].every(c => index.releases.some(e => e.code === c));
    check('index: a newer release does not remove the older ones from the index (all three survive, current = newest)',
        wrote.status === 0 && index.current === 'b1-ffffffffffff' && kept,
        `exit ${wrote.status} ${(index.releases ?? []).map(e => e.code).join(',') || '(none)'}`);
    const gone = spawnSync('node', [writer, '--out', dir, '--releases', face([NEW, LEG], 'gone.json')], { encoding: 'utf8' });
    const after = gone.status === 0 ? JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')) : { releases: [] };
    check('index: the index mirrors the face — a release deleted from the face DISAPPEARS from the index (no hidden memory that would mask it)',
        gone.status === 0 && !after.releases.some(e => e.code === 'b1-aaaaaaaaaaaa'),
        `exit ${gone.status} ${(after.releases ?? []).map(e => e.code).join(',') || '(none)'}`);
    fs.rmSync(dir, { recursive: true, force: true });
}

for (const p of passes) console.log(`PASS  ${p}`);
for (const f of failures) console.log(`FAIL  ${f}`);
console.log(`\nrelease graph: ${passes.length} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
