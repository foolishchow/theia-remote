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
    const want = ['version-gate', 'build', 'assemble', 'host', 'publish'];
    const have = jobNames(release);
    check('release: job set is version-gate/build/assemble/host/publish',
        want.every(j => have.includes(j)), `have ${have.join(',')}`);
    check('release: host needs assemble', needsOf(release, 'host').includes('assemble'));
    check('release: publish needs assemble + host',
        ['assemble', 'host'].every(j => needsOf(release, 'publish').includes(j)),
        `needs ${needsOf(release, 'publish').join(',') || '(none)'}`);
    check('release: build needs version-gate', needsOf(release, 'build').includes('version-gate'));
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
    check('release: publish attaches host installers', /host/.test(files), files.slice(0, 120));
    check('release: publish writes a sha256 receipt', /SHA256SUMS/.test(runText(release, 'publish')));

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
    check('release: triggers on tags v*', JSON.stringify(release.on ?? release.true ?? '').includes('v*'));
    check('release: version gate compares tag == root == packages/theia',
        /packages\/theia\/package\.json/.test(runText(release, 'version-gate')));
    check('release: publish prints both version lines (artifact + host)',
        /packages\/electron\/package\.json/.test(runText(release, 'publish')));
}

if (ci) {
    const all = jobNames(ci).map(j => runText(ci, j)).join('\n');
    check('ci: runs the web probe', /make test-web/.test(all));
    check('ci: runs the backend probe', /make test-backend/.test(all));
    check('ci: runs the snapshot check', /make-snapshot\.mjs --check/.test(all));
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
