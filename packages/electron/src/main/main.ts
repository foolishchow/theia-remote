/**
 * Electron main — THE COMPOSITION ROOT of the desktop host: identity,
 * lifecycle, boot order. Everything else lives in one of two planes.
 *
 * SELF-CONTAINED (§6a-2 / protocol-fold direction): node stdlib + the artifact
 * dist only. `tar` is the single declared dependency (the assembly unpacks it).
 *
 * THE TWO PLANES (owner call 2026-12-17 — a module is filed by WHO IT SERVES):
 *
 *   src/main/servers/   HOST CHROME — the user facing the fleet: the manifest
 *                       reader, the fleet's persisted shape, the list window,
 *                       the add/edit/remove window, the menu BAR, the two
 *                       windows' IPC. (The list is host chrome by gate E5's own
 *                       words: "the server list is HOST CHROME".)
 *   src/main/theia/     THE ARTIFACT PAGE — everything whose consumer is the
 *                       Theia document: dist assembly, the vhost http face,
 *                       static serving, the WS byte relay, the brand check, the
 *                       page's menu dialect, the native context-menu bridge,
 *                       the pane (WebContentsView) + its window.
 *   src/main/shared/    WHAT BOTH CONSUME, not a bridge: the machine noun
 *                       (`target.ts` — Upstream / EdgeTarget / MachineRef), the
 *                       view-window mechanism, the log line.
 *
 * THE RULE IS CHECKABLE: neither plane may import the other (grep in the
 * Makefile's `check-electron-layers`). Cross-plane traffic is a CALLBACK wired
 * in THIS file — e.g. the page pushes a menubar spec, the BAR owns the merge;
 * the page navigates away, the BAR gets told to clear. That is the whole job of
 * a composition root, and it is why "bridge/" is not a directory: crossing is a
 * SHAPE, not an owner.
 *
 * PURE-EDGE-CONSUMER TOPOLOGY (§9 裁定 1, P-018, 2026-12-14): the upstream is an
 * EDGE, not a backend. examples/backend starts launcher edges (each machine =
 * edge + its private backend child on an internal UDS). This host is an EDGE
 * CONSUMER — it CONNECTS, never spawns, and never takes a remote session down —
 * and carries the consumer duties the launcher contract adds:
 *   - TOKEN INJECTION — the shell holds the edge credential and injects
 *     `Authorization: Bearer …` on BOTH planes (http fetch + WS dial head). A
 *     bare-TCP backend would accept the same relay with no token, which is
 *     exactly why §9 removed that form. The credential never reaches the page
 *     (P-019).
 *   - BRAND CHECK — GET /brand vs this host's own identity: `deps` / `ecore` /
 *     `edgecore` must be equal (`code` is not compared — that is what makes a
 *     multi-build fleet possible). A mismatched edge (wrong machine / stale
 *     cache / mixed fleet) must never be wired to a session. Checked at boot
 *     for the initial target and AGAIN ON EVERY SWITCH. Unreachable = "check
 *     impossible" → warn and continue (a down edge is the deployer's business,
 *     and this host manages no lifecycle); a missing key = unjudgeable, which
 *     is a refusal, not a default pass.
 *
 * THE UPSTREAM IS A LIST, NOT AN ADDRESS : this product is
 * LOCAL FRONTEND + REMOTE BACKEND. A single fixed localhost upstream would be
 * the stock Theia Electron form — frontend and backend co-located, the process
 * boundary being the only difference. So the upstream is the deployer's
 * registration file (servers/targets.ts: name → host:port[:pathname]:token;
 * `prefix` = legacy alias) and the user picks a session from the native menu.
 * Switching is SERIAL-EXCLUSIVE (the same semantic `examples/gpui-webview`
 * states with its native sidebar): pipes are built per connection against the
 * then-current target, a page reload ends the old session, and the OLD EDGE
 * KEEPS RUNNING.
 *
 * NO TCP ORIGIN (Mile B, P-020, 2026-12-17): the pane's origin is the
 * per-machine VHOST `<uid>.localhost`, served by this session's http
 * interception (theia/vhost.ts) — statics from the assembled pair, misses
 * reverse-proxied to that machine's edge with the Bearer injected in the main
 * process (the artifact judges nothing, P-019 — the edge does). The fixed-port
 * TCP listener (`localhost:7777`, origin of the relay era) is RETIRED with it —
 * the `localhost` NAME stays load-bearing for the webview vhost (P-012c), the
 * port never was. The RPC plane rides an IPC byte duplex instead
 * (theia/ipc-transport.ts), and the WS dial SELF-DESCRIBES its machine
 * (`<uid>.localhost`), so no mutable pointer is read by any transport.
 *
 * Assembly (delivery dist: verify the frontend tar's sha256 → unpack) runs
 * FIRST, before any window/socket: a rejected pair exits with zero windows and
 * zero listening sockets (A-4).
 *
 * Run (repo root):
 *   node examples/backend/src/host.mjs &                     # the edges (deployer)
 *   xvfb-run -a npx electron packages/electron --no-sandbox  # this host
 *     # first run is EMPTY: seed the fleet once (`npm run seed -- <manifest>`,
 *     # or pass --user-data-dir=<dir> and seed <dir>/backends.json) — after
 *     # that the app owns userData/backends.json and nothing else is read.
 *     # THEIA_REMOTE_EDGE=machine-b   → initial target (default: first entry)
 *     # THEIA_REMOTE_AUTO_SWITCH=machine-b → TEST APPARATUS (switch once after the
 *     #   first load; a production host never reads it — same convention as gpui's
 *     #   THEIA_GPUI_AUTO_SWITCH, because gpui's native menu cannot be driven by
 *     #   CDP. THIS host's probe uses the list window's rows instead: they are
 *     #   DOM, so a click is the same path a user takes; the env stays as the manual hook.)
 *     # THEIA_REMOTE_TEST_BOOT_LIST=1 → TEST APPARATUS (boot WITH the server
 *     #   list window open — the probe drives its rows / ✎ over CDP; a session
 *     #   boot opens only the Theia window. Production never sets it.)
 *
 * THE SWITCHER IS THE SERVER LIST WINDOW (owner call 2026-12-17): its OWN
 * top-level window — one row per server (name + address, click = switch, ✎ =
 * edit), the EMPTY FACE (onboarding) when there are none. The 2026-12-14 form
 * was a column inside the Theia window (gpui parity — a native column beside
 * the wry webview); promoting it to a window retires the in-window chrome (the
 * Theia window is the artifact's alone) and the drag-CSS machinery a hiddenInset
 * column needed (the list window has a normal title bar). Switch semantics are
 * unchanged: click a row → retarget the pipes → reload the page
 * (serial-exclusive; the old edge keeps running). Window semantics (owner
 * call 2026-12-17, revised): closing the Theia window = DISCONNECT (a row
 * click reopens it); the list window is ON DEMAND (menu Open Server List /
 * dock activation — a session boot opens ONLY the Theia window; the EMPTY
 * phase still opens the list: zero servers, it is the only way in); all
 * windows closed = the app STAYS ALIVE on darwin (menu bar + dock stay
 * live; dock activation restores the boot default) and quits elsewhere.
 * The native Servers menu stays as the keyboard/menu affordance over the same
 * `switchTo()`.
 *
 * THE LIST IS HOST CHROME, NOT AN HTTP SURFACE: it is a LOCAL FILE
 * (`session.html`, loaded over file://) driven over IPC (`session-preload.js`).
 * The session's vhost origin belongs to the artifact; a switcher has no
 * business there — putting it behind that origin would put shell routes in
 * front of the artifact's serving path and hand the list a document that has to
 * NAVIGATE on every click (a navigating document paints default white between
 * pages, and any error mid-request leaves a blank page on screen). With
 * file:// + IPC: zero origin collision with the artifact's http origin (no
 * shared localStorage/sessionStorage/Cache API), the artifact path stays pure,
 * the list document never navigates, and the Theia page
 * remains the ONLY `http://localhost:` CDP target (unambiguous probe selection).
 */
import * as path from 'path';
import * as fs from 'fs';
import { app, BaseWindow, dialog, webContents } from 'electron';

// --- THE TWO PLANES + WHAT IS SHARED (owner call 2026-12-17: a module is filed
//     by WHO IT SERVES, never by "it crosses" — main.ts is the COMPOSITION ROOT
//     and is the only file allowed to import both planes).
//
//     servers/  host chrome: the fleet's data + its two windows + the menu bar
//     theia/    the artifact page: assembly, serving, transport, brand, pane
//     shared/   the machine noun + the window mechanism + the log line — both
//               planes consume them, which is a thing, not a relationship.
//
//     The rule is checkable (and checked): neither plane may import the other.
//     Cross-plane traffic is a CALLBACK wired HERE, because that is what a
//     composition root is for. See AGENTS-ish note in each plane's README-free
//     headers: servers/menu.ts asks theia/menu.ts to parse, theia/window.ts asks
//     servers/menu.ts to clear — through this file, never directly.
import { toRef, type EdgeTarget } from './shared/target';
import { log } from './shared/log';

// servers/ — host chrome
import { readTargets, pickInitial, authorizationOf, validateMachineEntry, type ReadResult } from './servers/targets';
import { configFilePath, watchConfig, writePersist } from './servers/config';
import { toPersist } from './servers/machine';
import type { FormContext } from './servers/form';
import { appMenuTemplate, serversMenuTemplate, applyMenu, clearPageMenu, adoptPageMenu, forgetPageMenu, type MenuParts } from './servers/menu';
import { registerServersIpc, type SessionState, type SwitchOutcome } from './servers/ipc';
import { createServerListWindow, getListWindow, getListWebView, showServerListWindow } from './servers/list-window';
import { closeServerModifyWindow, getModifyContext, getModifyWindow, openServerModifyWindow } from './servers/modify-window';

// theia/ — the artifact page
import { assembleDist, AssemblyRejected, discoverSlots, pruneSlots, unpackSlot } from './theia/assembly';
import { asKeyRecord, checkBrand, fetchEdgeBrand, identityOfBrand, resolveFrontend, PAIR_KEYS, type FrontendEntry, type PairIdentity } from './theia/brand';
import { FrontendInventory } from './theia/inventory';
import { QUIET, QUIET_LOG, focusWindow, revealWindow } from './shared/quiet';
import { acquireEnabled, acquireFrontend, consentOf, recordConsent, resolveSource } from './theia/acquire';
import { parseVhost, registerVhostInterception, vhostOrigin } from './theia/vhost';
import { registerIpcTransport } from './theia/ipc-transport';
import { registerTheiaIpc } from './theia/ipc';
import { activateTheiaWindow, activeTheiaWindow, closeTheiaWindow, getTheiaView, getTheiaWindow, openTheiaWindow, remountTheiaView, theiaWindowOf, theiaWindows, theiaWindowTitle, type TheiaPane, type TheiaWindow } from './theia/window';

/** DevTools belong to the window, not to a document: the focused webContents IS
 *  the target (the menu is process-global, so the item cannot capture one at
 *  build time). Detached on purpose — a docked panel would fight the fixed
 *  `setBounds` layout in shared/view-window.ts. Same toggle as the chord there;
 *  this one exists because a menu accelerator is handled before the page sees
 *  the key (see menu.ts's withDevToolsItem). */
const toggleDevToolsOfFocusedWindow = (): void => {
    const focused = webContents.getFocusedWebContents();
    if (!focused || focused.isDestroyed()) {
        log('[devtools] no focused window');
        return;
    }
    if (focused.isDevToolsOpened()) {
        focused.closeDevTools();
        log('[devtools] closed');
    } else {
        focused.openDevTools({ mode: 'detach' });
        log('[devtools] opened (detached)');
    }
};

/** The host-chrome half of the bar, rebuilt FRESH on every rebuild (the
 *  page's half is cached in menu.ts; see that file for the merge contract). */
const menuParts = (): MenuParts => ({
    appMenu: appMenuTemplate(),
    // the bar carries the page half of the window the user last worked in
    activeWindowId: activeTheiaWindow()?.id,
    serversMenu: serversMenuTemplate(
        targets,
        current?.name ?? '',
        n => { void switchFromMenu(n); },
        () => openServerModify('add'),
        () => showServerListWindow(serverListCtx),
        n => { void openMachine(n); },
    ),
    onToggleDevTools: toggleDevToolsOfFocusedWindow,
});

// tsc emits src/main/ -> lib/main/, so __dirname at runtime is
// packages/electron/lib/main. The delivery set (schemaVersion 3) lives in THIS
// package's dist/ (copy-dist step — §2.6 deployment unit; no monorepo-layout
// knowledge).
/** The dist delivery set. IN A PACKAGED APP it is read-only content next to the
 *  executable (`Contents/Resources/dist`, wired by package.json's
 *  `build.extraResources`); in a dev checkout it is this package's own `dist/`
 *  (the copy-dist step). Either way it is READ-ONLY — assembly unpacks into the
 *  app's cache, never into the dist (a packaged bundle is not writable). */
const DIST_ROOT = app.isPackaged
    ? path.join(process.resourcesPath, 'dist')
    : path.resolve(__dirname, '..', '..', 'dist');
/** Where assembly WRITES: the app's own userData, keyed by `code` inside. */
const CACHE_ROOT = path.join(app.getPath('userData'), 'cache');
/** Host chrome, loaded from disk: the page itself + its IPC bridge. Both live
 *  next to this example (NOT in the artifact's dist and NOT behind its
 *  origin) — the list is the host's UI, and `lib/` is where tsc puts main.js. */
/** Product identity — what a USER sees: Dock name, About panel, window title,
 *  UA app token. SINGLE SOURCE: `package.json`'s `productName`, which is ALSO
 *  the field electron-builder reads at packaging time and the field
 *  `scripts/seed-fleet.mjs` derives the userData directory from — three readers,
 *  one string, so the Dock name, the installer name and the seeding target
 *  cannot drift apart. (The npm `name` stays `theia-remote-electron`: a package
 *  identity is not a product name.) */
const APP_NAME = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8')) as { productName?: string; name: string }).productName
    ?? 'theia-remote-electron';
app.setName(APP_NAME);
// Linux requires the About panel options before `ready`; harmless elsewhere.
app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(), // one source of truth: package.json
    copyright: 'built on the theia-remote transport protocol',
});

/** App icon (PNG; .icns/.ico belong to packaging, which this example does not
 *  do). Generated by scripts/gen-icons.mjs — same artwork, host badge = E. */
const APP_ICON = path.resolve(__dirname, '..', '..', 'assets', 'icon-512.png');

// R-B06: the renderer half lives in lib/renderer/ (copy-renderer step of the
// build; tsc does not process JS/HTML).
const RENDERER_DIR = path.resolve(__dirname, '..', 'renderer');
const SESSION_PAGE = path.resolve(RENDERER_DIR, 'session.html');
const SESSION_PRELOAD = path.resolve(RENDERER_DIR, 'session-preload.js');
/** The ServerModifyWindow's own document + preload (add / edit / remove —
 *  a separate window, never a state of the list document). */
const FORM_PAGE = path.resolve(RENDERER_DIR, 'server-modify.html');
const FORM_PRELOAD = path.resolve(RENDERER_DIR, 'server-modify-preload.js');
/** The IDE pane's preload: exposes ONE verb to the artifact page — the
 *  `window.ipc.postMessage` channel the artifact's native-menu renderer posts
 *  on. Electron has no wry-style `window.ipc`; this is that global, and only
 *  that global (see the file's header). */
const THEIA_PRELOAD = path.resolve(RENDERER_DIR, 'theia-preload.js');


// --- THE TWO PLANES (owner call 2026-12-17): servers/ = host chrome (the fleet
//     data + its windows + the bar); theia/ = the artifact's session surface.
//     shared/ = what BOTH consume (the machine noun, the window mechanism, the
//     log line). Each window module owns its lifecycle; THIS file owns the
//     POLICY — which window exists when, what its verbs do to the fleet, and
//     every cross-plane callback (the planes never import each other). -------
const serverListCtx = { appName: APP_NAME, icon: APP_ICON, page: SESSION_PAGE, preload: SESSION_PRELOAD };
const serverModifyCtx = { appName: APP_NAME, icon: APP_ICON, page: FORM_PAGE, preload: FORM_PRELOAD, parent: getListWindow };
// The pane's origin is per mount (theia/window.ts's `TheiaPane`): the machine's
// vhost URL is passed IN at open/remount time, never parked on this host-wide
// context.
// onPageMenuClear: the pane's half of the bar is gone — the BAR is host chrome
// (servers/menu.ts), so the pane ASKS and this file wires the two planes. The
// webContents id says WHICH pane: the page half is cached per window, so a
// navigation in window 2 must not clear window 1's File/Edit menu.
const theiaCtx = {
    appName: APP_NAME,
    icon: APP_ICON,
    preload: THEIA_PRELOAD,
    onPageMenuClear: (reason: string, webContentsId: number) => {
        const win = theiaWindowOf(webContentsId);
        if (win) {
            clearPageMenu(menuParts(), reason, win.id);
        }
    },
};
/** What to mount for a machine: its vhost origin + the machine itself (title,
 *  and the "which window is on which machine" bookkeeping). */
const paneOf = (t: EdgeTarget): TheiaPane => ({ url: vhostEntryOf(t), session: t });

// NO TCP ORIGIN (owner call 2026-12-17, P-020): the pane's origin is the
// per-machine vhost `<uid>.localhost`, served by this http interception — no
// listener on that leg at all. uid = the machine's `uid` (stamped at add and
// FROZEN; a legacy/env entry without one derives idOf(address) read-side).
// This interception IS the session's serving face.
let vhostRegistered = false;
function registerVhostOnce(): void {
    if (vhostRegistered) {
        return;
    }
    vhostRegistered = true;
    registerVhostInterception({
        frontendDirOf: uid => {
            const t = targets.find(x => x.uid === uid);
            return t ? dirOfTarget(t) : undefined;
        },
        resolve: uid => targets.find(x => x.uid === uid), // uid = the origin handle (EdgeTarget ≡ VhostTarget by shape)
        authorizationOf,
    });
    log(`${targets.length} target(s) registered`); // the count face lived in the retired listen line; the fleet it names is read HERE, at registration
}
const vhostEntryOf = (t: EdgeTarget): string => vhostOrigin(t.uid);

// The TARGET LIST (see targets.ts): one entry per edge the deployer started.
// `current` is the ONLY mutable piece of topology — both data planes (the vhost
// http face + the WS byte relay) read it at CALL TIME, so a switch takes effect
// on the next connection while already built pipes keep their old stream
// (serial exclusivity, B-5/T-2 untouched).
// WHERE the machine list lives (R-B01 + owner call 2026-12-18: ONE face).
// `userData/backends.json` IS the fleet — the deployer seeds it once, the user
// edits it in the form, the app owns it from then on. No env override: a
// shipped host reads nothing it does not own (AGENTS 裁定 3).
const configFile = configFilePath();
// The file is the app's OWN persistence: MISSING = a fresh install = the EMPTY
// fleet (onboarding) — never a fatal source, and never auto-written (first-run
// seeding removed 2026-12-16). A file that EXISTS but does not parse IS fatal:
// a half-saved editor buffer must never be read as "no machines".
const registration: ReadResult = fs.existsSync(configFile)
    ? readTargets(configFile)
    : { targets: [], file: configFile };
if (registration.fatal) {
    // UNTRUSTED source = a REFUSAL face (zero window, zero socket): the path
    // AND the reason are named, never a silent empty fleet.
    console.error(`[electron-host] [config] ${registration.fatal}`);
} else if (registration.error) {
    // Per-entry skips — a WARNING face: one bad line never takes the fleet down.
    console.error(`[electron-host] ${registration.error}`);
}
const initial = pickInitial(registration.targets);
const targets: EdgeTarget[] = registration.targets;
/** The current session target. Assigned by the boot chain (module scope so the
 *  data planes can read it at CALL time — a switch takes effect on the next
 *  connection). */
let current: EdgeTarget | undefined;   // undefined = the onboarding phase (no machine yet)
/** The shell's window lifecycle (R-B09): 'empty' = onboarding (the list
 *  window alone, no Theia window, no listen) → 'ready' = the workbench (the
 *  Theia window + relay; the list window is on demand). The form state lives
 *  renderer-side; this is the main-side half of the machine. */
let shellPhase: 'empty' | 'ready' = 'ready';

/** A REFUSAL is terminal: no window, no listening socket, exit code 1 — and it
 *  must stop the CODE, not merely ask the runtime to stop.
 *
 *  MEASURED (this example, Electron 3x): a bare `process.exit(1)` inside the
 *  async boot chain only SCHEDULES Chromium's teardown — the queued boot kept
 *  running long enough to serve the pane and start loading the IDE, so the
 *  "refused before serving" claim was false and the probe caught it (a
 *  brand-mismatched edge was refused AND served). Parking the caller on a
 *  never-settling promise removes the race structurally: nothing after the
 *  refusal can run, and a macrotask performs the actual exit. */
function refuse(reason?: string): Promise<never> {
    if (reason) {
        console.error(`[electron-host] ${reason}`);
    }
    setTimeout(() => process.exit(1), 0);
    return new Promise<never>(() => { /* parked: the caller returns */ });
}

/** R-B06: the path-resolution audit line. A wrong constant here (a moved
 *  renderer file, a stale dist) used to surface only as a later, cryptic
 *  load failure — one boot line states where this host believes everything
 *  lives, so the very first log lines can refute it. */
function logPaths(): void {
    log(`[paths] userData=${app.getPath('userData')} dist=${DIST_ROOT} cache=${CACHE_ROOT} renderer=${RENDERER_DIR} config=${registration.file}`);
}

// --- assembly FIRST (delivery dist, async — CommonJS has no top-level await, so the
//     app bootstrap chains off the assembly promise). Rejects exit before
//     any window or listening socket exists. --------------------------------
let inventory: FrontendInventory | null = null;
/** Which code serves WHICH machine. Boot, every switch and every open record it
 *  here, and the vhost reads it per request: with wide pairing two windows may
 *  be served by two different codes at once, so "the app's frontend dir" is not
 *  a thing that can be correct. Unset (an unreachable edge at boot: warn and
 *  continue) = the bundled code, which is what the warn path already means. */
/** This app's own root: `package.json` lives here in a dev checkout AND inside
 *  the asar when packaged (`__dirname` = …/lib/main) — the same reader APP_NAME
 *  uses, so the product name and the release source cannot come from two
 *  different files. */
const APP_ROOT = path.resolve(__dirname, '..', '..');
const ACQUIRE_STATE = path.join(CACHE_ROOT, 'acquire-state.json');
const acquireCtx = { cacheRoot: CACHE_ROOT, appRoot: APP_ROOT, stateFile: ACQUIRE_STATE };

/** WHAT CODE EACH MACHINE REPORTS, remembered across restarts.
 *
 *  The config carries an address, not a code (the code is the edge's own fact,
 *  learned from /brand). Without this map the cache would have to forget every
 *  fetched frontend on the next boot — "keep what is in the config" needs to know
 *  what the config's machines are running. It is host state, not a configuration
 *  face: losing it costs one re-fetch and never a wrong decision. */
const KNOWN_CODES = path.join(CACHE_ROOT, 'known-codes.json');
let known: Record<string, string> = {};
function readKnownCodes(): Record<string, string> {
    try {
        const raw = JSON.parse(fs.readFileSync(KNOWN_CODES, 'utf8')) as { codes?: Record<string, string> };
        return raw && typeof raw.codes === 'object' && raw.codes ? raw.codes : {};
    } catch {
        return {};
    }
}
function rememberCode(uid: string, code: string): void {
    if (known[uid] === code) {
        return;
    }
    known[uid] = code;
    try {
        fs.mkdirSync(path.dirname(KNOWN_CODES), { recursive: true });
        const tmp = `${KNOWN_CODES}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, codes: known }, null, 2)}\n`);
        fs.renameSync(tmp, KNOWN_CODES); // atomic: a half-written map reads as "nothing known"
    } catch { /* best effort — see the header */ }
}

/** THE TWO-LAYER PRUNE, recomputed whenever the answer can change (boot, switch,
 *  open, a window closing, a config reload).
 *
 *   keep   = bundled ∪ the codes the CONFIGURED machines report ∪ what this run
 *            has served. Everything else loses its whole slot.
 *   unpack = bundled ∪ the codes a window is on right now. A kept-but-idle code
 *            loses `frontend/` (213 MB) and keeps `frontend.tgz` (37.6 MB).
 *
 *  `unpack` always contains the bundled code: it is the fallback for an edge that
 *  is unreachable at boot, so its tree must be there without a decision. */
function recomputeSlots(): void {
    if (!inventory) {
        return;
    }
    const bundled = ownIdentity?.code;
    const configured = targets.map(t => known[t.uid]).filter((c): c is string => Boolean(c));
    const keep = new Set<string>([...configured, ...servedCode.values(), ...(bundled ? [bundled] : [])]);
    const unpack = new Set<string>([...(bundled ? [bundled] : []), ...servedCode.values()]);
    const result = pruneSlots(CACHE_ROOT, keep, unpack);
    for (const code of result.dropped) {
        inventory.remove(code);
    }
    if (result.dropped.length) {
        log(`[cache] dropped ${result.dropped.join(', ')} — no configured machine reports it`);
    }
    if (result.unloaded.length) {
        log(`[cache] archive only (tree dropped): ${result.unloaded.join(', ')}`);
    }
}

/** A slot may keep its archive and lose its tree. Before a session is served, put
 *  the tree back — locally, from the slot's own archive, zero network. */
async function prepareServing(code: string): Promise<boolean> {
    const slot = inventory?.get(code);
    if (!slot) {
        return false;
    }
    if (fs.existsSync(path.join(slot.dir, 'index.html'))) {
        return true;
    }
    const rebuilt = await unpackSlot(CACHE_ROOT, code);
    if (!rebuilt) {
        log(`[cache] ${code} has no usable archive in its slot — the tree cannot be restored locally`);
        return false;
    }
    inventory?.setDir(code, rebuilt.frontendDir);
    log(`[cache] ${code} unpacked from its archive (no network)`);
    return true;
}

/** Fetch a frontend this host does not ship, and register it. Every failure is
 *  ONE log line and a null: the caller already has a refusal to print, and two
 *  refusal stories for one failure is how a user gets two different answers. */
async function tryAcquire(want: PairIdentity): Promise<FrontendEntry | null> {
    if (!inventory) {
        return null;
    }
    const out = await acquireFrontend(want.code, acquireCtx);
    if (!out.ok) {
        log(`[acquire] not fetched — ${out.kind}: ${out.detail}`);
        return null;
    }
    inventory.add({ identity: out.entry, dir: out.dir, source: 'acquired' });
    return out.entry;
}

/** The ONE place a person is asked (Q-2). A boot or a switch must not block on a
 *  dialog and must not spend 38 MB of somebody's connection without a word; the
 *  form's Test is a deliberate click on a specific machine, which is exactly
 *  when the question has a subject. The answer is remembered per source. */
async function consentAndAcquire(want: PairIdentity): Promise<FrontendEntry | null> {
    if (!acquireEnabled()) {
        log('[acquire] skipped — THEIA_REMOTE_ACQUIRE=off');
        return null;
    }
    const source = resolveSource(APP_ROOT);
    if (!source.base) {
        log(`[acquire] no source — ${source.why}`);
        return null;
    }
    const said = consentOf(ACQUIRE_STATE, source.base);
    if (said === 'declined') {
        log(`[acquire] declined earlier for ${source.base} — not asking again`);
        return null;
    }
    if (said === 'unasked') {
        const { response } = await dialog.showMessageBox({
            type: 'question',
            buttons: ['Cancel', 'Fetch'],
            defaultId: 1,
            cancelId: 0,
            message: `Fetch frontend ${want.code}?`,
            detail: `from ${source.base}\n\nabout 38 MB, one time. Verified by sha256 before it is used, and remembered for this source.`,
        });
        recordConsent(ACQUIRE_STATE, source.base, response === 1);
        if (response !== 1) {
            log(`[acquire] declined by the user — ${source.base}`);
            return null;
        }
    }
    return tryAcquire(want);
}

const servedCode = new Map<string, string>();
const dirOfTarget = (t: EdgeTarget): string | undefined =>
    inventory?.dirOf(servedCode.get(t.uid) ?? ownIdentity?.code);
/** This pair's identity (its dist's pair.json `pair`) — the reference side of
 *  every brand check, including the per-switch ones and the onboarding Test.
 *  Null = the dist carries no keys, which assembleDist already rejects; it is
 *  typed nullable because the checks must stay callable in that window. */
let ownIdentity: PairIdentity | null = null;

/** The frontends this host can serve RIGHT NOW, in the order a decision should
 *  prefer them. Today: exactly one, the bundled pair — the fetch path adds
 *  entries here and nothing else in the decision changes.
 *
 *  It is a FUNCTION, not a captured array: the inventory grows at runtime, and a
 *  captured copy is how "we added fetching" becomes "fetching works until the
 *  first restart". */
/** The decision's input — the INVENTORY, not the bundled identity: an entry the
 *  host fetched (this run or an earlier one) is exactly as servable as the one it
 *  ships. Read per call, never captured. */
const frontends = (): FrontendEntry[] => (inventory ? inventory.list() : []);
void (async (): Promise<void> => {
    logPaths(); // the path audit precedes everything: a wrong constant is the first suspect
    if (QUIET) {
        // A probe run on a machine somebody is using: no Dock icon, no focus.
        log(QUIET_LOG);
        if (process.platform === 'darwin') {
            app.dock?.hide();
        }
    }
    // Assembly runs in BOTH phases (the onboarding window's Test button needs
    // ownBrandStamp as the comparison side, and the transition needs the
    // frontend dir) — a broken dist is a packaging bug even with zero machines.
    let assembly;
    try {
        assembly = await assembleDist(DIST_ROOT, CACHE_ROOT);
        ownIdentity = assembly.identity;
        inventory = new FrontendInventory(CACHE_ROOT);
        inventory.add({ identity: assembly.identity, dir: assembly.frontendDir, source: 'bundled' });
        // Frontends fetched by an EARLIER run are part of what this host can
        // serve, so they must be in the inventory BEFORE the prune — otherwise
        // the inventory deletes the very slots it was supposed to own, and
        // "fetched" means "fetched until the next restart".
        for (const slot of await discoverSlots(CACHE_ROOT)) {
            if (inventory.get(slot.identity.code)) {
                continue;
            }
            inventory.add({ identity: slot.identity, dir: slot.frontendDir, source: 'acquired' });
            log(`[inventory] ${slot.identity.code} (cache, archive verified${slot.unpacked ? '' : ', tree pruned'}) — ${slot.slotDir}`);
        }
        // The inventory decides what survives on disk — never "the current
        // code": the fetch path adds slots at runtime, and a prune that cannot
        // see them deletes the frontend a live window is reading (P-5/P-6 land
        // discovery and pruning together for exactly this reason).
        known = readKnownCodes();
        recomputeSlots();
    } catch (e) {
        if (e instanceof AssemblyRejected) {
            console.error(`[electron-host] assembly rejected (${e.reason}) ${e.message}`);
            await refuse('dist does not match its recorded pair (rebuild + copy-dist, or ship the matching set).');
        }
        throw e;
    }
    log(`assembly ok — pair ${ownIdentity.code}`);
    if (!initial.target) {
        if (!registration.fatal && registration.targets.length === 0) {
            // ZERO machines is an INTERFACE, not a failure (R-B09): the onboarding
            // window — no IDE, no listen — and the user adds the first machine.
            shellPhase = 'empty';
            await app.whenReady();
            if (process.platform === 'darwin') app.dock?.setIcon(APP_ICON);
            openOnboarding();
            return;
        }
        // No session to serve is a DEPLOYMENT error, not a degraded mode:
        // refuse before any socket/window (same discipline as an assembly
        // rejection). `return` is part of the refusal contract: refuse() parks,
        // so no later line may run.
        void refuse(`REFUSED at boot: ${registration.fatal ?? initial.error}`);
        return;
    }
    current = initial.target;
    const bootCheck = await checkBrand(current, ownIdentity, frontends(), 'boot', { acquire: tryAcquire });
    if (bootCheck.verdict === 'mismatch') {
        await refuse(); // checkBrand already logged the refusal — zero window, zero socket
    }
    if (bootCheck.verdict === 'ok') {
        await prepareServing(bootCheck.code); // the tree may have been pruned last run
        servedCode.set(current.uid, bootCheck.code); // which frontend serves THIS session
        rememberCode(current.uid, bootCheck.code);
    }
    recomputeSlots();
    await app.whenReady();
    // macOS takes the Dock icon from the bundle, which a dev run has none of;
    // setting it explicitly is what makes the dev run show the real product.
    if (process.platform === 'darwin') app.dock?.setIcon(APP_ICON);
    await bootstrap();
})().catch(e => {
    console.error('[electron-host] fatal:', e);
    process.exit(1);
});



/** Switch the session target (list row / native menu / test apparatus →
 *  here). Serial-exclusive WITHIN the window: its target cell flips, the page
 *  reloads (which ends the old session's pipes), and the OLD EDGE IS NOT TOUCHED —
 *  this host connects, never spawns. */
async function switchTo(name: string): Promise<SwitchOutcome> {
    const next = targets.find(t => t.name === name);
    if (!next) {
        log(`REFUSED switch: ${name} is not in the demo manifest`);
        return 'refused';
    }
    // ONE MACHINE = ONE WINDOW (owner call 2026-12-17): a machine another window
    // already shows is never shown twice — two views of one machine share the
    // origin's localStorage, so the workbench layout would flap between them.
    // "Go to that machine" therefore means FOCUS, not a second document.
    const owner = displayedBy(name);
    if (owner && owner.id !== activeTheiaWindow()?.id) {
        log(`focus ${name} — already shown by window ${owner.id} (one machine, one window)`);
        focusTheia(owner);
        return 'focused';
    }
    if (next.name === current?.name && getTheiaWindow()) {
        return 'noop'; // same target, Theia window up: a no-op
    }
    const verdict = await checkBrand(next, ownIdentity, frontends(), `switch → ${name}`, { acquire: tryAcquire });
    if (verdict.verdict === 'mismatch') {
        log(`REFUSED switch to ${name} — staying on ${current?.name ?? 'none'} (no half-switch)`);
        applyMenu(menuParts()); // restore the radio state the click already changed — and
        // re-merge the page's half, which is still valid: the page
        // did NOT change (a refused switch is a no-op downstream).
        return 'refused';
    }
    if (verdict.verdict === 'ok') {
        await prepareServing(verdict.code);
        servedCode.set(next.uid, verdict.code);
        rememberCode(next.uid, verdict.code);
    }
    recomputeSlots();
    const previous = current ?? next; // switch is reachable only with a current target; keep TS honest
    current = next;
    applyMenu(menuParts()); // Servers menu only; the page's half is cleared by the remount
    log(`switch ${previous.name} → ${next.name} (${next.host}:${next.port}) — serial-exclusive; ${previous.name} keeps running`);
    if (!getTheiaWindow()) {
        // the Theia window was closed by the user (close = DISCONNECT, owner
        // call 2026-12-17): any row click is the way back in — mount fresh,
        // no remount needed.
        if (verdict.verdict === 'ok') {
        await prepareServing(verdict.code);
        servedCode.set(next.uid, verdict.code);
        rememberCode(next.uid, verdict.code);
    }
    recomputeSlots();
    mountTheia(paneOf(next));
        return 'switched';
    }
    getTheiaWindow()!.setTitle(theiaWindowTitle(theiaCtx, next));
    // Reload = the switch's only data-plane act: the old session's pipes end,
    // every new connection (WS + HTTP miss) follows the new target. FIRE AND
    // FORGET on purpose: the switch itself is already complete (the target cell
    // flipped), and awaiting this navigation would make the CALLER's answer —
    // the IPC reply — depend on the IDE pane's navigation succeeding.
    //
    // NEW DOCUMENT, NOT A RELOAD (measured, 2026-12-14): the pane's URL after
    // boot is `http://<uid>.localhost/#/…/machine-a/workspace` — Theia appends
    // the workspace as a hash. Two consequences kill both obvious moves:
    //   * `reload()` keeps the hash → the NEW edge is asked to open the OLD
    //     machine's workspace path (on a real remote host that folder does not
    //     exist; in the demo it silently shows machine-a's files in machine-b's
    //     session);
    //   * `loadURL(entryUrl)` is a same-document navigation (hash removal) and
    //     Chromium refuses it: `ERR_FAILED (-2) loading 'http://<uid>.localhost/'`
    //     — the target flipped while the page kept the OLD socket, the exact
    //     state/UI split this host must not have.
    // So a switch builds a FRESH document: the old webContents is closed (its
    // renderer dies → the old session's WS pipes end with it) and a new view is
    // mounted at the bare origin. Serial-exclusive, and no stale hash/history.
    remountTheiaView(theiaCtx, paneOf(next));
    return 'switched';
}

/** Which window (if any) already shows this machine. ONE MACHINE = ONE WINDOW is
 *  enforced by asking THIS, never by counting documents somewhere else. */
const displayedBy = (name: string): TheiaWindow | undefined =>
    theiaWindows().find(w => w.session?.name === name);

/** Bring a window to the front and make it the chrome's subject. Focus also
 *  fires the window's own `focus` handler — this path is for programmatic
 *  focus (a menu click on a machine another window shows). */
function focusTheia(win: TheiaWindow): void {
    revealWindow(win.vw.window);
    focusWindow(win.vw.window);
    activateTheiaWindow(win.id);
    syncCurrent();
    applyMenu(menuParts());
    pushSessionState();
}

/** `current` = the machine of the ACTIVE window: one pointer, derived from the
 *  registry, so the list highlight / Servers radio / the form's subject cannot disagree
 *  with what the user is looking at. With no window left it keeps its value
 *  (close = DISCONNECT: the machine stays the remembered choice — a row click
 *  reopens it). */
function syncCurrent(): void {
    const active = activeTheiaWindow();
    if (active?.session) {
        current = active.session;
    }
}

/** Mount a Theia window and wire the two host-side concerns that are POLICY, not
 *  window mechanics: focus → the chrome's subject + the bar's owner; close → forget
 *  that document's menu half and fall the pointer back to the window that took
 *  over. */
function mountTheia(pane: TheiaPane): TheiaWindow {
    const win = openTheiaWindow(theiaCtx, pane);
    current = pane.session ?? current;
    win.vw.window.on('focus', () => {
        activateTheiaWindow(win.id);
        syncCurrent();
        applyMenu(menuParts()); // the bar follows the focused document
        pushSessionState(); // the list highlight follows it too
    });
    win.vw.window.on('closed', () => {
        forgetPageMenu(win.id);
        syncCurrent();
        applyMenu(menuParts());
        pushSessionState();
        recomputeSlots(); // a closed window can make a code's tree idle
    });
    return win;
}

/** Close the window that shows `name` (Servers ▸ Close “X” Window, and the list's
 *  verb). A VIEWER goes away: the machine, its edge and `current` stay (close =
 *  disconnect — a row click reopens). */
function closeWindowOf(name: string): void {
    const win = displayedBy(name);
    if (!win) {
        log(`close ${name} — no window shows it`);
        return;
    }
    log(`close ${name} — window ${win.id} (the machine stays)`);
    win.vw.destroy();
}

/** Open a window for `name` (Servers ▸ Open in New Window). One machine = one
 *  window: a machine already shown anywhere is FOCUSED, never opened twice. Brand
 *  reconciliation runs BEFORE the window exists — a wrong-pair edge must not get a
 *  window at all (the switch analogue refuses in place). Returns true iff a window
 *  was created. */
async function openMachine(name: string): Promise<boolean> {
    const next = targets.find(t => t.name === name);
    if (!next) {
        log(`REFUSED open: ${name} is not in the demo manifest`);
        return false;
    }
    const owner = displayedBy(name);
    if (owner) {
        log(`focus ${name} — already shown by window ${owner.id} (no duplicate view)`);
        focusTheia(owner);
        return false;
    }
    const verdict = await checkBrand(next, ownIdentity, frontends(), `open → ${name}`, { acquire: tryAcquire });
    if (verdict.verdict === 'mismatch') {
        log(`REFUSED open ${name} — no window opened (brand mismatch)`);
        applyMenu(menuParts());
        return false;
    }
    mountTheia(paneOf(next));
    log(`open ${name} (${next.host}:${next.port}) — ${theiaWindows().length} window(s)`);
    applyMenu(menuParts());
    pushSessionState();
    return true;
}

/** The state the list window renders from — the ONLY shape the chrome knows
 *  (and the payload of the session:state push; ONE declaration, servers/ipc.ts,
 *  so the push and the reply cannot drift). */
function sessionState(): SessionState {
    return {
        current: current?.name ?? '',
        targets: targets.map(toRef), // the display projection: the chrome never sees a credential
        // who is on screen RIGHT NOW (names only): the list's rows read this to
        // mark a machine another window already shows, and to send a plain click
        // there instead of switching this window to it.
        windows: theiaWindows().map(w => w.session?.name).filter((n): n is string => Boolean(n)),
        configFile, // the #empty state's small print — the one place the config path is user-visible
    };
}

/** Push state to the list window (menu / test apparatus changed the session
 *  behind its back — the highlight must never drift from what the relay
 *  serves). A closed list window just misses the push: reopening reads the
 *  authoritative state fresh (the page's initial state() call). */
function pushSessionState(): void {
    const view = getListWebView();
    if (view && !view.webContents.isDestroyed()) {
        view.webContents.send('session:state', sessionState());
    }
}

/** Switch from a NON-list caller (menu item / test apparatus). The list
 *  itself arrives over IPC and repaints from the reply (see the handlers). */
async function switchFromMenu(name: string): Promise<void> {
    await switchTo(name);
    pushSessionState();
}

// The IPC surfaces — one per plane, both registered at module scope BEFORE any
// view loads (each page's first call cannot race its handler). State stays HERE;
// the two ipc modules own registration only.
//
// servers/ipc.ts — the two host-chrome windows.
registerServersIpc({
    sessionState,
    switchTo,
    openMachine,
    closeWindow: closeWindowOf,
    openForm: openServerModify,
    formInitial: () => getModifyContext() ?? { mode: 'add' },
    formSubmit,
    formTest: testMachine,
    formIdentity: identityMachine,
    formRemove,
    closeForm: closeServerModifyWindow,
});
// theia/ipc.ts — the artifact page's one channel (menubar pushes + the native
// context menu bridge). The adopted page menu goes to the BAR, which is host
// chrome: that is the cross-plane edge, wired here.
registerTheiaIpc({
    theiaWindowOf,
    adoptPageMenu: (items, rev, senderId) => adoptPageMenu(menuParts(), items, rev, senderId),
});
// The artifact's RPC plane rides the IPC byte duplex (theia-preload.js
// declares it; theia/ipc-transport.ts is the byte relay).
//
// WS DIAL SELF-DESCRIPTION: the dial URL's hostname IS the machine's uid vhost
// (`<uid>.localhost`) — the channel names its own machine, the transport reads
// NO shared mutable pointer. A URL outside the vhost namespace names no machine
// — there is no fallback face (the TCP origin retired with P-020), so the dial
// is refused. The namespace is parsed by theia/vhost.ts's `parseVhost`, the
// SAME parser the serving face uses: one contract, one parser.
const wsTargetOf = (url: string): EdgeTarget | undefined => {
    try {
        const vhost = parseVhost(new URL(url).hostname);
        if (vhost && vhost.webviewUuid === undefined) { // the page origin's shape only (never a webview host)
            return targets.find(t => t.uid === vhost.uid);
        }
    } catch { /* not a parseable URL */ }
    return undefined; // names no machine — refused (no fallback face anymore)
};
registerIpcTransport({ getTarget: wsTargetOf, authorizationOf });

/** Open the ServerModifyWindow (menu New/Edit / list ✎): the EDIT entry
 *  is resolved from the fleet HERE (a stale row that was removed under us
 *  gets no window); the window lifecycle + context live in
 *  servers/modify-window.ts. */
function openServerModify(mode: 'add' | 'edit', name?: string): void {
    let entry: FormContext['entry'];
    if (mode === 'edit') {
        const found = targets.find(t => t.name === name);
        if (!found) {
            log(`[server-modify] edit refused: ${name ?? '(none)'} is not in the list (removed under us?)`);
            return; // no window for a stale row
        }
        entry = toPersist(found);
    }
    openServerModifyWindow(serverModifyCtx, mode, entry);
}

/** The form window's submit (add or update, per the window's mode). The page
 *  pre-checked inline; this re-runs the SAME rule set at the WRITE boundary —
 *  the file never sees an invalid entry, whatever the renderer did. On
 *  success the page closes itself; an error keeps it open for correction. */
async function formSubmit(raw: unknown): Promise<{ error?: string }> {
    const form = getModifyContext();
    if (!form) {
        return { error: 'the form window is gone' };
    }
    if (form.mode === 'add') {
        const verdict = validateMachineEntry(raw, targets);
        if ('error' in verdict) {
            log(`[server-modify] add refused: ${verdict.error}`);
            return { error: verdict.error };
        }
        const machine = verdict.machine;
        writePersist([...targets.map(toPersist), toPersist(machine)]); // same shape (no pathname:'' noise)
        targets.push(machine);
        log(`[server-modify] added ${machine.name} (${machine.host}:${machine.port}${machine.pathname}) — ${targets.length} target(s) in the config`);
        if (shellPhase === 'empty') {
            transitionToReady(machine); // the form's Add is one of the two ways out of onboarding
        } else {
            // adding to a LIVE fleet: the list grows, the session stays put
            // (a working session is never yanked out from under the user).
            pushSessionState();
            applyMenu(menuParts());
        }
        return {};
    }
    // edit: validate against the fleet WITHOUT the machine being edited (its
    // own name/address are not collisions with itself)
    const editing = form.entry!;
    const verdict = validateMachineEntry(raw, targets.filter(t => t.name !== editing.name), editing.uid);
    if ('error' in verdict) {
        log(`[server-modify] edit refused: ${verdict.error}`);
        return { error: verdict.error };
    }
    const machine = verdict.machine;
    const idx = targets.findIndex(t => t.name === editing.name);
    if (idx < 0) {
        return { error: `${editing.name} disappeared from the list (removed under us?) — reopen the form` };
    }
    targets.splice(idx, 1, machine);
    writePersist(targets.map(toPersist));
    log(`[server-modify] edited ${editing.name} → ${machine.name} (${machine.host}:${machine.port}${machine.pathname}) — ${targets.length} target(s) in the config`);
    if (current?.name === editing.name) {
        // the data planes read `current` at CALL TIME — the new address applies to
        // the next connection; the running session keeps its stream (the same
        // semantics a hand edit to the file has). A rename updates the title.
        current = machine;
        getTheiaWindow()?.setTitle(theiaWindowTitle(theiaCtx, machine));
    }
    pushSessionState();
    applyMenu(menuParts());
    return {};
}

/** The form window's remove (edit mode only). Removing the CURRENT machine
 *  keeps it served until the next switch — the edge is external, the session
 *  is alive, only the BOOKMARK is gone (the same semantics a hand edit that
 *  drops the current entry has). Removing the LAST machine returns the app
 *  to the onboarding window (see returnToOnboarding). */
function formRemove(): { error?: string } {
    const form = getModifyContext();
    if (!form || form.mode !== 'edit' || !form.entry) {
        return { error: 'remove is an edit-window action' };
    }
    const name = form.entry.name;
    const idx = targets.findIndex(t => t.name === name);
    if (idx < 0) {
        return {}; // already gone under us — nothing to do
    }
    targets.splice(idx, 1);
    writePersist(targets.map(toPersist));
    log(`[server-modify] removed ${name} — ${targets.length} target(s) left in the config`);
    if (targets.length === 0) {
        // removing the LAST machine returns the app to the ONBOARDING window —
        // zero machines is the SAME interface at boot and after (owner call
        // 2026-12-16), not a dead ready window with an empty list.
        returnToOnboarding();
        return {};
    }
    if (current?.name === name) {
        log(`[server-modify] current session (${name}) removed — applies on the next switch`);
    }
    pushSessionState();
    applyMenu(menuParts());
    return {};
}

/** The machine form's Test (R-B11): the SAME brand fetch boot and every
 *  switch use (fetchEdgeBrand, default 3 s timeout), answering "is that edge
 *  THIS pair's?". It proves NOTHING about the token (/brand is pre-auth — the
 *  real credential check is the WS 401) and never blocks Add: it is advice,
 *  not a gate. */
async function testMachine(raw: unknown): Promise<{ ok: boolean; detail: string; prescription?: string[]; keys?: Record<string, string> }> {
    const e = raw as Record<string, unknown>;
    const host = typeof e?.host === 'string' ? e.host : '';
    const port = typeof e?.port === 'number' ? e.port : 0;
    const pathname = typeof e?.pathname === 'string' ? e.pathname : '';
    if (!host || !port) {
        return { ok: false, detail: '✗ fill host and port first' };
    }
    const brand = await fetchEdgeBrand({ host, port, pathname });
    if (!brand) {
        return { ok: false, detail: '✗ unreachable' };
    }
    const resolution = resolveFrontend(ownIdentity, frontends(), brand);
    // The edge's own four keys ride along in every reply (R-7.1): the note is
    // advice, the identity block is the fact, and both come from one fetch.
    const edgeKeys = identityOfBrand(brand);
    const keys = edgeKeys ? asKeyRecord(edgeKeys) : undefined;
    if (resolution.kind === 'acquire') {
        // The form is the ONLY place the question is asked (a boot must not
        // block on a dialog); a fetch that works turns the answer into ✓.
        const fetched = await consentAndAcquire(resolution.want);
        if (fetched) {
            return { ok: true, detail: `✓ ready — fetched ${fetched.code} (deps/ecore/edgecore match)`, ...(keys ? { keys } : {}) };
        }
    }
    if (resolution.kind !== 'serve') {
        // The note carries both sides and the remedy (see brand.ts prescription):
        // a refusal that only says "mismatch" makes the user guess which build.
        // `acquire` reads differently on purpose — "this host does not ship that
        // frontend" is not "that edge is wrong".
        return { ok: false, detail: `✗ ${resolution.detail}`, prescription: resolution.prescription, ...(keys ? { keys } : {}) };
    }
    return {
        ok: true,
        detail: resolution.wide
            ? `✓ ready — wide pairing (deps/ecore/edgecore match; edge code ${String(brand.code)}, serving ${resolution.frontend.code})`
            : `✓ ready — code ${String(brand.code)}`,
        ...(keys ? { keys } : {}),
    };
}

/** R-7.1: the four keys of ONE machine, read-only. One GET /brand, no writes,
 *  no cached state — the edge is the only source of truth for its own identity,
 *  and a stale copy would be worse than none. */
async function identityMachine(raw: unknown): Promise<{ ok: boolean; keys?: Record<string, string>; detail: string }> {
    const e = raw as Record<string, unknown>;
    const host = typeof e?.host === 'string' ? e.host : '';
    const port = typeof e?.port === 'number' ? e.port : 0;
    const pathname = typeof e?.pathname === 'string' ? e.pathname : '';
    if (!host || !port) return { ok: false, detail: 'fill host and port first' };
    const brand = await fetchEdgeBrand({ host, port, pathname });
    if (!brand) return { ok: false, detail: 'unreachable' };
    const keys = identityOfBrand(brand);
    if (!keys) {
        const missing = PAIR_KEYS.filter(k => typeof brand[k] !== 'string' || brand[k] === '');
        return { ok: false, detail: `no ${missing.join('/') || 'code'} — an install tar from before the four keys` };
    }
    return { ok: true, keys: asKeyRecord(keys), detail: brand.ready ? 'ready' : 'answering, backend not up yet' };
}

/** The config watch (R-B03) — hand edits are a first-class input. Registered in
 *  BOTH phases (a hand edit that fills an empty config is one of the two ways
 *  out of onboarding — the form's Add is the other). */
function registerConfigWatch(): void {
    {
        // Hand edits to userData/backends.json are a first-class input (R-B03):
        // the same validation path, a loud reload, and — if the file went bad
        // mid-edit — the LAST VALID list stays (never an empty fleet from a
        // half-saved editor buffer).
        watchConfig(() => {
            const next = readTargets(configFile);
            if (next.fatal) {
                log(`[config] reload: ${next.fatal} — keeping last valid (${targets.length} target(s))`);
                return;
            }
            if (next.error) {
                log(next.error);
            }
            targets.splice(0, targets.length, ...next.targets);
            log(`[config] reloaded — ${targets.length} target(s)`);
            recomputeSlots(); // a machine that left the config takes its code's slot with it
            if (shellPhase === 'empty' && targets.length > 0) {
                // a hand edit filled the empty config — the same transition the
                // form's Add takes (hand edits are a first-class input).
                log('[config] onboarding: machines arrived by hand edit — transitioning');
                transitionToReady(targets[0]);
                return;
            }
            if (shellPhase === 'ready' && targets.length === 0) {
                // a hand edit emptied the fleet — the SAME return the form's
                // last-Remove takes (zero machines is one interface, however
                // the fleet got there).
                log('[config] the fleet went empty by hand edit — returning to onboarding');
                returnToOnboarding();
                return;
            }
            const sessionTarget = current;
            if (sessionTarget && !targets.some(x => x.name === sessionTarget.name)) {
                log(`[config] current session (${sessionTarget.name}) is not in the reloaded list — applies on the next switch`);
            }
            pushSessionState();
            applyMenu(menuParts());
        });
    }
}

/** The onboarding phase (R-B09): zero servers is an INTERFACE, not a failure —
 *  the LIST window alone (its empty face; the one boot default that still
 *  opens it — zero servers, the list is the only way in), no Theia window, no
 *  listen. The [servers] log line is the size evidence (CDP cannot read a
 *  BaseWindow's bounds). */
function openOnboarding(): void {
    registerConfigWatch();
    createServerListWindow(serverListCtx);
    applyMenu(menuParts()); // app + Servers (Server List shows its "No servers" line)
    log('no machines — onboarding');
}

/** The onboarding → workbench transition (R-B09): ONE path for both callers
 *  (the form's Add / a hand edit that fills the empty config). The Theia window
 *  appears here, full size straight to work — the resize dance of the single
 *  -window era retired with the list window (the two no longer share a
 *  shell). Register the interception BEFORE the mount — the IDE loads from
 *  the machine's vhost origin, and the empty phase never registers
 *  (nothing to serve). */
function transitionToReady(target: EdgeTarget): void {
    shellPhase = 'ready';
    current = target;
    registerVhostOnce();
    if (!getTheiaWindow()) {
        mountTheia(paneOf(target));
    }
    pushSessionState();
    applyMenu(menuParts());
}

/** The ready → empty return (owner call 2026-12-16, re-carried by the window
 *  split 2026-12-17: removing the LAST server — in the form window, or a
 *  hand edit that empties the file — lands in the SAME interface as first
 *  boot): the Theia window closes (its session's pipes die with it), the listen
 *  stops (nothing to serve), and the LIST window flips to its empty face.
 *  The list document and the config watch stay (the ways OUT of onboarding
 *  are unchanged: the form's Add, or a hand edit). */
function returnToOnboarding(): void {
    shellPhase = 'empty';
    current = undefined;
    if (getTheiaView()) {
        // the switch discipline: clear the page's menu half BEFORE its
        // renderer dies (clearing after the close would race a push).
        clearPageMenu(menuParts(), 'fleet empty');
    }
    closeTheiaWindow();
    applyMenu(menuParts());
    if (!getListWindow()) {
        // the onboarding face must be REACHABLE: the fleet can go empty with
        // the list window closed (a menu Edit removes the last server without
        // it — with every window closed a darwin app would sit invisible in
        // the dock). Zero servers = the list window, at boot and here.
        createServerListWindow(serverListCtx);
    }
    pushSessionState();
    log('no machines — onboarding');
}

async function bootstrap(): Promise<void> {
    registerConfigWatch();
    registerVhostOnce();
    // ONE window from the first ready frame (owner call 2026-12-17, revised
    // the same day): the Theia window only — boot is for the SESSION. The
    // SERVER LIST window is ON DEMAND (menu Open Server List / dock
    // activation). Each document keeps its own origin: the Theia pane loads
    // from the machine's vhost origin (`<uid>.localhost`, answered by the http
    // interception — the vhost only resolves under that NAME, P-012c); the
    // list, when it opens, from a LOCAL FILE over file:// (host
    // chrome — see the header: no origin collision with the artifact, no
    // shell routes in the artifact's serving path, a document that never
    // navigates).
    mountTheia(paneOf(current!)); // boot runs only in the ready phase (a target exists)
    applyMenu(menuParts()); // app + Servers; the page's half arrives on its first push
    // TEST APPARATUS (see header): the probe drives the list window's rows /
    // ✎ over CDP, but a native MENU click cannot be driven — so an env flag
    // boots WITH the list window open. A production host never sets it.
    if (process.env.THEIA_REMOTE_TEST_BOOT_LIST === '1') {
        log('TEST APPARATUS: THEIA_REMOTE_TEST_BOOT_LIST=1 — booting with the list window open');
        createServerListWindow(serverListCtx);
    }
    const autoSwitch = process.env.THEIA_REMOTE_AUTO_SWITCH;
    if (autoSwitch && getTheiaView()) {
        log(`TEST APPARATUS: THEIA_REMOTE_AUTO_SWITCH=${autoSwitch} — switching after the first load`);
        getTheiaView()!.webContents.once('did-finish-load', () => { void switchFromMenu(autoSwitch); });
    }
}

// macOS dock activation: focus the most recently used window; with EVERY
// window closed the app STAYS ALIVE on darwin (see window-all-closed) — the
// dock icon then restores the boot default: the Theia window if a session is
// served, else the list window (the onboarding face). On linux this event
// never fires (the app is already gone when its last window closed).
let lastFocusedWindow: BaseWindow | undefined;
app.on('browser-window-focus', (_e, w) => { lastFocusedWindow = w; });
app.on('activate', () => {
    const alive = lastFocusedWindow && !lastFocusedWindow.isDestroyed()
        ? lastFocusedWindow
        : (getTheiaWindow() ?? getListWindow() ?? getModifyWindow());
    if (alive) {
        revealWindow(alive);
        focusWindow(alive);
        return;
    }
    if (current) {
        mountTheia(paneOf(current));
    } else {
        createServerListWindow(serverListCtx);
    }
});
app.on('window-all-closed', () => {
    // macOS keeps a windowless app ALIVE — the menu bar + dock stay live
    // (Open Server List / New Server work from anywhere; the standard macOS
    // shape). Everywhere else (the CI/demo platform is linux) closing the
    // last window quits.
    if (process.platform !== 'darwin') {
        log('window-all-closed — quitting');
        app.quit();
        return;
    }
    log('window-all-closed — staying alive (darwin)');
});
process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
