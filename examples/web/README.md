# web demo — gateway shape: a pure routing ui server plus one server per machine

The gateway shape of protocol §2. "One ui server plus n edges" is a **process topology**, not
the internal structure of one shell process — and since §9, the unit of "n" is the **server** (the
server): each machine's runtime is a private child of that machine's server.

```text
edges (×5, separate processes, started first, no parent/child relation to the frontend server):
    node examples/backend/src/host.mjs       # the authoritative edge starter (3001–3005, one edge each)
    # it spawns packages/launcher's bin/theia-remote-server (the edge); the edge binds its own
    # port and spawns its own private backend onto an internal socket

frontend server (×1, started second, pure routing):
    node examples/web/lib/host.js 7779
```

- **The ui server is a pure routing layer**: assembly (for a v3 dist: check the tarball's
  hash, then unpack) + static serving (B-1, with ETag/304 revalidation, so a reload revalidates and
  a rebuild can never be served stale — the same rule in all three hosts) + forwarding per
  `src/mapping.ts` (a declarative prefix → server address table; byte-transparent WebSocket relay plus
  an asset-surface reverse proxy). It **does not manage server lifetimes**: spawn timing (eager batch
  or one at a time), read-only sharing, prewarming and restart-on-failure are all deployment
  concerns, not this process's.
- **Edges start independently**: `examples/backend` is the authoritative server starter
  (`src/host.mjs`, bringing up machine-a…machine-e on 3001-3005, one server server each), and every
  server has its own port, credential, workspace and config directory. Each machine's data is
  separately persistent (see `examples/backend/README.md`): by default
  `examples/backend/.unpacked/<id>/{config,workspace}` (changeable with `THEIA_REMOTE_DATA_DIR`),
  surviving restarts.
- **There is exactly one shape of mapping entry: every route is a server.** The older `backend` shape
  (a shell dialing a bare TCP runtime) has no legal deployment slot. A server entry carries two extra
  **consumer obligations** on top of plain routing:
  - **Token injection** — when the server server has auth on, the shell injects
    `Authorization: Bearer …` on both planes (HTTP asset reverse proxy and WebSocket head replay).
    It is the single declarative mutation in `relay.ts`, the mirror of the server's
    consume-and-strip. Tokens are **one per prefix**, taken from the demo manifest
    `examples/backends.json` (one server = one session = one credential; the operator and the two
    reference hosts for this shape and gpui read the **same** file,
    `THEIA_REMOTE_BACKENDS_FILE` overrides the path — the delivered Electron host does not read it,
    since it has exactly one configuration surface, `userData/backends.json`, seeded once by the
    operator). A token never enters argv.
  - **Brand reconciliation** (at boot, before listening) — `GET /brand` (the server's only
    pre-auth endpoint) is compared against this shell's own `manifest.json`: `deps` / `servercore`
    must be equal, `code` is not compared.
    **A mismatch refuses that prefix** (502 on both planes plus a clear message: wrong machine,
    stale assembly or a mixed fleet becomes an explicit error instead of silent RPC weirdness);
    **unreachable, unstamped, or an old dist without a stamp means "check impossible" → warn and
    continue** (a down server is the deployment's problem — routing does not manage server lifetimes;
    brand is a pairing signal, not authentication).
- **Assembly consumes the shell's slim face** (`dist/` = `manifest.json` + `frontend.tgz`, copied from
  the artifact source by `scripts/copy-dist.mjs`, because the shell is a self-contained deployable
  unit with no knowledge of the monorepo layout). Under §9 a shell never runs a runtime, so it
  **does not consume the runtime half**: the install tarballs stay in the artifact source
  (`packages/theia/dist`), which is the operator's face. Assembly checks are schemaVersion, the three
  identity keys, and the ui tarball's sha256 (refusals are distinguishable as manifest vs
  pairing vs integrity); `servers[]` is
  read softly, only for the brand reference (no entry for this host = reconciliation impossible →
  warn and continue, not a refusal).
- An unregistered prefix is 404/400 — pure routing has no "create a session on arrival".

## Run

```sh
npx tsc -p examples/web/tsconfig.json
node examples/web/scripts/copy-dist.mjs         # or: cd examples/web && npm run copy-dist
node examples/backend/src/host.mjs &            # start the manifest's edges (first)
node examples/web/lib/host.js 7779              # start the router (boot reads the same manifest
                                                # and reconciles brand per edge)
# → http://localhost:7779/            (the index page is mapping self-description)
# → http://localhost:7779/machine-a/  (session A — workspace decided by that edge's launch)
# → http://localhost:7779/machine-b/  (session B)
```

Use the `localhost` **name**: the webview vhost subdomain only resolves under it (protocol B-5).
Order matters: edges first — the router spawns nothing, and brand reconciliation runs once at router
boot.

## What to look for

| Behavior | Notes |
| --- | --- |
| **Two tabs, two independent backends** | A and B each connect to their own server (3001/3002); shell log `ws open … → 127.0.0.1:3001/3002` |
| **A reload does not change backends** | the session affinity key is the path prefix (the route table is unchanged → the same runtime; the runtime process is not managed by the shell at all) |
| **Two tabs edit their own files** | A's edits land only in A's workspace (each runtime's workspace is isolated by its launch) |
| **Markdown preview (webview)** | open `README.md` → Ctrl+Shift+V → the preview renders (vhost subdomain plus asset-surface reverse proxy) |
| **No auth env on the WebSocket** | authentication lives only at the server (§9): the artifact holds an empty authorization slot, and the relay still forwards `Host`/`Origin` verbatim (B-5's header discipline is unchanged) |
| **Every machine goes through a server server** | shell log `brand ok /machine-a/ — edge code … = pair`; `ws open … (launcher edge)`; dialing a server directly with auth on gives 401 while requests through the shell work (= injection is working) |
| **A mismatched server is refused** | pointing a prefix at a server from another pair (or a fake server) → `REFUSED /machine-a/` at boot plus a 502 for that prefix (an explicit error, not silent weirdness) |
| **Every prefix is a full session** | the credential exists only between the router and the server (`Authorization: Bearer`); the page never receives it — no `#credential=` links, no `authToken` query. The shell's `ws open /machine-x/socket.io/?…&__from__=…` line carries only the routing signal |

## Mechanism vs. business

Every business line in the shell is a replaceable placeholder: the **route table** (`mapping.ts` —
static TS for the demo; a config source, a database or a registry API in production), **how backends
are started** (`examples/backend` is a convenience for the operator), and **where server tokens
come from**. What is a reference face for the mechanism: assembly checks, the static channel, prefix
forwarding, and the semantics of the consumer obligations (token injection, brand reconciliation).
