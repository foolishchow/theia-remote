# theia-remote

**Theia, split into two artifacts that any host can carry.**

[Eclipse Theia](https://theia-ide.io) is a complete IDE: a browser UI plus a runtime that owns
files, terminals, language servers and the workspace. Upstream ships the two halves fused into one
process serving one page. This project separates them along the seam that already exists:

- a **runtime** — a real process on the machine that owns the files;
- a **static ui bundle** — address-agnostic, holding no credentials of its own;
- a **transport protocol** binding the two, so that *any* host that implements it can carry the
  pair: a web gateway, an Electron desktop app, a Rust/GPUI shell, or something you write.

One build produces one **pairing**; the pairing is what you ship, and hosts are consumers of it —
never builders. That is the "polymorphic" in the name.

## Three roles

| Role | What it is | Where |
| --- | --- | --- |
| **Artifact pair** | `manifest.json` (the manifest: the three identity keys, tar hashes, launch argv, required env) + `ui.tgz` + the platform's install tarball. Built once, verifiable, host-independent. | `packages/theia` builds it; `packages/access` is the source that ends up inside it |
| **Server** | One process per machine, owning the runtime: a TCP listener with bearer auth on the outside, a private runtime over an internal unix socket on the inside. | `packages/launcher` |
| **Host** | Anything implementing the protocol's bootstrap (§2) and server-session (§9) contracts. | `host/electron` (shipped to end users), `examples/web`, `examples/gpui-webview` (reference hosts) |

The protocol is normative and self-contained:
[`docs/theia-remote-transport-protocol.md`](docs/theia-remote-transport-protocol.md).
Implementing it is the entire integration surface.

## Try it

Download from [Releases](https://github.com/foolishchow/theia-remote/releases):

| You want | Take |
| --- | --- |
| Desktop app (macOS Apple Silicon / Intel, Windows x64) | `theia-remote-electron-<code>-<os>-<arch>.dmg` / `.exe` |
| A server to run on a machine | `theia-remote-server-<code>-<platform>-<arch>.tar.gz` — unpack and run |
| To build your own host | `manifest.json` + `ui.tgz` — the slim face. A host never runs a runtime |

A desktop host is a **pure consumer**: it starts empty, you enter `host:port` plus a token, and it
connects to a server that someone has already started. It does not spawn processes, does not bundle
Node, and does not know about this repository's demo fleet.

## Run the demo from source

```sh
make install        # npm ci + native ABI check + download the built-in plugins
make build          # artifact pair, edge bundle, install tars
make demos          # compile the two Node reference hosts (web + electron)

node examples/backend/src/host.mjs      # 5 edges, one per machine in examples/backends.json (ports 3001-3005)
node examples/web/lib/host.js 7779      # gateway host -> http://localhost:7779/machine-a/
```

`examples/backends.json` is the demo's single topology declaration: which machines, which
addresses, which tokens, which workspace. Start a server per machine, then point any host at the
same file. See [examples/backend/README.md](examples/backend/README.md) for the server and
[examples/web/README.md](examples/web/README.md) for the gateway.

Desktop host from source (no packaging):

```sh
npm --prefix host/electron run copy-dist && npm --prefix host/electron start
```

## Build your own host

1. Read §1 (artifact pair) and §2 (bootstrap) of the protocol, then §9 (server session contract) —
   §9 is a hard constraint on every host shape, and most mistakes happen by ignoring it.
2. Copy the closest reference instead of importing anything: `examples/web` for a server-side
   gateway, `examples/gpui-webview` for a native desktop shell in Rust, `host/electron` for
   Electron.
3. Verify against the consistency probes rather than against your own eyes — they encode the
   contract.

## Repository layout

```
packages/
  access/      the source that ships inside the artifacts: frontend connection source
               (carries the __from__ routing signal) + backend module (yields the
               authorization slot to the edge) + the host-declared appearance surfaces
  launcher/    the edge: CLI + YAML config -> single-file server (TCP + bearer auth,
               spawns a private backend on an internal unix socket)
  theia/       the builder: Theia scaffolding + bundling + packaging into dist/
host/
  electron/    the shipped desktop host (Windows/macOS installers; pure relay)
examples/
  backends.json  the demo's topology declaration (machines, addresses, tokens, workspaces)
  backend/       authoritative edge launcher for the demo (unpack, spawn, supervise)
  web/           production-shaped reference host: gateway form (prefix affinity, __from__ routing)
  gpui-webview/  desktop reference host: Rust + GPUI + wry, native sidebar
tests/           three consistency probes (independent, no imports from the implementation)
patches/         two upstream patches applied by patch-package at install time
```

## Consistency tests

```sh
node tests/probe-backend-contract.mjs   #  7 gates - the artifact on its own (no host involved)
node tests/probe-web-demo.mjs           # 36 gates - gateway host, real edges
node tests/probe-electron-demo.mjs      # 76 gates - desktop host, driven over CDP
```

119 gates in total. Before running them, stop any demo instance: probes and the demo share ports
3001-3005. After a probe kills a host, wait for its children to exit
(`pgrep -af 'lib/backend/main[.]js'`, `pgrep -af 'bin/theia-remote-serve[r]'`) before starting the
next one — leftover processes make the process-accounting gates lie.

Type-check gates: `npx tsc -p examples/web/tsconfig.json && npx tsc -p host/electron/tsconfig.json`.

## Status

The current release is **`b3-0fb76e1fbf71`** (`v0.0.10`): releases from the source-derived identity
onward are named by their `code`, which is the tag, the asset name and the `/brand` stamp at once —
there is no release version number to compare. The last release of the previous generation is
`b2-ad3f290d122a` (`v0.0.4`); it is still published, and a host built for an older generation will
not pair with a current one. The tree is generation 3 (`b3-`, `ecore` retired — see the protocol §1a).

- **Unsigned.** macOS: right-click the app and choose Open. Windows: SmartScreen, then "More info"
  and "Run anyway". Auto-update needs signing, so there is none yet.
- **An installer bundles one ui, and dials many edges.** The `code` is in the file name
  (a rebuild needs a new release, because the ui inside the app is what changed). What it
  dials is decided at runtime: a server whose `deps` / `servercore` match is pairable, even if it was
  built from different sources, and a ui this host does not ship is fetched on approval.
- **The Windows installer is built and published but has not been launched on Windows** — CI has no
  GUI runner. The Windows *server* tarball does pass a real install smoke test on Windows.
- The protocol's §8 describes a retired authentication design and is explicitly non-normative;
  authorization belongs to the server (§9).
- The demo fleet assumes five machines on `localhost`; a real deployment is one server per machine.

## Requirements

Node.js **>= 22** to run a server and **>= 24** to build the artifacts (the build floor is what the
Theia 1.78 toolchain needs), npm >= 8, plus `make`. Building works on Linux and macOS; Windows is
supported for consuming releases (the Windows leg is built in CI). Probes need Chrome
(`puppeteer-core`, no download).

## License

MIT — see [LICENSE](LICENSE).

Release artifacts (the ui tarball and the install tarball) bundle compiled Eclipse Theia and
its plugins, distributed under their own licenses (EPL-2.0 and others). See
<https://theia-ide.io>.
