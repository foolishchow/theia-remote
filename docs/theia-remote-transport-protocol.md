# theia-remote transport protocol

**Status: normative, version 0.1.** This document defines the contract between a Theia *manifest*, the *server* that runs its runtime, and any *host* that carries its ui. Everything here
is enforced by the consistency probes in [`tests/`](../tests/); where a clause is deliberately not a
promise, the section says so.

**How to read it.** If you are writing a host, read §1 (what a manifest is), §2 (how a host
bootstraps a client) and §9 (the server session contract) first — §9 is a hard constraint on every
host shape, and it is the section most often ignored. If you are deploying, read §1a (the manifest)
and §9. §8 and §10 are explicitly outside the normative surface.

**Terminology.** Two states are distinguished throughout:

- **delivery state** — the things the protocol governs: the ui bundle, the runtime artifact,
  the manifest, the tarballs. Static, addressable, verifiable.
- **running state** — processes: a ui server, a runtime service, a server. The protocol does
  not prescribe their shape, only that the contract surface stays the same.

**Manifest** = the description of the delivery (ui + the install tarball). **Server** = the
process that owns the runtime for one session (§9). **Host** = anything that implements §2.

## 0. Model

- **runtime = the runtime role.** An IDE runtime on the machine that owns files: fs, PTY,
  language servers, workspace authority, and the origin of the version pairing. It has **zero
  prior knowledge of who the client is** — not as a limitation but as a structural fact: it binds
  no TCP port (§9), so every request reaching it has already passed the server. Identity checks are
  the server's business, never the artifact's.
- **ui client = three layers.** The *artifact* (a bundle, address-agnostic) → the *runtime*
  (a browser or Electron renderer, which dials the WebSocket itself) → the *host* (anything
  implementing §2).
- **Fan-out, not a chain.** A client holds two independent connections: asset HTTP (from any static
  channel) and a single RPC WebSocket. There is no server-to-server RPC hop; when a host relays
  bytes it is a transport, not an RPC peer (§2-B4, §2a).
- **Out of scope.** TLS and certificate management (deployment layer; the one scheme fact that is in
  scope: an `https` page requires a `wss` WebSocket, or the browser's mixed-content policy kills the
  connection). Multi-tenant routing, session and runtime pooling (host business, §2a). Static
  channel distribution strategy (CDN, caching). Plugin marketplaces (§5).

## 1. Manifest contract

| Artifact | Content | Contract |
| --- | --- | --- |
| ui bundle | `lib/frontend/`, a static directory | **Purely static**: relative references between files, **zero embedded** runtime addresses or credentials. Distributable from any static channel — `loadFile` with no server, `express.static`, a CDN. |
| runtime payload | `lib/backend/`, a standalone process | **Listens only on the internal socket** (`--socket-path`; its only consumer is the server) — it binds no TCP port, and a bare TCP runtime is not a legal shape (§9). The full CLI remains as the server's internal surface (`<workspace>` positional plus `--port`/`--hostname`; the host never sees it). **No auth environment** — credentials are never artifact content. |

**The manifest is host-independent.** One manifest is consumed by every host shape — a system-node web
host, Electron, a Tauri/Wails-style native shell. Host differences (renderer source, runtime
supply, distribution unit) never feed back into the artifact. The runtime is always Node; how the
host supplies that runtime is a host decision: a web host spawns system node, Electron sets
`ELECTRON_RUN_AS_NODE=1` (whose embedded node major must match `runtime.node`, checked at assembly
time), and a shell without a node runtime needs a sidecar binary. Single-executable packing
(`bun compile` and friends) is outside the definition — the output is not a node runtime and
contradicts the `runtime.node` check in §1a.

**Runtime dependencies of the manifest.** Integrity covers the two halves of `lib/`; two runtime
dependencies are outside it and are supplied by the deployment instead: the builtin **plugin
directory** (the host or server must point Theia at it, or the builtin plugins are simply not
deployed — the first functional face to break is webview), and the **`product.json`** at the
artifact root (a builtin module reads it synchronously at import time). The install tarball closes
both gaps by carrying `plugins/` and `product.json` plus an `env:` block in `config/server.yaml`.
Whether the manifest's integrity should cover them is not decided; today it covers `lib/`.

Note: deploying the full set of builtin plugins and then reloading the page can hang the ui on
Theia's side. The demo hosts deploy a selection for that reason.

**Version pairing is a hard constraint.** Ui and runtime artifacts are produced by the same
build; Theia's internal RPC has no cross-version contract. A distribution unit is the delivery as a
whole — never mix versions. Compatibility under future evolution is handled by rebuilding the whole
delivery under a new `code` (§1a).

### 1a. The manifest (`manifest.json`, schemaVersion 7)

**Format is the interface; packaging is an implementation.** The schema below is normative. The
generator (`packages/theia/scripts/pack-dist.mjs`) and the assembly checkers inside each host are
reference implementations.

**Delivery unit.** `manifest.json + ui.tgz + theia-remote-server-<code>-<platform>-<arch>.tar.gz`
(the `<code>` is the identity code and the tag — there is no version number in an asset name)
(the install tarball: runtime half + `lib/webview` + `bin/` server + `config/server.yaml` +
`plugins/`) — the install tarball is both the deployable form under §9 and the platform's artifact,
so a release carries exactly one tarball per platform, not two.

Two consumer faces, and they must not be confused:

- a **host** consumes the *slim face*: `manifest.json + ui.tgz`. A host never runs a runtime, so
  it never consumes the runtime half.
- a **operator** consumes the *install tarball*: unpack and run. It never enters a host's
  distribution.

**Integrity is the sha256 of each delivery tarball** — a byte-level fingerprint, and it is taken of
**the file the operator actually downloads**, not of an intermediate. (Directory-level aggregation
was retired: it means nothing once the delivery is a tarball. A second "runtime tarball" was retired
too: it was the install tarball minus `bin/` and `config/`, so shipping both shipped the same bytes
twice, and nothing consumed it once hosts stopped unpacking backends.) `servers[]` carries one
entry per platform; a single-platform dist has one, a merged release has several, and a host picks
the entry matching its own os/arch.

**Assembly checks happen at assembly time**, in the host, before it listens, and there are two
questions with two answers — never one answer standing in for the other:

- **Can I parse this?** `schemaVersion` must be in the set of schemas this host knows. The set is a
  closed list and the answer is fail-closed: an unknown number is a `manifest` error, and a host
  that guesses is a host that runs a shape it does not understand.
- **Can I pair with this?** All three identity keys must be **present**. Presence is the criterion,
  not equality with a schema number — a manifest that gains a field must not invalidate every
  deployment. A missing key makes the pairing unjudgeable, and unjudgeable is a refusal (`pairing`
  error), never a default pass. A v3 install tar (no keys at all) therefore fails here, loudly.

Then the ui tarball's sha256 is checked against `ui.sha256`. Every one of these
refusals exits non-zero before the host listens, and the failure is reported by family, so
"the manifest is a shape I do not know" and "the identity is not the one I hold" are distinguishable.

The **platform entry is read softly** — it is a brand reference only: no matching entry means brand
reconciliation is impossible (warn and continue), not a refusal. The ui half a host serves
does not depend on it; identity lives at the server.

`server.sha256` is **not** checked by the host. Its checker is whoever spawns the server — the
operator (a reference implementation is `examples/backend/src/host.mjs`; production is systemd,
launchd, an orchestrator). The check therefore happens **after unpacking and before spawning**; a
mismatch means refuse to spawn: zero processes, non-zero exit. The host's obligation toward the
`server` block is to *consume the declaration*: read `entry` / `launch` / `envRequired` to decide
its upstream, and reconcile brands via the three identity keys (§1a).

**The manifest travels with the delivery.** Two deliveries each carry one, and a consumer reads the
one it actually received:

- `dist/manifest.json` (with the v3 delivery set) describes the manifest itself: `identity` + `ui` +
  `servers[]`;
- the copy inside the install tarball (`<installRoot>/manifest.json`) is `identity` + **`server`** — it
  declares only what that package carries. Ui assets are not in it (the install shape ships
  the runtime half only), so there is no `ui` triple; the runtime half is already unpacked
  inside the package, so it does not appear in `servers[]` either (there is no tarball to hash).

The install copy's `identity` block is **the brand stamp for that platform** (the same values as the
`config/server.yaml` inside the package). Identity is derived from source, not from built bytes, so
every platform of one release carries the *same* four values: there is no cross-platform aggregate
to disagree with a per-platform stamp, and nothing to compare between them. A merged `dist/manifest.json`
holds the union of its inputs only in `servers[]`.

**The `server` block is optional, and present means semantic**: present = this delivery can be
assembled in the server shape; absent = this delivery describes the manifest only and has no assemblable
server face.

**Never fork the manifest by hand.** `manifest.json` is not editable configuration; `config/server.yaml`
is (the server's `--config` surface). They share a derivation source, not a file, and do not
validate each other.

**schemaVersion 3** differs from 2 in two ways: it adds the optional top-level `server` block, and
`servers[].launch` is retired — the runtime's argv is now the server's internal surface. The two
runtime environment variables the manifest used to declare (`THEIA_APP_PROJECT_PATH`,
`THEIA_DEFAULT_PLUGINS`) leave the manifest with it; the install shape supplies them from
`config/server.yaml`.

**schemaVersion 4** replaces the byte-derived `identity.buildId` and the release version number with a
source-derived identity, and drops `servers[].buildId` — with a source-derived identity there is one
stamp for every platform, so a per-platform copy has nothing to say. v3 is **not** accepted: a host
refuses it by the `pairing` criterion (the keys are absent), not by a version comparison. The upgrade
is therefore a hard break, and the deployment notes say so before anyone meets the refusal (§10).

**schemaVersion 5** drops `identity.ecore`. There is no shell ↔ artifact key, and the reason is the same
one that makes wide pairing possible: **one host must serve every artifact version it can load**, so
a key that answers "does this shell speak this artifact's contract" would encode a refusal the product
does not have. What remains is two compared keys (`deps`, `servercore`) plus the deployment identity
(`code`) — see the table below. v4 is refused like v3 (absent keys, `pairing` criterion).

**schemaVersion 6** renames the manifest blocks (`pair` → `identity`, `launcher` → `server`,
`backends[]` → `servers[]`) and the wire key `edgecore` → `servercore`; **schemaVersion 7** renames
the ui block `frontend` → `ui` (and the delivery tarball `frontend.tgz` → `ui.tgz`, its root
`frontend/` → `ui/`). Both are breaks: an older host refuses the schema number, never guesses a key.

**The delivery is locked, and the identity says what it was made from.** Any evolution of either half
means rebuilding the delivery and re-shipping both halves together; Theia's internal RPC has no
cross-version contract, and a mixed delivery fails in ways no checker can attribute.

The identity is **three keys**, all written `b<generation>-<hash12>`:

| Key | Answers | Derived from |
| --- | --- | --- |
| `deps` | which declared dependencies | the Theia version line, the declared builtin plugin set, the node floor |
| `servercore` | which wire surface a server offers a ui | the server's declared wire surface (`/brand` shape, auth rewrite, REST/WS paths) |
| `code` | which implementation | the artifact source subtrees plus the host contract surface plus the recipe |

**There is no shell ↔ artifact key.** A host declares what it has and the artifact reads the
declaration **by presence** (§10); a face the host does not declare is the artifact's stock
behaviour. That is the whole reason no version axis exists on that server: the host is the fixed side
and the artifact is the moving side, and a host that could only load one artifact version would have
to refuse the others. `host/electron/src/contract/` is still part of `code`'s input set — a change
to the declared surface must move the build identity even though it moves no compared key.

Two properties follow, and they are why the keys are derived from source rather than from built
bytes:

- **Idempotence is meaningful.** The same source yields the same `code` on any machine, before and
  after a build. A fingerprint over built bytes cannot promise that: two platforms produce different
  bytes for the same implementation (§7), and the same bytes can come out of a different
  implementation once a step is non-deterministic.
- **A change of declaration is a change of identity.** Editing the host contract surface moves
  `code`; editing the wire surface moves `servercore` (and `code`, whose input set contains it);
  editing the Theia line or the plugin list moves `deps`.
  None of those moves require a rebuild to be visible, and none of them can be forgotten because a
  file was not on a list: the lists *are* the surfaces, and a gate checks both directions (no bare
  contract literal outside the surface; every name the artifact reads must have a home in it).

**Pairing compares two keys, not three.** `deps` and `servercore` must be equal — a different
dependency set or a different wire surface is a hard refusal. `code` is deliberately **not**
compared: a host may pair with a server built from different artifact sources as long as the two keys
match, which is what makes a multi-version fleet possible. A consumer that compared `code` too would
refuse every pairing it did not build itself; a consumer that compared nothing but `code` would reject
compatible pairings and accept nothing else.

Two keys are enough because the third thing that used to be compared — the shell's own contract —
is **not a refusal**. A key disagreement here means "this host does not hold the ui that fits
this server", which is a fetch, not an incompatibility; an unjudgeable brand (a key absent) is the only
refusal left besides an unreachable server.

The **generation** prefix exists so a change of rules is not silent: changing the normalisation, the
input set or the hash algorithm increments it, and an old prefix is neither recomputed nor reused.
`identity.identityVersion` and the prefix on every value come from one constant, so they cannot disagree.

**Runtime enforcement: `GET /brand`.** Before any session is wired, a consumer host reconciles the
server's pre-auth `/brand` answer against its own identity. The answer carries the three keys stamped
into `config/server.yaml` at pack time, so a wrong machine, a mixed fleet and a stale assembly become
explicit refusals instead of silent RPC misbehavior. The host compares `deps` / `servercore`
and ignores `code`; a key that is absent makes the answer unjudgeable, which is a refusal. Brand is a
pairing signal, **not authentication** — a hostile server can claim any brand, and the manifest that
carries the expected values is unsigned (§7.1).

**argv contract.** The *installer*'s assembly input is the `server` block (`entry` / `sha256` /
`runtime` / `launch` / `envRequired`). The semantic parameter names are `workspace`, `host`, `port`,
`dataDir` (`dataDir` exists because one machine can run several servers; see "many users = many
servers" in §9). Whoever assembles a server substitutes values into the template — **no component
hardcodes flag names and no argument structure**; the only source of assembly knowledge is
`server.launch`. The server's own parameters (`--workspace <dir>`, `--port`, `--hostname`,
`--data-dir`, `--config`) are options, not positional arguments. **A host is not an assembler**
(§9): it never spawns a server, and no part of this block is its input.

The runtime's argv (`<workspace>` positional plus `--port`/`--hostname`, and the optional
`--socket-path`) is a **server-internal** surface: hosts do not spawn backends, do not use it, and
do not know it. `--socket-path` (a unix domain socket, or a Windows named pipe) is the only listen
shape in this topology; `--port`/`--hostname` remain as the artifact's bare-listen surface, which
has no legal deployment shape.

```json
{
  "schemaVersion": 7,
  "identity": {
    "identityVersion": 3,
    "deps": "b3-7511d57331f7",
    "servercore": "b3-f24ef32a12fa",
    "code": "b3-be69b2992113"
  },
  "ui": {
    "tar": "ui.tgz",
    "sha256": "sha256:…",
    "entry": "ui/index.html"
  },
  "server": {
    "entry": "bin/theia-remote-server",
    "sha256": "sha256:…",
    "runtime": { "node": 24 },
    "launch": {
      "argv": [],
      "flags": {
        "--workspace": "<workspace>",
        "--port": "<port>",
        "--hostname": "<host>",
        "--data-dir": "<dataDir>"
      },
      "defaults": { "--port": 3000, "--hostname": "127.0.0.1" }
    },
    "envRequired": []
  },
  "servers": [
    {
      "platform": "linux",
      "arch": "x64",
      "tar": "theia-remote-server-b3-be69b2992113-linux-x64.tar.gz",
      "sha256": "sha256:…",
      "entry": "lib/backend/main.js",
      "runtime": { "node": 24 },
      "envRequired": []
    }
  ]
}
```

Field semantics:

- `identity` — the three identity keys (§1a) plus `identityVersion`, the generation that produced them.
  This block is the whole pairing contract: the same four values appear in `config/server.yaml`, in
  the `/brand` answer, and in the release tag and asset names. There is **no release version
  number**: `code` names the release, and a `package.json` `version` field, where it exists, is a
  human label that no consumer reads.
- `ui.tar` / `sha256` / `entry` — the ui delivery tarball, its byte fingerprint, and its
  entry page. The entry path is relative to the tarball root; a host does not derive it.
- `server.entry` — the spawner's entry point. Inside an install tarball it is always
  `bin/theia-remote-server`, but the path is still declared: consumers do not hardcode layouts.
- `server.sha256` — the byte fingerprint of the single-file server bundle, checked by the
  spawner after unpacking and before spawning. Without it, `bin/` can be replaced undetected.
- `server.runtime.node` — **always equal** to `servers[].runtime.node`: the server does not
  bundle Node (§1), so the child process uses the same one. Both blocks carry it because an operator
  may assemble a server without caring about the ui half, and the node check happens once.
- `server.launch` — the argv template, optional flag declarations, and defaults. Semantic names
  `workspace` / `host` / `port` / `dataDir` are an operator's only assembly input.
- `server.envRequired` — keys whose values are instance parameters, supplied by the host.
- `servers[].platform` + `arch` — matched exactly, one entry per platform.
- `servers[].tar` / `sha256` — the platform's **delivery tarball** (the install tarball) and its
  fingerprint. It is the file an operator downloads and unpacks; the fingerprint therefore covers the
  exact bytes that will run. No host reads it: a host consumes the ui half only, and the
  check lives in the build chain and the artifact-level probe. The tarball also contains the runtime
  half at the same relative entry (`lib/backend/main.js`), so one artifact serves both the operator
  and the probe.
- `servers[].entry` — the spawn entry, relative to the tarball root; consumed by the server.
- `servers[].runtime.node` / `servers[].envRequired` — as above.

### 1b. Upgrading a deployment across a generation

The identity generation is a break, not a deprecation: a host built for generation *n* refuses an
server whose keys it cannot judge, and it does so before it listens. That refusal is the correct
outcome, but it arrives as a dead end unless the operator was told first — so the steps are part of
the contract, not of the release notes.

1. **Read this section before replacing anything.** A v3 server carries no keys, so the pairing
   criterion refuses it. There is no compatibility mode and no automatic migration.
2. **Replace the delivery together.** One host and the server it dials must come from the same generation.
   The ui is what the host serves; the server is what it dials; both halves come from the release
   whose `code` is its tag.
3. **A release is named by `code`.** Tags and asset names carry `b<generation>-<hash12>`; there is no
   version number to compare, so "which release" is answered by the key itself.
4. **Reconcile on two keys, not on bytes.** If a fleet mixes builds, `deps` / `servercore` say whether
   a given host may dial a given server; `code` says only which build it is, and differing `code`
   values are not by themselves a mismatch.

The hash algorithm is fixed to SHA-256 over the delivery tarball, written `sha256:<hex>`. Any other
aggregation or ordering is implementation freedom; the schema pins only "one delivery, one
fingerprint, reproducible".

## 2. Bootstrap contract

Under §9, a host's upstream is **always a server** — no host dials a bare TCP runtime. The
relay/gateway distinction describes how a host serves the *ui* (a single WebSocket vs all
traffic plus asset proxying), not the upstream shape.

Two host shapes are legal. The artifact and the client bundle are identical across them.

- **Relay.** The host sits on the same origin and accepts arrivals (a built-in static channel counts
  as the host itself); the data plane is relayed byte-for-byte to the runtime (§2a seam). No address
  injection happens: the client's stock same-origin derivation already points at the host. The
  routing signal is carried on every WebSocket (§2-B-2).
- **Gateway.** The host is the single same-origin entry for *all* of the ui's outbound
  traffic: static channel + RPC data plane relayed byte-for-byte + HTTP reverse proxy for the asset
  surface (REST and webview endpoints, routed by path prefix, §2-B-5). **The path prefix is the
  session affinity key** (same prefix → same runtime; affinity and reclamation are host business).
  Page query parameters (such as a workspace) are session parameters the host captures at load time.
  Again, no address injection.

**The routing signal is `__from__`.** In the gateway shape, WebSocket sessions are routed by the
`__from__` signal on the upgrade; HTTP asset requests are routed by their path prefix (which page
derivation carries naturally).

| ID | Contract | Notes |
| --- | --- | --- |
| B-1 | Artifact distribution over any static channel | A channel distributes bytes and then steps aside; it needs no proxying or routing ability. In relay/gateway shapes the host *is* the static channel, and file hits are answered directly without touching the seam. |
| B-2 | **`__from__` on every WebSocket upgrade** — the upgrade query carries `__from__=<the page's full URL>`, injected by the artifact's connection source in both the main and secondary bundle entries. Encoding is the platform's URL encoding; a host decodes it and compares it to the page URL **verbatim**. | Three limits on its meaning: ① it is a **routing signal, not a credential** (it can be self-reported and is therefore forgeable input; security boundaries belong to the server, §9); ② it does **not** change the WebSocket target (stock same-origin derivation stands); ③ a WebSocket **without** `__from__` is an artifact violation — the mechanism obligation was not met, and handling is host business (reject, fall back, log). Consuming it is host business: gateway routing is the first consumer; a relay that ignores it is equally legal. |
| B-3 | Credential injection and carriage — **retired, see §8** | The artifact ui never holds a credential; the server holds the single one (§9). This row is kept only as a pointer so that the retired interface names are not reintroduced. |
| B-4 | Host boundary: **zero-interpretation data plane** | A relay host may appear on the RPC path, but must satisfy §2a: byte-for-byte, headers as-is, and pass/terminate decisions belong to the runtime and the client. A host that reframes, rewrites, terminates sessions by its own policy, or becomes an RPC peer violates this protocol. HTTP reverse proxying is legal **only** on the asset surface (REST, webview, static); the RPC data plane is always zero-interpretation. Path stripping and forwarding are routing implementation; auth-relevant headers (`Origin`, `Cookie`, `Sec-WebSocket-*`) keep their exact meaning. |
| B-5 | Same-origin gateway contract | The host serves every outbound request of the ui on one origin. **Prefix inheritance is the precondition for zero artifact changes**: relative HTML references, relative worker construction, no hardcoded absolute paths in the bundle, and REST/WebSocket endpoint derivation all inherit the page's pathname (including the engine path — `createSocketIoPath` = page pathname + `socket.io`, appending its own trailing slash). **Webview is the exception** (a vhost subdomain, not same-origin derivation): the iframe address is `{{uuid}}.webview.{{page host:port}}` + the page's pathname prefix, overridable by `THEIA_WEBVIEW_EXTERNAL_ENDPOINT`. This holds **only when the page is reached by the `localhost` name** — Chromium and Firefox resolve `*.localhost` to loopback; under any IP literal (`127.0.0.1`, a LAN address) the vhost name does not resolve and the webview channel is structurally broken. WebKit-based renderers (Safari, WKWebView, WebKitGTK) do not fully support `*.localhost` wildcards. **Trailing-slash normalization is mandatory**: without it the browser resolves relative URLs against the root and static assets bypass the prefix, so a host must 301 `/machine-a` → `/machine-a/`, **preserving the query** (session parameters such as the workspace live there; dropping them loses the session). WebSocket engine paths are unaffected (they self-append the slash). **WebSocket prefix stripping is authoritative from the signal**: the prefix to strip comes from the page pathname parsed out of `__from__` (B-2); the arriving engine path is not consulted. **The `Host` header keeps its arriving value** — a host must not rewrite it. **Local storage safety** (many prefixes on one origin): the artifact stores only UI preferences (locale, theme) in `localStorage`, no session data, and the webview resource cache is keyed by full URL, so prefixes are naturally isolated (the Cache API needs a secure context: `localhost` qualifies, plain HTTP on a LAN does not). **Host origin selection**: the correct shape is a host-owned loopback HTTP origin on a random port — zero exposure for a single-user desktop. Host technology is orthogonal to the protocol; it decides only the renderer and the IPC delivery channel. Host-native "virtual origin" families (Electron's `app://`/`file://`, Tauri/Wails virtual host mappings, wry custom schemes) all conflict: the same-origin derivation target does not physically exist (a virtual origin has no TCP port, and WebSocket upgrades do not pass through a scheme handler), and REST/webview derivations land on static mappings and 404. There is no protocol exception for them, and they are not recommended. |

### 2a. Coordinator seam (the relay implementation protocol)

A relay host assembles itself around this seam (reference implementations: the WebSocket face of
`examples/web`; `host/electron`'s IPC transport inherits the three clauses verbatim):

```ts
interface Coordinator<Ingress> {
    coordinate(ingress: Ingress): void | Promise<void>;
}
```

- **Ingress is the arrival shape, defined by the business** (reference: an `HttpIngress` union of
  HTTP request and WebSocket upgrade). How an arrival is parsed and how a runtime is obtained
  (lookup, spawn, dial) are business choices; the seam does not know them.
- **Three behavioral clauses** — the entire contract, each observable:
  1. **Connect obligation.** When `coordinate()` returns without refusing, the data path already
     exists. (A WebSocket upgrade means the request bytes are already on their way to the runtime;
     the runtime's 101 or 400 is the runtime's answer, continuing on the same path, and is not a
     condition of connection.)
  2. **Passthrough obligation.** Frames after the connection are forwarded byte-for-byte in both
     directions, headers as-is (`Origin`, `Cookie`, `Sec-WebSocket-*`, and `Host` keeps its arriving
     value) — so the runtime's own checks keep operating unchanged.
  3. **Session ownership.** Refusing means the coordinator terminates the arrival itself (destroys
     the socket) and does not consult the caller.
- **Not part of the seam** (host glue): the static channel (B-1), ingress construction, process
  lifecycle. The client bundle has zero awareness of the seam — in the relay shape the carriage
  mechanism is dormant, which proves it.

## 3. Connection contract (client ↔ runtime)

**C-1 transport.** One WebSocket; socket.io v4 (EIO=4); namespace `/services`; **websocket-only** —
either the client's default transports are rewritten to `["websocket"]` after the build (zero runtime
configuration) or the runtime's socket.io server is configured with CORS. Do neither and the first
cross-origin connect stalls in polling and is refused by CORS. The engine path derives from the page
pathname: `/socket.io` at the root, and page pathname + `/socket.io` under a prefix (the gateway
strips the prefix before forwarding, so the runtime still serves a root deployment). The leg from the
page to the entry point may be replaced by a host byte pipe (§10 IPC transport declaration): the
pipe is transparent to bytes — the handshake URL (EIO parameters, `__from__`) passes through
verbatim and the host injects only the credential header, so runtime and server see a connection
identical to the TCP shape.

**C-2 handshake admission — the slot is always empty, and empty is the contract.** The artifact once
carried two families of checks here (an origin allowlist, then a static token validator). Both are
retired, for a structural reason: the runtime binds no port and is reachable only through the server,
which has already authenticated the session. A second line of defense needs a second path; there is
none, so any check in the artifact is pure duplication — and maintenance debt that follows every
rebuild. The artifact therefore `unbind`s the three stock `WsRequestValidatorContribution`s
(`WsOriginValidator`, `BrowserConnectionTokenBackendContribution`, `PluginApiContribution`) and
binds none. `unbind` is not authentication; it is **topology enablement** — under the separated
ui shape the first two would misfire.

A refused WebSocket upgrade is a **400** (engine.io's fixed `abortUpgrade` form). Today that only
happens at the server, whose bearer check covers WebSocket upgrades too.

**Observable:** the backend-contract probe's V1 (cross-origin `Origin`) and V2 (no `Origin`) witness
the empty slot. Any validator regressing — load-order shift, an accidental rebind, an upstream bump
rebinding after us — produces a 400 and fails the probe. These two gates are therefore not tests of
a check but **regression alarms for the empty slot**.

**C-3 lifecycle.** The `frontendId` is minted **once per page** (reused for the page's lifetime, not
per connection). A disconnect drops the page into offline state; after a runtime restart the
reconnect sequence is `RECONNECT` (refused, which clears the context because the connection timeout
is zero) → a fresh `INITIAL_CONNECT` under the same id → offline clears and the new connection
works normally. "New connection" is therefore recognized by *refused + second connect with the same
id*, not by a different id.

**C-4 multiplexing.** All RPC multiplexes over that one WebSocket (each connection gets its own child
container; workspace and fs backends are shared singletons). Several ui instances dial their own
sockets; this is natively supported.

## 4. Functional surface

The v0 green line is six faces: boot (static asset source + cross-origin WebSocket handshake), open
folder, file tree, edit and save (write then read back), terminal (echo), and full-workspace search,
plus the webview face.

**Consistency testing (100 gates) is [`tests/`](../tests/)**: the backend contract probe (7 gates:
the artifact alone, including the webview vhost, the REST surface and the delivery tarball layout;
its as-run is a bare runtime, which is not a legal shape, so it is artifact-level evidence), the
gateway demo (33) and the Electron host (60). The relay shape's signature is a single same-origin
WebSocket carrying `__from__`.

## 5. Outside the contract

The following surfaces break across origins. The repair path is **host shape** (relay or gateway),
not artifact changes, and each is filed with file:line as it is fixed; once fixed it enters the
contract through the backend-contract probe.

- **REST family**: `/files` download, `/file-upload`, plugin icons, the vsx registry — same-origin
  derivation plus CORS plus REST tokens. With a host shape the cross-origin premise disappears: the
  same-origin derivation points at the host and the host reverse-proxies the asset surface. What
  remains after that is the runtime's own CORS policy (a `403` is the runtime answering without an
  ACAO header, which is different from a static source that never reached it at all).
- **Webview**: the vhost strips the port while `Endpoint` does not add it, so no single environment
  value can fix it structurally — the repair is the `THEIA_WEBVIEW_EXTERNAL_ENDPOINT` override plus
  a gateway reverse proxy (demonstrated: markdown preview works end-to-end under the vhost plus asset
  proxying). Under the **relay** shape it is structurally dead: vhost requests reach the host
  carrying no routable session identifier (a per-session face has only the WebSocket itself), so the
  host answers 404 and the iframe renders the 404 body.
- **Authentication**: the artifact has no credential face at all (§8, §9). The criterion family
  (JWKS, introspection, host binding) belongs to the server, alongside its single
  `auth.token`. Multi-machine token minting and rotation is a deployment decision.

## 6. Secondary window

The stock secondary window is a **script-less DOM host** (`secondary-window.html` loads no
`<script>`): zero JS requests, zero WebSocket of its own, widget DOM owned by the main ui and
traffic over the main window's connection. Defensively, if a downstream consumer loads the secondary
bundle as an independent ui, both entry points already inject `__from__` (B-2 applies to it
exactly as to the main window); in that case the secondary window is an ordinary client and this
protocol applies in full.

### 6a. Ownership of new windows and external links (normative)

The artifact has exactly four `window.open` call sites (external link, blank window, secondary
window), and a host hook sees **only a URL** — `{ external: true }` is an artifact-internal flag that
never crosses the wire. This clause is therefore worded in terms of URLs.

**Ownership.** A page-initiated `{ external: true }` and **any** `window.open` are the **host's
jurisdiction**: the host must decide (hand to the OS browser, refuse, or handle in place) and must
not fall through to the renderer's default. The artifact does not promise to intercept and should
not: handing external links to the host is the only channel.

Three minimum requirements:

1. **No same-origin new window (one machine, one window).** A host must not let a page-initiated
   open produce a same-origin workbench window, including when `{ external: true }` points at a
   same-origin URL: two same-origin documents share `localStorage`, and workbench layout is
   last-write-wins. The artifact's `windows: 'single'` declaration only covers degradation of
   *non-external* requests (in-place reload or workspace switch); it is not a host exemption.
2. **The §6 secondary window must be allowed.** `secondary-window.html` is a same-origin
   `window.open` and the only legal same-origin new window in the design. A host that installs an
   open-decision hook and does not allow it by pathname kills §6 outright.
3. **Blank-window opens (two hops).** `window.open()` with no arguments, followed by the page
   navigating the child (terminal links work this way), presents `about:blank` at the hook; the real
   URL appears only in the child's first navigation. Two compliant shapes: ① allow, then take over
   that first navigation (decide from it, and destroy the child — never leave an orphan blank
   window); ② refuse, and state the consequence in that host's known simplifications. Both are
   legal; silently falling through to the default is not.

**Channel (not normative, future work).** Making "this is an external link" a contract rather than a
guess would require the `features` string of `window.open` — the only field besides the URL a
`setWindowOpenHandler` receives. It costs an artifact change and a rebuild, so it is not done.
Fixing the two-hop shape on the artifact side (rebinding the terminal link handler) is likewise a
future artifact change.

## 7. Interface stability tiers

| Tier | Items |
| --- | --- |
| **Interface (promised)** | The `__from__` signal semantics (B-2); the WebSocket shape (socket.io v4, websocket-only, one socket); `frontendId` semantics; version pairing and the three identity keys (§1a); the `manifest.json` schemaVersion 7 shape (§1a); the functional surface (§4); the two host shapes and B-4's zero-interpretation boundary (B-5's proxying boundary included); the relay signature; and the §9 server session contract. |
| **Implementation (replaceable)** | The carriage mechanism's implementation carrier; the runtime's empty-slot wiring; static source choice; the probe scripts themselves; the seam's interface shape and the reference hosts (acquisition strategy, static channel choice, ingress shape are business choices); the packing steps that turn those keys into files (the keys themselves and their derivation are promised, §1a); production hosts. |

### 7.1 The trust root, stated as an upper bound

The identity is not authenticated. `manifest.json` is unsigned and carries no self-check, so a forged
manifest with the expected keys defeats every check described in §1a — a consumer compares a
claim it cannot verify against another claim it cannot verify. What the keys buy is *attribution*:
a mismatch is always visible, and a delivery that was built together always matches. What they do not
buy is *provenance*.

The protection is therefore transport and release-surface immutability, not cryptography: assets are
fetched over TLS from a release that is not edited after the fact, and their `sha256` values are
checked against a manifest fetched the same way. Anyone who can rewrite the manifest can rewrite the
bytes it describes. Signing would raise that ceiling and is deliberately not done — an unsigned build
is the shipped decision, and its consequences belong here rather than in a bug report.

**Retired interfaces must not come back under any name**: the artifact holds no credential — not in
an environment variable, not in a query string, not in a fragment, not in storage. The server's
`auth.token` in `server.yaml` and `Authorization: Bearer` are the server's configuration surface,
not part of this list.

## 8. Historical: the retired authentication design (non-normative)

> This section describes a design that was implemented and then **retired in full**. It carries no
> promise. The three layers it describes — delivery (host → page), carriage (page → WebSocket),
> criterion (in the runtime) — each depend on the artifact holding a credential, which directly
> contradicts "credentials live only on the host-side plane; the artifact ui holds none"
> (§9). Under §9 there is also only one path to the runtime, so re-installing a check there would be
> pure duplication.
>
> It is kept because its structural analysis — the physical feasibility of each channel, the
> exclusion table for carriage channels, header-length limits, the bootstrap paradox, the frequency
> argument for re-minting — remains a design reference for the **server-side** criterion family. An
> server holds the credential, sees request headers, and can enforce on both HTTP and WebSocket; those
> arguments hold with the server as the subject. Restoring this section as normative would require
> overturning §9, not editing this section.

The retired design replaced an origin allowlist with a token (HMAC + expiry + host binding), giving
the runtime zero prior knowledge of the client's origin. Token refresh was to be re-minted over IPC
(the client holds the token; the static channel never touches credentials). Version pairing is
unchanged.

Its principle was **mechanism in the artifact, policy outside it**: the artifact ships the primitive,
while token values, criterion choice, minting authority and TTL are runtime data — so policy
evolution needs no new artifact (the TLS analogy: the browser carries verification, the CA and
certificate policy live outside). Its three channels were pinned as *positions only*:

- **delivery** (host → page): fragment, query, storage, or IPC. Storage is always written by the
  page after reading the URL — a host is a server and cannot write page storage in any shape.
- **carriage** (page → WebSocket): upgrade query, socket.io CONNECT auth payload, or cookie.
  Custom headers and fragments are physically excluded (the browser `WebSocket` constructor has no
  header parameter; fragments are stripped).
- **criterion** (runtime): a validator slot plus a family, all compiled in, one activated by
  configuration — allowlist, static HMAC, public key (JWKS), or introspection URL. Activation is
  single-select; switching is reconfiguration, never coexistence.

Two conclusions from that analysis are worth keeping even though the design is gone: the carriage
primitive must treat the credential as **opaque bytes** (read the agreed position, attach on the
agreed channel, re-fetch on refusal — no parsing, no semantics), and credential acquisition must
never depend on a credential-protected channel (re-minting over the very WebSocket that was refused
is a deadlock).

## 9. Server session contract (hard constraint, all host shapes)

The deployment topology is closed by two rules that apply to **every** host shape — web gateway,
Electron, a third-form host, and the consistency probes' own as-run alike:

1. **A runtime is always started by a server.** The runtime process is always a child of the
   installable server (`packages/launcher`), listening only on the internal socket
   (`--socket-path`; a unix domain socket or a named pipe, pid-scoped in the system temporary
   directory). It binds no TCP port. **A bare TCP runtime has no legal shape.**
2. **One server = one user session.** The server is the session's only credential holder and its only
   entry point; the runtime is its private implementation.

Together: **the only path to a runtime is its server.** A second line of defense needs a second path;
there is none, so the runtime carries no identity criterion — that is not "redundant but safe", it
is pure duplication.

- **Session boundary.** One server instance serves exactly one subject. Every request through it (HTTP
  and WebSocket alike) is that subject's request, and the runtime behind it (one data directory, one
  workspace) belongs to that one session. The server holds a single credential (`auth.token` in
  `server.yaml`) and no list, so revoking one subject means rotating all of them.
- **Single path.** From rules 1 and 2: the runtime binds no TCP port and is spawned only by this
  session's server, so there is no path around the server.
- **Credentials live only on the host-side plane.** The server's auth surface accepts only
  `Authorization: Bearer`, and a browser's `new WebSocket()` cannot set request headers, so **an
  armed browser never connects to a server directly** — between client and server there is always a
  host that can set headers (relay, gateway, desktop main process). The host holds the credential
  and injects it. A host "proxying through" a browser-supplied credential is not a legal shape
  (anything a host can forward, it can hold). Consequence: the artifact ui holds **zero**
  credentials — no URL, no history, no log.
- **Many users = many servers.** A host serving several subjects routes each to its own server (its own
  data directory and workspace) and performs user login itself. **A host serving many subjects with
  one credential serves one subject, and that is not authentication.** The host is the login
  boundary.
- **Host assembly surface.** A host's upstream is always the server; it does not spawn runtimes and
  does not dial a bare TCP runtime. It does not spawn the *server* either — the server is started by
  the service manager the installer wrote (systemd, launchd) or by the operator. A host connects.
- **Criterion ownership.** Authentication criteria live on the host-side plane (the server), never in
  the artifact.

**Probe evidence grading is part of the contract.** The gateway and Electron probes are
**topology-compliant evidence** (they drive a real host against real servers). The backend contract
probe is **artifact-level evidence** (its as-run is a bare runtime, which has no legal deployment
shape under rule 1; the honesty marker is the file-head warning, the startup banner and the green
line in AGENTS.md). **Each probe headnote's `AS-RUN` section is the only authority for its own
as-run topology**; this document and AGENTS.md cite it and never restate it.

**Demo manifest field semantics (non-normative).** In `examples/backends.json`, `name` is a pure
label (menu row, switch handle, log tag; the web host derives a route segment from it),
`host:port+pathname` is the address *and* the identity, and an operator's directory key is generated
by rule (`id = slug(host)-port[-slug(pathname)]`, never on the wire). `prefix` is a legacy spelling
in that frozen file; readers use `entry.name ?? entry.prefix`.

**Two fleet files on the host side (non-normative).** The frozen demo declaration (read-only, shared
by the operator and the demo hosts) versus the runtime authority `userData/backends.json`: a missing
file means a first-run empty state that leads to onboarding, and boot never writes one; only user
actions write it (the form window's add/edit/remove, and hand edits which hot-reload), under the same
atomic-write discipline. The `token` a host keeps is a **client-side view** — each server's credential
is still its own `server.yaml`; a wrong copy still gets a 401 and creates no second credential face.

## 10. Host appearance declaration (non-normative)

> This section describes **in-page declarations between a host and the artifact**. Nothing here
> crosses the wire: no requests, no responses, no authentication, no lifecycle negotiation. It is a
> section because it belongs to the family of "host declares, artifact adapts" (context menu,
> windows, menu bar came before it), and the family shares one channel and one discipline.

> **Family boundary:** the same channel also carries a `title` declaration (the host reports a
> machine name per window), but only §10.1's title bar reads it — and both of §10.1's items are
> artifact decisions, not declarations. So `title` is documented in §10.1; do not come looking for
> an adapter for it here.

**Channel** = `window.__theiaHostCapabilities`, injected by the host at document start on every
navigation (the same place as `ctxmenu: true` / `windows: 'single'`). The artifact re-reads it on
every call and never latches. An undeclared host gets stock behavior. This family adds `appearance`.

**Declarations are read by PRESENCE, never by version.** One host serves every artifact version it
can load, so a declaration carries no version string: `ctxmenu: true` / `menubar: true` /
`windowDrag: true` mean "this host has this face", and an artifact that does not know the face
ignores it. There is no `'v1'`, no `version: 1`, and no wholesale-ignore branch.

```js
// Host snippet: runs once at document start on every navigation. Re-running it later is also legal.
var caps = window.__theiaHostCapabilities = Object.assign(window.__theiaHostCapabilities || {}, {
  appearance: { prefs: {
      'workbench.colorTheme': 'hc-theia-light',   // an id, not a label
      'editor.fontSize': 20,
      'editor.fontFamily': 'Menlo, monospace',
      'workbench.fontAliasing': 'antialiased',    // VS Code key; the artifact registers the schema and is the only consumer
      'workbench.fontFamily': 'Menlo, monospace'  // VS Code key (UI font; the editor keeps editor.fontFamily)
  }},
  updateAppearance(prefs) {
    var c = window.__theiaHostCapabilities;
    if (c.__handleAppearance) { c.__handleAppearance(prefs); return; }   // artifact ready
    c.appearance = c.appearance || {};                                   // fallback before readiness
    c.appearance.prefs = Object.assign(c.appearance.prefs || {}, prefs);
  }
});
caps.updateAppearance(caps.appearance.prefs);
```

The two branches encode two phases: the artifact installs `__handleAppearance` in its module's
`initialize` (before any runtime call from the host), after which every re-run writes directly; only
calls before that go through the `appearance.prefs` fallback, which the artifact reads back in
`onStart`. Hence **the same snippet is correct at any moment** — that is both the mechanism for
changing appearance at runtime and the host's readiness probe (`typeof __handleAppearance ===
'function'`, no polling needed). The artifact side is
`packages/access/src/browser/host/host-appearance.ts`.

**Semantics** (the artifact's promises):

- **Scope = session.** In memory, narrowest (it overrides `settings.json`), **never persisted** —
  "use this set on load", not "remember this set". The user's `settings.json` is not rewritten.
  The two UI keys (`workbench.fontAliasing`, `workbench.fontFamily`) are the only exceptions: the
  artifact registers a schema for them (the settings UI knows them, completes them, does not report
  them as unknown; users may hold them in `settings.json`) and is their only consumer — inline CSS
  on `<body>`: one `-webkit-font-smoothing` (inherited, so the whole workbench follows; icon fonts
  have their own rules and are unaffected), and an override of the UI font variable
  `--theia-ui-font-family` (the editor still uses `editor.fontFamily`). Declarations still use the
  session scope, like the other three keys. Any change of the resolved value — host write, a user
  change in the settings UI (which evicts the session override so the user's value wins), a hand
  edit of `settings.json` — lands in CSS immediately through `onPreferenceChanged`. `'default'` (the
  schema default) and an empty `fontFamily` remove the override; a value outside the enum or with
  control characters is logged as an error and treated as the default — no arbitrary string reaches
  CSS. Known simplification: Theia's secondary window keeps the stock UI font.
- **Incremental.** Only the keys listed in `prefs` change; `null` clears a key (falling back to
  `settings.json`); writing the same value is diffed away, so it is idempotent and event-free. There
  is no separate clear API. A theme's *visual* application goes through Theia's own
  `setCurrentTheme`: an unregistered id is a silent no-op (the visible theme stays), by design.
- **Ownership.** The host owns the state; the page is a projection. A user changing appearance in
  the IDE writes the persistent scope, Theia evicts the session value for that key, and the session
  value yields. The host simply re-declares on the next navigation. There is no bidirectional sync
  (that would need a page → host receipt channel, which this section does not introduce).
- **Validation is local and loud, never fatal.** Five whitelisted keys; the theme must match a
  registered id (`getTheme()` silently falls back for unknown ids, so a label can "look applied"
  without applying); font size is an integer 6..72; both font families are ≤ 200 characters with no
  control characters (`workbench.fontFamily` may be empty, meaning the platform default stack);
  `fontAliasing` is one of `default` / `none` / `antialiased` / `subpixel-antialiased`. A rejected
  key is logged and skipped while the rest apply. A ui has no "refuse to start", so this face
  never blocks startup.
- **No version.** The block is read by presence (see the note at the head of §10): a host that
  declares `appearance` has this face, and a host that does not is stock. Forward compatibility is
  the artifact ignoring keys it does not know, not a version comparison.

Two measured lessons that determined the implementation shape:

1. `preferences.ready` must not be awaited inside `initialize`: it waits for `initializeProviders()`
   to walk every scope, while the user provider's first read depends on the app having passed
   `initialize` — waiting there is waiting for yourself, the provider table stays at
   `[Default, User]`, `isReady` never becomes true and the shell never attaches.
2. Theme switching cannot rely on the preference-change event alone: `ThemeService` reads
   `workbench.colorTheme` once in its own `ready` continuation and only then registers
   `onPreferencesChanged`. Switching before persisting gets rolled back by that continuation;
   persisting before switching depends on the listener already existing. The order is therefore
   fixed: **write the store first, then `setCurrentTheme(id, persist: false)`** (the same call
   ThemeService makes itself; `persist: false` guarantees zero writes).

**Evidence:** gateway probe G11.1-G11.6 (declaration lands without a document reload, runtime theme
change, `null` clears incrementally, a label is loudly rejected, no leak to a second client on the
same machine, an unknown key ignored without disturbing the rest) and Electron probe G2.20 (the desktop host's
`dom-ready` injection really reaches the renderer). The web host does not declare this capability —
its appearance comes from the operator's `server.yaml` and settings.

**The `windowDrag` declaration** (same family). A host declaring `windowDrag: true` has **no native
title bar** (Electron's `titleBarStyle: 'hiddenInset'` and similar). On macOS the only drag
mechanism under a hidden title bar is `-webkit-app-region: drag` in page content, and the artifact's
page is that content. Theia itself expects this division: `bundle.css` gives `.quick-input-widget` a
`no-drag` exit but never adds `drag` — **the drag surface belongs to the host declaration, the
interactive exits belong to the artifact**.

- **What is dragged:** the shell's top panel (through the typed API `app.shell.topPanel`, not a CSS
  selector; in the menu-bar host shape it is the empty themed title strip above the workbench). If
  that host does not declare a menu bar, the DOM menu bar inside the panel steps aside through a
  descendant selector.
- **Undeclared = stock.** Web and gpui do not declare it (the property is inert in a browser and
  unimplemented in wry) — the page is untouched.
- **Read once, at `onStart`.** A window's title-bar shape is not runtime state (unlike the
  re-read-every-call declarations); changing it means a new document, and the declaration arrives on
  every navigation.
- **The host declares, it does not inject.** Selector and node knowledge belong to the artifact.
  Host-side CSS injection was a transitional shape and was retired when this became a capability:
  the Electron probe G2.23 asserts both that the artifact's styles are present and that the host's
  are **not**.

Implementation: `packages/access/src/browser/host/host-window-drag.ts`. Evidence: Electron probe
G2.23 and gateway probe G11.7.

**The IPC transport declaration** (same family). A host declaring
`window.__theiaHostTransport = {open, send, close, onData, onClosed}` gives the
artifact's socket.io dialing a **byte duplex pipe**. One hard difference from the capabilities above:
**the carrier must be a preload context bridge, established before page scripts** (the consumer is
the connection source's rebind, which arrives on the first frame), so it is a **second channel
parallel to capabilities**, deliberately not merged: one is a declaration surface, one is a pipe
surface.

- `open(url)`: the URL is the complete socket.io handshake URL (engine path, namespace, EIO
  parameters, the `__from__` page signal — all in the query). The host **does not parse or rewrite
  the query**, only passes it through; the host's main process performs a real WebSocket handshake
  with the server and injects `Authorization: Bearer` at the header-rewrite point — **credentials stay
  in the host, the renderer holds none**.
- `send` / `close` / `onData` / `onClosed`: byte-for-byte both ways; either side may close. The host
  does not interpret bytes — their meaning belongs to socket.io and the engine stack, which is stock
  artifact code.
- **Undeclared = stock TCP WebSocket** (gateway, web and gpui shapes all take that path); the
  artifact tests for the object, not for a version inside it.
- **The wire is unchanged**: server and runtime see a connection identical to the TCP shape, and
  `__from__` still appears in the handshake query. (It is not an identity mechanism on the IPC plane
  — the structural identity is the sender's webContents, which the host knows itself — but the
  carriage obligation is the same in both shapes.)
- Artifact consumption point:
  `packages/access/src/browser/transport/ipc-connection-source.ts` (replacing the engine.io
  transport, i.e. only the bottom-most socket; the protocol stack is untouched). Host reference: the
  Electron preload (declaration) and `src/main/theia/ipc-transport.ts` (byte relay plus header
  rewrite).
- Evidence: Electron probe G2.24 (duplex open/close, byte accounting, zero TCP WebSocket upgrades
  from the artifact throughout) and G2.10 (the page's own network stack issues no WebSocket at all).

### 10.1 Two layout faces outside this family (artifact-owned, unconditional)

> Recorded here so that nobody comes looking for a capability key. Both are artifact layout
> decisions independent of any host, identical in the web, Electron and gpui shapes — and
> "undeclared" still looks like this (it is not "undeclared = stock").

- **Outline as an Explorer section.** The stock `@theia/outline-view` contribution requires
  `area: 'right'`, which leaves an outline of a file nobody opened permanently parked in the right
  panel. The artifact mounts the outline into the Explorer's `ViewContainer` (composed the way stock
  composes OPEN EDITORS: `order: 2 / canHide / initiallyCollapsed`) and redirects
  `outlineView:toggle` to expand that section instead of re-docking the widget. Implementation:
  `packages/access/src/browser/host/explorer-outline.ts` (two rebinds, both targeting concretely
  bound classes). Upgrade note: an old layout restores the outline to the right panel, once (see
  that file's headnote).
- **Centered title in the top strip.** In a frameless window the top strip held only a logo
  placeholder (the menu had moved to the host's native menu bar). The artifact adds a centered title
  whose text is `WindowTitleService.title` (the `window.title` template: current editor, dirty
  marker, root name); when the middle is occupied (stock shape with a DOM menu bar) it follows the
  content inline on the left. Implementation: `packages/access/src/browser/host/title-bar.ts`.
  Window buttons are not this face (the macOS traffic lights are unchanged), and the drag surface is
  §10's `windowDrag`.
  - **How the machine name reaches the title** (the only place that reads the `title` declaration):
    the host declares `title: { label: 'machine-a' }` per window (`label` is a pure
    label, no address); the artifact merges it through a separate template preference,
    `window.titleMachineName`, defaulting to `${title}${separator}${machineName}`. Three rules: no
    declaration means the template never runs (the title is byte-identical to stock);
    `window.titleMachineName: ''` turns it off; unknown `${…}` placeholders stay verbatim (same
    semantics as stock `window.title`). `machineName` is also published as a real part, so a user can
    put it into `window.title` directly (in that case the stage detects the label is already present
    and does not add it twice). The default of `window.title` itself is not changed — that default
    lives in `@theia/core`'s schema and is merged by the runtime, where "last writer wins" makes it
    order-dependent, while a schema default on an artifact-owned key takes effect immediately for
    existing homes.
