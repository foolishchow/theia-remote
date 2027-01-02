# Server, runtime, ui — roles and vocabulary (research note)

**Status: working note, non-normative.** This is the record behind the next protocol revision: it
settles the words and the role boundaries *before* any clause is written. The contract stays
[`theia-remote-transport-protocol.md`](../theia-remote-transport-protocol.md); where this note and
the protocol disagree, the protocol wins until it is revised.

## Why this note exists

The project has four words for one process — `edge`, `manager`, `launcher`, `deployer` — and three
for the delivery unit — `pair`, `artifact pair`, `manifest`. Each was accurate when it was coined and
none of them says what the thing *is* any more. The trigger: a proposal to separate a "manage" role
that would own the runtime's install, update and start, and negotiate with the host.

The conclusion of that discussion is that the separation is **conceptual, not a process split**: the
install target stays one process, it just gains a second set of verbs. That makes the vocabulary
worth fixing now, because the protocol revision will use it.

## 1. Product shape (settled)

- **One person**, a few machines of their own. No multi-user, no teams.
- **One machine = one server = one runtime = one workspace.** A runtime belongs to the person, not to
  a project: this is the code-server shape, one instance per machine.
- **Desktop host first.** The web gateway and the GPUI shell stay reference hosts.
- **The server is part of the product** — the user sees it (its status, which build is installed, whether
  an update is pending), so it is reachable from the app, not only from a terminal. **What that view
  shows, and who confirms an update, is deliberately left open (§5).**
- **The difference from code-server** is the ui/runtime split: the ui is a separate artifact carried
  by the host, so a desktop host loads the UI from its own disk instead of from the remote machine
  (a web gateway serves it from its own disk — the point is that it comes from the host's side, not
  that it is local to the browser). The price of that split is a version pairing between the host's
  ui and the machine's runtime — which is what the manifest's three identity keys exist to answer.

## 2. Vocabulary

| Word | What it is | Owns | Does not own |
| --- | --- | --- | --- |
| **ui** | the static UI package (`ui.tgz`) | — | credentials, addresses |
| **runtime** | the IDE process on the machine, listening only on an internal socket | one data directory, one workspace | credentials, a TCP port |
| **manifest** | the file (`manifest.json`) that lists the delivery: the ui sha256, the server sha256 per platform, the three identity keys, the launch argv | — | — |
| **server** | the resident process on the machine | the port, the credential, starting the runtime, the installed identity, negotiation | the ui (it lives in the host) |
| **host** | the client shell (desktop app / web gateway / GPUI) | user configuration, page UI | the runtime, the server-side credential |
| **installer** | `install.sh`; the person running it is the **operator** | installing the machine, upgrading the server | anything at run time |

### What a delivery is

The **delivery** is **ui + the install tarball + the manifest**, and all three ship together:

- `ui.tgz` — the static UI package, consumed by a host.
- `theia-remote-server-<code>-<platform>-<arch>.tar.gz` — the install tarball, consumed by the
  installer. It carries the **server** (`bin/`) and the **runtime** it spawns (`lib/backend/`), plus
  `config/server.yaml`, `lib/webview` and `plugins/`.
- `manifest.json` — the file that *describes* all of the above (its sha256 values, the identity, the
  argv).

The manifest is not a fourth artifact you install: it is the **description of the delivery**, and the
protocol's pairing reads it. Saying "the manifest is the delivery" would be saying the invoice is the
shipment.

The runtime ships **inside** the install tarball — a host never receives one, and the server never
fetches one at run time (unless the update path of §5 says otherwise, which is open).

### Retired words

| Retired | Replaced by |
| --- | --- |
| `frontend` | `ui` |
| `backend` | `runtime` |
| the phrase **"remote server"** for the runtime (protocol §0) | `runtime` — see "Collisions" below |
| `pair` | `manifest` |
| `edge` | `server` |
| `launcher` | `server` (the package name `packages/launcher` stays as an implementation detail) |
| `deployer` | `installer` / `operator` |
| `artifact pair` | `manifest` |

### Collisions this resolves

- **The protocol already calls the runtime "the remote server role"** (§0: `backend = the "remote
  server" role`). With `edge` → `server`, "server" would name two opposite ends of the same wire.
  That phrase goes with `backend`: the runtime is the **runtime**, and *server* is only ever the
  machine-side resident process.
- §0's three-layer model calls the browser or Electron renderer the *runtime*. It becomes
  **renderer** — `runtime` alone means the IDE process on the machine.
- `runtime.node` and "runtime floor" keep the name, read as **node runtime**; the context
  distinguishes it.

## 3. Roles and ownership

```
host ──connect──▶ server ──spawn──▶ runtime
                     ▲
                     └── the ui lives in the host (not the server's business)
```

- **server is the only long-lived process on the machine**: it listens, holds the credential, starts
  the runtime, owns the installed identity, and answers the host. (The runtime is its child and lives
  exactly as long as the server lets it — "resident" would be untrue of a process the server restarts.)
- **runtime is the IDE process inside it**: it binds no TCP port, and the only path to it is the
  server.
- **host is the client**: it holds the credential, carries the ui, and reads the manifest.
- **ui and runtime are artifacts**: one delivery is built and shipped together, and the runtime
  ships inside the install tarball (above).

## 4. What changes from today

- `edge` and `launcher` **merge into `server`**: one process, two roles (the network face and the
  lifecycle). One user, one machine and one runtime means a separate process would buy isolation
  nothing pays for.
- The install target becomes the **server**; the installer installs it.
- **The manifest's two remaining keys change too.** `launcher` → `server`, and `backends[]` →
  `servers[]` — note the element is **not** a runtime: it is the whole install tarball (server +
  runtime + plugins) for one platform, so `runtimes[]` would be a lie.
- **`ecore` retires — it is dropped, not renamed.** It was the one identity key that did not cross a
  machine boundary: `deps` and `edgecore` ask *may this ui talk to that machine*, while `ecore` asked
  *may this shell run the ui it carries* — two halves of one host, and the product shape already puts
  the ui in the host. The host's contract surface belongs to the container (Electron / wry / Tauri),
  not to the remote machine, and every host-adaptation face is declaration-gated with a stock
  fallback (undeclared = stock behaviour), so a disagreement degrades rather than refuses. The names
  also stay in `code`'s input set, so a contract edit still moves the deployment identity. The
  identity is **three keys**: `deps` / `edgecore` (→ `servercore`) / `code`.
- **Host declarations are read by presence, never by version.** The host is the fixed side and the
  artifact is the moving side: one host must serve every artifact version it can load, so a
  declaration that carried a version could only ever encode a refusal the product does not have.
  `ctxmenu` / `menubar` / `windowDrag` / `appearance` / `title` and the transport pipe all become
  presence — `true`, an object, or nothing at all — and an undeclared face is the artifact's stock
  behaviour. This is also the second reason `ecore` retires: there is nothing left for a shell ↔
  artifact key to compare.
- **The transport declaration is checked where it is read.** It is the one face whose fallback is
  not stock behaviour (the desktop host has no TCP leg left, so a fallback would be a blank window).
  That is a reader-side concern, not a key: the artifact tests for the pipe's existence and, absent
  it, takes the stock TCP path.
- **Workspace and data directory.** A runtime owns one workspace and one data directory, but **who
  chooses them is not settled here**. Today the deployer passes `--workspace` / `--data-dir`; after
  the merge it is the server's configuration (`config/server.yaml`) unless the host negotiates it.
  It is open (§5), and it is the one field a user can never get wrong twice.
- **Whether a host may still spawn the server** is open (§5). §9 lets a host spawn the *edge* today;
  if that survives, the manifest's `server` block stays the host's assembly input.
- §9's two hard constraints still hold with "edge" read as "server":
  1. a runtime is always started by the server, and the only path to it is the server;
  2. one server = one user session.

## 5. Open questions

The first three were decided on 2026-12-30, all in the direction that costs nothing today.

**Decided — a hard cut, no announcement, the operator confirms, the host never gates.** An update
stays stop-swap-restart. The operator confirms it by running the installer; the host is a fixed
consumer, not an authority, and is told nothing. During the swap the host sees exactly what it is:
unreachable. When the new server answers, its `code` is different and the host's brand check turns
that into `acquire` or a refusal — the flow it already has. Unsaved buffers and running terminals
go with the process; that is a known cost, not a feature to build. Revisit when a person cannot
tell an update from a crash and the difference matters to them.

**Decided — the negotiation surface is one endpoint and one question.** `/brand` answers "what are
you" (`product`, `platform`, `identityVersion`, `deps`, `edgecore`, `code`, `ready`) and nothing
else. No health endpoint, no `updating` state, no "give me a runtime": each of those is an identity
bump. A refusal is a closed set of reasons (`unreachable`, `unsupported`, keys disagree →
`acquire`), never free text.

**Decided — the installer updates the server; the server never updates itself.** The server holds
the workspace, and `install.sh` already verifies a digest, pairs the identity and can roll back —
that logic must live in exactly one place. The product is one person at one machine, and the
person is there.

Still open:

- **Closed: `ecore` retires** (§4) — dropped, not renamed, so the naming question it raised ("e"
  reading as either *edge* or *electron*) goes with it.
- **`edgecore` is a retired word inside an identity key.** Renaming it moves the identity generation.
  Candidate: `servercore`. Do it in the same bump as the schema change below.
- **Schema and generation bumps**: `pair.json` → `manifest.json`, the `pair` key → `identity`,
  `launcher` → `server`, `backends[]` → `servers[]`, done together with the identity generation.
  **Partly spent already**: `schemaVersion` went 4 → 5 and the identity generation went 1 → 2 with
  the `ecore` retirement (one change, since both are "what a host reads before it listens"). The
  renaming half is still open and will need its own bump.
- **The 10 protocol occurrences of `deployer`** (§1a's two consumer faces, §9's demo-field note, the
  assembly-input clauses) plus `examples/backend/README.md` have to be reworded to `installer` /
  `operator` when the vocabulary lands — the word retires, the clauses do not.

## 6. Considered and dropped

- **`assets` / `worker`** (for ui / runtime). `worker` already names two real things inside the ui
  package (`editor.worker.js`, `plugin-worker.js`); `assets` collides with the repository's icon
  directory and with the protocol's existing *asset surface* (the REST and webview endpoints).
- **`pair` as a name.** It described the relationship (two artifacts that must match) but not the
  thing; the manifest is the thing.
- **`edge` as a separate process.** Rejected: one user, one machine, one runtime — the isolation a
  second process buys is worth nothing, and it costs an IPC channel, a lifecycle coupling, orphan
  cleanup and exit propagation. The word survives as a *role*, to be split out again the day
  multi-user or multi-session arrives.
