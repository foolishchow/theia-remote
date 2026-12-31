# AGENTS.md

Working agreement for anyone — human or agent — changing this repository.

The product is **theia-remote**: Theia split into a runtime, a static ui bundle and a
transport protocol that binds them, so any host can carry the pair. The normative document is
[`docs/theia-remote-transport-protocol.md`](docs/theia-remote-transport-protocol.md); if a change
touches a protocol clause, re-examine the consistency probes in the same change.

Read this file before your first commit. It is deliberately short on history and long on rules:
the reasoning behind a rule lives in the commit that introduced it, not here.

## Layout, and why it is this way

```
packages/theia       the builder (Theia scaffolding + bundling + packaging into dist/)
packages/access      the source that ends up inside the artifacts
packages/launcher    the edge: single-file server, TCP + bearer auth, private backend on a UDS
host/electron    the shipped desktop host (installers for macOS/Windows)
examples/            reference hosts + the demo's topology declaration
tests/               three consistency probes (independent, zero imports from the implementation)
patches/             two upstream patches, applied by patch-package at install time
```

Four rules decide where code belongs. When a layout question comes up, these are the tie-breakers.

1. **Rebuild boundary.** Everything that ends up in the identity is `packages/access/src/` plus
   `packages/launcher/src/` (plus the shell's declared contract surface, which `code` hashes; there
   is no shell ↔ artifact key — see protocol §1a).
   Anything else — the builder, the hosts, the examples, the probes — is outside the artifact face,
   and changing it must not move an identity key. Packages are organized by
   *consumer*, not by maintenance convenience: someone writing a host copies `examples/`, and the
   artifact is built in `packages/theia`.
2. **Promise level.** `packages/theia` is build apparatus. `host/electron` is a *shipped
   product*: it goes to end users, so its behavior and its known simplifications are written down.
   `examples/*` are reference implementations with no promise beyond "this is how you can do it",
   each independently copyable and dependent on no package in this repo.
3. **Two tracks.** Examples evolve because a host use case needs them; `packages/theia` evolves with
   the Theia version line. Do not mix the two in one change. The version line carries two patches
   (`patches/@theia/*`); bumping Theia makes patch-package fail loudly on purpose — re-cut the
   patches (or retire them if upstream took the fix).
4. **Workspace membership.** A directory is a workspace member when it needs its own `node_modules`,
   not merely because it has a `package.json`. Current members: `packages/theia`,
   `host/electron`, `packages/launcher`. The test is "does it build after `npm ci`", not "does it
   build on this machine" — a stray local `node_modules` can hide a missing dependency for months.

## The green line

Run what your change can affect; run all of it before pushing anything structural.

```sh
node tests/probe-backend-contract.mjs   #  7 gates: the artifact alone (no host). Artifact-level evidence only.
node tests/probe-web-demo.mjs           # 33 gates: gateway host + real edges. Topology-compliant as-run.
node tests/probe-electron-demo.mjs      # 76 gates: desktop host over CDP. Topology-compliant as-run.
# on a machine somebody is using, add both — windows go to another screen and
# never take the keyboard (THEIA_REMOTE_QUIET=1: showInactive + focusable:false
# + no Dock icon). Same 72 gates: every assertion drives the page over CDP, so
# OS focus is not what they measure.
THEIA_REMOTE_QUIET=1 THEIA_REMOTE_DISPLAY=secondary node tests/probe-electron-demo.mjs
npm --prefix examples/web run build && npm --prefix host/electron run build
# ^ NOT `tsc -p …`. These are the shells' real builds: `make clean` deletes their
#   lib/, and tsc alone does not copy the renderer HTML (host/electron's build is
#   `tsc && node scripts/copy-renderer.mjs`). Run bare tsc after a clean and the
#   probes fail on `MODULE_NOT_FOUND` (web) or a 60s wait for session.html (electron).
#   `make demos` (or `make test-web` / `make test-electron`) does the same thing.
make check-electron-layers              # servers/ and theia/ must not import each other
make check-contract                     # the declared contract surfaces: no bare names outside, none missing inside
node scripts/identity.mjs               # the four identity keys, derived from source (no build needed)
make check-package                      # the host's pre-flight only: manifest, keys, tar sha256
make check-repo                         # public-surface gate: no internal identifiers, release graph intact
make check-install                      # 37 gates: install.sh against a local mirror (needs a built dist)
npm --prefix packages/launcher run typecheck
```

`tsc` is a type-check only. `make clean` deletes `examples/*/lib` and `make build` does not rebuild
the examples: after a clean, run `npm --prefix examples/web run build` and
`npm --prefix host/electron run build` (the latter also copies the renderer HTML), or the probes
fail on the apparatus instead of the product.

## Artifact rebuild discipline

`lib/` and `bin/` are build output, not source. Stale output does not announce itself, so these
rules exist to make it announce itself.

- **Rebuild each of the three pieces separately**: `packages/access/src/` → `make build-frontend`
  and `make build-backend`; `packages/launcher/src/` → `make build-launcher`. All three are inside
  the identity face, so any byte change must move a key — and the keys are derived from *source*, so
  a rebuild that changes bytes without changing source is a red flag, not a new identity.
- **The delivery set is three files per platform, and one tarball.** `manifest.json` +
  `ui.tgz` + `theia-remote-server-<code>-<platform>-<arch>.tar.gz` (the install tarball,
  which also carries the runtime half). There is no second tarball: a "runtime tarball" would be the
  install tarball minus `bin/` and `config/`, so it ships the same bytes twice and has no consumer —
  hosts never run backends (§9). `servers[].tar` / `sha256` fingerprint the install tarball, which
  is the file an operator actually downloads. The packer deletes any stale runtime tarball it finds
  in `dist/`, and `scripts/check-release-graph.mjs` asserts both workflow ends stay on one kind.
- **Pack order is ui → runtime → manifest; `make pack` is the only safe entry.** Packaging the
  runtime half stamps the four keys into the install tarball's `config/server.yaml` (the server's
  brand face). Rebuilding the ui afterwards leaves the tarball's brand describing a set that
  no longer exists — most gates go red, and the mismatch-rejection gate passes for the wrong reason.
  Always finish a half-assembly with `make pack`.
- **Line endings are artifact bytes.** Sourcemaps embed the source text, so a CRLF changes
  `ui.tgz` — and "the same `code` re-shipped gives the same bytes" with it. `.gitattributes` pins the worktree to LF; generated `src-gen/` is
  not in git, so `packages/theia/scripts/normalize-src-gen.mjs` rewrites it before `theia copy`
  (the upstream generator joins its module list with the platform's line separator). Criterion: the
  same `ui.tgz` sha256 on every platform runner.
- **No build-machine paths in the artifacts.** esbuild writes absolute `file://` URLs into source
  maps; `packages/theia/esbuild.mjs` re-roots them into a `webpack://theia-remote/` namespace. The
  plugin must stay *after* `sourceMapPathsPlugin` and *before* `compressAssetsPlugin` (otherwise the
  pre-compressed `.map.gz` carries unnormalized bytes, and `.gz` files are also inside
  `ui.tgz`). Self-check, both must be empty:
  `grep -rl "$(pwd)" packages/theia/lib/frontend packages/launcher/bin` and
  `grep -rl --include='*.js' --include='*.map' "$(pwd)" packages/theia/lib/backend`
  (excluding `lib/backend/native/*`, whose gyp-built binaries are outside the face anyway).
- **Each half cleans what it wrote.** `esbuild.mjs` moves its output dir aside before building,
  records what it wrote (`lib/.browser-outputs.json` / `lib/.node-outputs.json`), and restores the
  files it did NOT write — the scaffolding step owns `lib/frontend/index.html`, the browser half
  owns the other 25. A stale entry left by a deleted upstream source is dropped on the next build
  (`scripts/check-build-clean.mjs`, wired into `make check-repo`).
  **Do NOT `rm -rf packages/theia/lib/frontend`**: that deletes `index.html`, the half does not
  re-emit it, and you get a `ui.tgz` with no entry — with the same `code`.
- **Assert what you want, not what you don't.** Exclusion-style assertions (`everything except
  *.blockmap`) turn every future sidecar into a phantom deliverable. Name the extensions you expect.
- **Refresh the example copies.** `examples/{web,electron}/dist` are gitignored copies of the
  artifacts; run `node examples/<name>/scripts/copy-dist.mjs` after a rebuild or the probes consume
  stale bytes.

Useful signatures when you suspect stale output (each is a *runtime* fact, not a build-time one):

```sh
grep -c backendReady packages/launcher/bin/theia-remote-server.cjs     # 0 => /brand.ready missing
grep -c 'theia-remote-credential' packages/theia/lib/frontend/bundle.js # 0 => no credential layer (expected)
grep -c '__from__' packages/theia/lib/frontend/bundle.js                # 1 => routing signal present (required)
```

The runtime yielding its authorization slot to the server has **no** build-time signature — the
classes involved no longer exist in the bundle, so a grep can only ever return zero. The evidence is
runtime: the backend-contract probe's V1/V2 (empty gate accepts an upgrade).

## Probes: what they prove, and how to run them

Two kinds of evidence, never interchangeable:

- **Topology-compliant** — the gateway and desktop probes drive a real host against real edges, so
  the protocol's §9 constraints hold for their as-run.
- **Artifact-level** — the backend-contract probe talks to a bare runtime, which has no legal
  deployment shape under §9. It measures properties of the artifact itself (webview vhost, REST
  surface, tarball layout). Its headnote says so, and so does its banner.

**The authoritative as-run description and gate list is each probe's headnote.** Do not restate it
here or in the protocol — restating is how two documents start disagreeing.

Environment notes that cost time when forgotten:

- Probes and the demo share ports 3001-3005. Never run both; check with
  `lsof -nP -iTCP:3001-3005` first.
- After a host is killed, wait for its children: `pgrep -af 'bin/theia-remote-serve[r]'` (edges) and
  `pgrep -af 'lib/backend/main[.]js'` (backends). Paths differ per deployment shape (source tree,
  unpacked install, temporary server directories), so keep the patterns path-independent. Killing an
  server does not kill its runtime — it only forwards SIGTERM — so check the second pattern after the
  first is empty.
- Never put `pkill -f <literal>` in the same shell command as the thing you are starting, and never
  pipe `pgrep` into `kill`: both match their own argv.
- Both probes prune their OWN fixtures on exit (`/tmp/ed-*`, `/tmp/gw-edge-*`, matched by pid);
  `THEIA_REMOTE_KEEP_FIXTURES=1` keeps them for a post-mortem. Before that, nothing ever removed them:
  one afternoon of probe iterations left 74 GB behind and filled the disk (measured 2026-12-22).
- Before the desktop probe: the server's `config/` must be written by the server (an empty config
  races the trust prompt and breaks tree rendering — that is an apparatus failure, not a product
  regression), the selective plugin set must be stamped into that server's `server.yaml`, and
  `packages/theia/plugins/` must be complete (`make install`).
- The probes write their own workspace fixtures; the demo's seed lives in
  `examples/backend/workspace-seed/`. The two are deliberately separate.

## Public surface discipline

The public repository is published as a **single-commit snapshot** exported from the tracked tree by
`scripts/make-snapshot.mjs`. That makes four things machine-checked rather than habitual:

1. **No internal identifiers.** A denylist scan runs in the exporter (`make check-repo` locally, the
   `repo-checks` CI job as well) and exits non-zero on a hit.
2. **The documentation is English and cites conclusions, not process.** The same scan applies a
   markdown-only rule set: no CJK characters, no decision ids. A reader who meets a decision id goes
   looking for a file that does not ship; a reader who meets a paragraph of Chinese in an otherwise
   English document stops reading. Both are drift, so neither is left to memory.
3. **Narrative neutralization stays outside the identity face.** Comments inside
   `packages/{access,launcher}/src/` are compiled into the bundle; rewriting them would make the
   public repository build a different artifact — and, because the identity face is derived from
   source text, a different `code` from the same commit. The exporter skips those prefixes and reports how
   many attributions it kept.
   The skipped set is being widened from "the bundled directories" to the **identity face**: the
   inputs of `deps` / `servercore` / `code` (artifact sources, the recipe files, and the shell's declared
   contract surface). Identity is derived from source, so a rewritten source file would give the
   snapshot a different identity than this tree from the same commit. Files added to that set cannot
   be neutralized, so a comment that would have been rewritten has to be written publishable in the
   first place — the exporter reports the count of attributions it kept, and that number is the cost.
   `host/electron/src/{contract,main/theia/capabilities.ts,renderer/theia-preload.js}` and
   `packages/theia/{scripts,*.mjs,product.json,package.json}` are the new members.
4. **The snapshot must build, byte for byte.** A snapshot built in a fresh directory produces the
   same `ui.tgz` sha256 as this tree. If it does not, either the exclusion cut a build
   dependency or the neutralization touched the artifact face. `make check-snapshot-build` is the
   gate: it exports, runs `npm ci` in the snapshot directory (a symlinked `node_modules` is not a
   fresh directory — esbuild resolves realpaths and the map would carry absolute paths of this
   tree), builds the ui there and compares the sha256. Minutes, so it is not in `check-repo`;
   run it before exporting a release.
5. **The exported tree carries the same identity as the source tree.** The snapshot's commit message
   is labelled with this tree's `code`; the exporter recomputes the three keys on the exported tree
   and refuses a drift. Without that check a narrative rewrite touching the identity face would
   publish a tag the snapshot's own tree cannot produce — and it would pass the tag gate, which
   recomputes from the snapshot's tree.

A release is named by its `code`: the tag is `b<generation>-<hash12>`, the asset names carry it, and the
`code-gate` job recomputes it on the runner and refuses a tag that does not match. There is no
release version number — `package.json`'s `version` is a human label that no consumer reads.

Reconciling THIS tree with the public face is `make check-published`: it compares this tree's `code`
with the public `main` snapshot's commit subject, this tree's surface hash with the snapshot's commit
body (`surface <sha256>`), and asks whether the tag exists. The surface hash is the second half: `code`
hashes the identity face only, so a commit touching just root scripts, the Makefile, AGENTS.md or docs
leaves `code` unchanged while the public files change. That is the one question a tag gate cannot
answer, because a stale snapshot can be tagged consistently — the tag and its tree agree with each
other, they just agree with an old tree.

Re-publishing the same `code` (a rebuilt installer, one more asset) is compared against what is
already on the Release by `scripts/compare-delivery.mjs`, in the two tiers the model allows: the
manifest, the ui tar and every pure-JS platform are byte-identical; the macOS and Windows
install tars are identical file by file **outside** `native/`, because gyp does not reproduce those
bytes. Run it locally with `PREV=<dir> NEXT=<dir> make check-reship`.

Release shape — the workflow graph, the single `contents: write` job, the asset list — is asserted
by `scripts/check-release-graph.mjs`. Run a release as a **draft** first
(`workflow_dispatch` with `draft: true`, or set the `RELEASE_DRAFT` repository variable and push a
tag), verify the assets and install one, then publish. Local green does not imply runner green: the
first red on a runner is always cheaper than the first red on a release.

## Network

If your network needs a proxy, export `HTTPS_PROXY` / `HTTP_PROXY`; the plugin downloader honours
them (and falls back to a direct connection when none is reachable). `gh` does not read npm's proxy
configuration, so pass the same variables to it explicitly.
