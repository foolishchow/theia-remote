// config.mjs — the runtime starter's PATHS + data layout.
//
// This is the single place to look when you want to know WHERE things live.
// WHAT gets started is NOT here any more: the demo's topology is DATA, in
// `examples/backends.json` (the manifest — the one file that explains the
// demo; see its `//` note). The launch ORCHESTRATION is host.mjs; the reusable
// lower-level actions (resolve the delivery set, unpack, read the manifest,
// prepare the persistent home) are in util.mjs.

import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// THE DEMO MANIFEST : one file, read by the operator AND by
// the three shells — the whole point is that a human can open ONE file and see
// how the example plays (which machines exist, on which address, with which
// token, seeded from which workspace). It is hand-edited and committed; it is
// NOT runtime state (nothing writes it back).
//
// Entry = { name, host, port, token, workspace? }(canonical 字段 = `name`;
// `prefix` 是 legacy 别名,读法 = `entry.name ?? entry.prefix`,两者都在且不等
// = 响亮 skip —— 这份文件冻结,所以仓里这份仍保持 `prefix` 写法):
//   name      machine label = the shell's route key / menu label (§9 裁定 2:
//             one machine = one server = one session = one token)
//   host/port where that server listens. `host` is LOAD-BEARING: a target is a
//             REMOTE address — a desktop shell exists to drive a remote
//             runtime, not a co-located one.
//   token     that server's Bearer secret, written into its config/server.yaml
//             by the operator and injected by the shells (§9 token plane).
//             A demo value on purpose: seeing it is the point.
//   workspace seed for <dataRoot>/<prefix>/workspace (only on first run).
function manifestFile() {
    return process.env.THEIA_REMOTE_BACKENDS_FILE ?? resolve(__dirname, '..', '..', 'backends.json');
}

// Used when a manifest entry omits `workspace` — which is now the demo's
// DEFAULT form (all five machines used to repeat the same absolute path, which
// made the field pure noise and pinned the demo to a directory outside the
// repo). The seed lives IN the repo: examples/backend/workspace-seed/ (README.md
// + src/hello.ts, needle included). Ownership rule: the operator copies it ONCE
// into <dataRoot>/<id>/workspace while that directory is empty — the seed is
// demo CONTENT, never product material.
const FALLBACK_WORKSPACE = resolve(__dirname, '../workspace-seed');

// The demo's FULL runtime footprint — one VISIBLE directory per machine under
// examples/backend/.unpacked/ (repo-local: users can see and inspect what
// actually runs; rm -rf .unpacked = full demo reset). The key = the machine's
// id (address-derived: idOf(m) = slug(host)-port[-slug(pathname)] — renaming a
// machine in the manifest keeps its home, changing its address moves it):
//   .unpacked/<id>/install/    ← unpacked install archive (server + runtime)
//   .unpacked/<id>/config/     ← THEIA_CONFIG_DIR (data — dataRoot side)
//   .unpacked/<id>/workspace/  ← seeded launch workspace (data)
// Each machine is self-contained — cp -r one <id>/ dir elsewhere and it
// IS "a machine" (the P-013 self-containment claim, made walkable).
// `THEIA_REMOTE_UNPACKED_ROOT` parks the whole footprint elsewhere (the probes
// use it for a throwaway run that never touches the developer's demo state).
function unpackedRoot() {
    if (process.env.THEIA_REMOTE_UNPACKED_ROOT) return process.env.THEIA_REMOTE_UNPACKED_ROOT;
    return resolve(__dirname, '..', '.unpacked');
}

// The DELIVERY SET this starter deploys (manifest.json + the install archive).
// Default = this checkout's packages/theia/dist. `THEIA_REMOTE_DIST` points the
// operator at a DIFFERENT dist — a merged release, a staging copy, or (in the
// probes) a deliberately tampered archive, which is how §1a's spawn-side
// integrity check is exercised without touching the real artifact.
function distRoot() {
    if (process.env.THEIA_REMOTE_DIST) return process.env.THEIA_REMOTE_DIST;
    return resolve(__dirname, '..', '..', '..', 'packages', 'theia', 'dist');
}

// Persistent per-machine DATA root (config/ + workspace/ halves only — the
// install/ half is always example-local, it is not "data"). Default = the
// .unpacked/ footprint above, so code and state sit side by side. Persistence
// semantics: state survives RESTARTS but is disposable with the checkout
// (gitignored; fresh clone = fresh demo) — a demo trade: visible/touchable
// over "outside the repo". Override with THEIA_REMOTE_DATA_DIR to park user
// data somewhere sturdier.
function dataRoot() {
    if (process.env.THEIA_REMOTE_DATA_DIR) return process.env.THEIA_REMOTE_DATA_DIR;
    return unpackedRoot();
}

export { manifestFile, FALLBACK_WORKSPACE, unpackedRoot, dataRoot, distRoot };
