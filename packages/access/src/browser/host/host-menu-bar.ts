// *****************************************************************************
// host-menu-bar.ts — the application menu bar, page side.
//
// What this is: the twin of host-context-menu-renderer.ts, one layer up.
// That file hijacks `ContextMenuRenderer` (a transient popup); this one
// hijacks `BrowserMenuBarContribution` — the contribution whose `appendMenu`
// is what puts the DOM menu bar into the shell's top panel:
//
//     browser-menu-module.ts:28-29
//       bind(BrowserMenuBarContribution).toSelf().inSingletonScope()
//       bind(FrontendApplicationContribution).toService(BrowserMenuBarContribution)
//
// One rebind (host-adaptation-module.ts) therefore decides whether the workbench
// has a DOM menu bar at all. That matters beyond looks: Theia hides that bar
// when `environment.electron.is()` (`browser-menu-plugin.js:389-397`), which
// is exactly why this host used to strip `Electron/` from the UA to get a
// title bar back. With the bar hijacked the question disappears — no widget,
// nothing to hide, no UA surgery.
//
// Detection is the ctxmenu rule, re-checked on every push (no latch):
//   window.__theiaHostCapabilities?.menubar === 'v1' && window.ipc.postMessage
// Absent → `super.appendMenu(shell)`, i.e. the DOM menu bar, byte-identical to
// the artifact's default. Same artifact, three host shapes.
//
// Wire v1 (same channel as ctxmenu — one host IPC face, two subjects):
//   page → host : 'menubar <json>'   {v:1, rev, items}  the whole top-level menu
//   host → page : window.__theiaMenuBarSelect('id')      a leaf fired
// Differences from ctxmenu, and why:
//   * ADDRESSING BY ID, not index path. The bar is persistent and rebuilt on
//     every model change, so a positional path captured at push time can
//     address a different item after the next push. The command id is stable.
//   * PUSH, not session. There is no "open" and no "close": the host owns the
//     menu's lifetime, the page owns its contents.
//   * The host CLEARS on navigation (host-driven) and the page rebuilds on the
//     next push — the page is dead by then, so clearing cannot be page-side.
//
// Execution stays page-side, like ctxmenu: the host gets display data only.
// *****************************************************************************

import { inject, injectable } from '@theia/core/shared/inversify';
import { ApplicationShell } from '@theia/core/lib/browser/shell';
import { ContextKeyService } from '@theia/core/lib/browser/context-key-service';
import { KeybindingRegistry } from '@theia/core/lib/browser/keybinding';
import { FrontendApplication } from '@theia/core/lib/browser/frontend-application';
import { BrowserMenuBarContribution } from '@theia/core/lib/browser/menu/browser-menu-plugin';
import { MenuModelRegistry } from '@theia/core/lib/common/menu/menu-model-registry';
import { MAIN_MENU_BAR } from '@theia/core/lib/common/menu/menu-types';
import type { HostCapabilities } from './host-capabilities';
import { fillHostMenuItems, HostMenuItem, isLeaf, RunnableItem, trimTrailingSeparators } from './host-menu-items';

/** Same wire version as the capability string — one constant, no guessing. */
const WIRE_VERSION = 1;

/** Debounce window. Theia's own ElectronMainMenuFactory uses 100ms
 *  (`electron-main-menu-factory.js:45`) — menu models change in bursts (plugin
 *  activation, preference reads), and every rebuild is a full native menu
 *  replacement. */
const PUSH_DEBOUNCE_MS = 100;

/** The wry ipc face — declared by the host, never by us. */
declare global {
    interface Window {
        ipc?: { postMessage(message: string): void };
        // The shape lives in host-capabilities.ts (declarations stay per-file
        // on purpose — see that file's header).
        __theiaHostCapabilities?: HostCapabilities;
        /** Host → page: a native menu bar leaf fired. */
        __theiaMenuBarSelect?: (id: string) => void;
    }
}

@injectable()
export class HostMenuBarContribution extends BrowserMenuBarContribution {
    @inject(MenuModelRegistry) protected readonly menuProvider: MenuModelRegistry;
    @inject(ContextKeyService) protected readonly contextKeyService: ContextKeyService;
    @inject(KeybindingRegistry) protected readonly keybindingRegistry: KeybindingRegistry;

    private revision = 0;
    /** Last payload sent. The menu model fires on things that do not change the
     *  rendered menu (a plugin activating, a keybinding re-scan), and every
     *  push is a full native menu replacement — measured at one push every 6s
     *  for a model that had not changed a single item. Compare, do not resend. */
    private lastPayload: string | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    /** id → runnable. Rebuilt with every push, never sent anywhere. */
    private readonly byId = new Map<string, () => void>();

    override onStart(app: FrontendApplication): void {
        super.onStart(app);
    }

    /** Both conditions re-checked every push — no latch. */
    protected get nativeAvailable(): boolean {
        return window.__theiaHostCapabilities?.menubar === 'v1'
            && typeof window.ipc?.postMessage === 'function';
    }

    protected override appendMenu(shell: ApplicationShell): void {
        if (!this.nativeAvailable) {
            // No capability: the artifact's own behaviour, unchanged.
            super.appendMenu(shell);
            return;
        }
        // The host draws the menu. The logo stays: with the menu bar gone it is
        // the only thing left in the top panel, and an empty panel collapses.
        shell.addWidget(this.createLogo(), { area: 'top' });
        window.__theiaMenuBarSelect = id => this.onSelect(id);
        this.menuProvider.onDidChange(() => this.schedule());
        this.keybindingRegistry.onKeybindingsChanged(() => this.schedule());
        this.push(); // first paint: no debounce, the bar must not be empty
    }

    private schedule(): void {
        if (this.timer !== undefined) {
            clearTimeout(this.timer);
        }
        this.timer = setTimeout(() => this.push(), PUSH_DEBOUNCE_MS);
    }

    /** Serialize the menu model and hand it to the host. */
    private push(): void {
        this.timer = undefined;
        if (!this.nativeAvailable) {
            return; // channel lost mid-session: stop pushing, keep the last menu
        }
        const model = this.menuProvider.getMenu(MAIN_MENU_BAR);
        if (!model) {
            return;
        }
        const items: HostMenuItem[] = [];
        const runnables: RunnableItem[] = [];
        fillHostMenuItems(MAIN_MENU_BAR, model, this.contextKeyService, [], undefined, items, runnables);
        trimTrailingSeparators(items, runnables);
        this.byId.clear();
        this.index(items, runnables);
        const payload = JSON.stringify(items);
        if (payload === this.lastPayload) {
            return; // same menu: the host already has it
        }
        this.lastPayload = payload;
        this.revision += 1;
        window.ipc?.postMessage(`menubar ${JSON.stringify({ v: WIRE_VERSION, rev: this.revision, items })}`);
    }

    /** Walk the two parallel trees together, recording id → run. */
    private index(items: HostMenuItem[], runnables: RunnableItem[]): void {
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const runnable = runnables[i];
            if (!isLeaf(runnable)) {
                continue;
            }
            if (item.id) {
                this.byId.set(item.id, runnable.run);
            }
            if (item.children && runnable.children) {
                this.index(item.children, runnable.children);
            }
        }
    }

    /** Host reports a leaf fired. */
    private onSelect(id: string): void {
        const run = this.byId.get(id);
        if (!run) {
            // A stale id (menu rebuilt between push and click). Do nothing:
            // guessing a replacement command would be worse than no-op.
            return;
        }
        run();
        // Toggles move the model; the event may or may not fire depending on
        // the command, so re-push unconditionally (debounced, so bursts of
        // clicks coalesce).
        this.schedule();
    }
}
