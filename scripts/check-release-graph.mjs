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
    check('release: exactly one job may write contents (single Release writer)',
        writers.length === 1 && writers[0] === 'publish', `writers: ${writers.join(',') || '(none)'}`);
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
    check('release: the receipt refuses a non-flat asset tree',
        /isDirectory/.test(publishRun) && /not flat/.test(publishRun));
    check('release: publish writes a sha256 receipt', /SHA256SUMS/.test(runText(release, 'publish')));
    // One tarball kind per platform. A second "backend tarball" was retired: it was the install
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
        /pair\.json/.test(hostRun) && /frontend\.tgz/.test(hostRun));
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
    check('release: triggers on tags b1-*', JSON.stringify(release.on ?? release.true ?? '').includes('b1-*'));
    check('release: code gate recomputes identity from this tree',
        /scripts\/identity\.mjs/.test(runText(release, 'code-gate')));
    check('release: publish prints both version lines (artifact + host)',
        /packages\/electron\/package\.json/.test(runText(release, 'publish')));
}

if (ci) {
    const all = jobNames(ci).map(j => runText(ci, j)).join('\n');
    check('ci: runs the web probe', /make test-web/.test(all));
    check('ci: runs the backend probe', /make test-backend/.test(all));
    check('release: assemble re-checks a re-ship (same code, same delivery)',
        /compare-delivery\.mjs/.test(runText(release, 'assemble')));
    check('ci: runs the snapshot check', /make-snapshot\.mjs --check/.test(all));
    check('ci: runs the contract surfaces gate', /check-contract\.mjs/.test(all));
    check('ci: runs the retired-name inventory gate', /check-inventory\.mjs/.test(all));
    check('ci: runs this graph check', /check-release-graph\.mjs/.test(all));
    check('ci: triggers on push + pull_request',
        !!ci.on?.push && !!ci.on?.pull_request);
}

// 6. gate names must not lie: no stale counts anywhere in the workflows
for (const [f, wf] of [['ci.yml', ci], ['release.yml', release]]) {
    if (!wf) continue;
    const raw = fs.readFileSync(path.join(WF, f), 'utf8');
    check(`${f}: no stale gate counts`, !/\b(?:20|25|46|52|55|56|58|96|98)\s*(?:gate|个 gate)/i.test(raw));
}

for (const p of passes) console.log(`PASS  ${p}`);
for (const f of failures) console.log(`FAIL  ${f}`);
console.log(`\nrelease graph: ${passes.length} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
