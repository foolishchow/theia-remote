// *****************************************************************************
// host-context-menu-renderer.ts — the native context-menu bridge, page side
// (the host- family: a `__theiaHostCapabilities` face — see host-capabilities.ts).
//
// What this is: a ContextMenuRenderer that mirrors Theia's menu model into a
// host-rendered native menu (the gpui/wry desktop host's NSMenu) instead of
// the HTML/lumino menu. The seam is the single DI binding
// (bind(ContextMenuRenderer).to(BrowserContextMenuRenderer) in
// browser-menu-module.ts) — the same seam Theia's own Electron flavor rebinds
// (electron-menu-module.ts → ElectronContextMenuRenderer). Nothing else in
// Theia injects the concrete class; every consumer holds the service
// identifier, so ONE rebind swaps the strategy for the whole workbench
// (tree / editor / tab-bar / monaco-editor context menus all flow through
// ContextMenuRenderer.render).
//
// Detection (the whole point: same artifact, all three host shapes): the host
// declares its capability at document start of every navigation and keeps the
// ipc channel wry injects; we check BOTH per render —
//   window.__theiaHostCapabilities?.ctxmenu  (host spoke)
//   && typeof window.ipc?.postMessage === 'function'  (channel still there)
// No declaration (web host in a normal browser, electron) → undefined → HTML
// menu, exactly the old renderer.
//
// PRESENCE, NOT VERSION. One host serves every artifact version it can load, so
// there is no version axis: the host says what it has and the artifact reads it
// by presence. A version string would be a number the other side has to match —
// and there is nothing to match against.
//
// Wire protocol v1 (plain strings over wry ipc, mirroring trace.rs):
//   page → host : 'ctxmenu <json>'   {id, x, y, items}   open a native menu
//   page → host : 'ctxmenu-close id'                     take it down early
//   host → page : window.__theiaNativeMenuSelect('id', [i, j])   a leaf fired
//                 window.__theiaNativeMenuClosed('id')  dismissed, no leaf
// The select call lands BEFORE closed, so the session still exists to run
// the command. No ack/handshake in v1 — KNOWN SIMPLIFICATION: if the host
// never answers (capability script ran, ipc handler missing) the session
// would hang; the per-render channel check makes that window small.
//
// Execution stays page-side: unlike the Electron template (which ships
// closures over the IPC), the host receives only display data (label /
// enabled / toggled / key / children) plus opaque index paths; the runnable
// tree lives in the session. Both sides walk the same index paths because
// both trees are built by one walk.
//
// The item tree mirrors DynamicMenuWidget.createItems exactly (submenu /
// inline-group with separator wrapping / leaf enabled+toggled+accelerator;
// trailing separators trimmed per level). Monaco is covered: its context
// menu service routes through ContextMenuRenderer with EDITOR_CONTEXT_MENU.
// NOT covered in v1: input/textarea native edit menus (the Electron flavor
// solves those with a separate document listener — electron-context-menu)
// and Monaco's raw-lumino CodeAction quick-fix branch.

import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Anchor, ContextMenuAccess, ContextMenuRenderer, coordinateFromAnchor } from '@theia/core/lib/browser/context-menu-renderer';
import { ContextMatcher } from '@theia/core/lib/browser/context-key-service';
import { BrowserContextMenuRenderer } from '@theia/core/lib/browser/menu/browser-context-menu-renderer';
import { ContextMenuContext } from '@theia/core/lib/browser/menu/context-menu-context';
import { CompoundMenuNode, MenuPath } from '@theia/core/lib/common/menu/menu-types';
import { fillHostMenuItems, HostMenuItem, isLeaf, RunnableItem, trimTrailingSeparators } from './host-menu-items';
import type { HostCapabilities } from './host-capabilities';

/** The wry ipc face. Declared by the host's user script; never by us. */
declare global {
    interface Window {
        ipc?: { postMessage(message: string): void };
        // The shape lives in host-capabilities.ts: every reader carries its
        // own declaration (TS requires the duplicates to match) but all of
        // them must resolve to the same type.
        __theiaHostCapabilities?: HostCapabilities;
        __theiaNativeMenuSelect?: (id: string, path: number[]) => void;
        __theiaNativeMenuClosed?: (id: string) => void;
    }
}

/** Session: one popped native menu, from render to dismissal. */
class NativeMenuSession extends ContextMenuAccess {
    private finished = false;

    constructor(
        readonly menuId: string,
        private readonly runnables: RunnableItem[],
        private readonly onHide?: () => void,
    ) {
        // Disposing the access (e.g. the base class taking down `current`
        // when a new menu renders) ends the session and tells the host to
        // take the menu down.
        super({
            dispose: () => {
                if (!this.finished) {
                    this.postClose();
                }
                this.fireOnHide();
            },
        });
    }

    /** Host reports a leaf fired: run the command, retire the session. */
    select(path: number[]): void {
        if (this.finished) {
            return;
        }
        this.finished = true;
        const node = this.walk(this.runnables, path);
        if (isLeaf(node)) {
            node.run();
        }
        this.postClose(); // no-op in the happy path (host already dismissed)
        this.fireOnHide();
    }

    /** Host reports the menu dismissed without a leaf. */
    closed(): void {
        if (this.finished) {
            return;
        }
        this.finished = true;
        this.fireOnHide();
    }

    private walk(items: RunnableItem[], path: number[]): RunnableItem | undefined {
        const node = items[path[0]];
        if (!node || path.length === 1) {
            return node;
        }
        return node.sep ? undefined : this.walk(node.children ?? [], path.slice(1));
    }

    private postClose(): void {
        try {
            window.ipc?.postMessage(`ctxmenu-close ${this.menuId}`);
        } catch {
            /* channel gone — nothing to close */
        }
    }

    private onHideFired = false;
    private fireOnHide(): void {
        if (!this.onHideFired) {
            this.onHideFired = true;
            this.onHide?.();
        }
    }
}

@injectable()
export class HostContextMenuRenderer extends BrowserContextMenuRenderer {
    @inject(ContextMenuContext) protected readonly context: ContextMenuContext;
    private sessionSeq = 0;
    private readonly sessions = new Map<string, NativeMenuSession>();

    @postConstruct()
    protected init(): void {
        // Host → page callbacks, installed once on the renderer that is
        // actually live — the host just calls the window functions.
        window.__theiaNativeMenuSelect = (id, path) => this.onNativeSelect(id, path);
        window.__theiaNativeMenuClosed = id => this.onNativeClosed(id);
    }

    /** Both conditions re-checked every render — no latch. */
    protected get nativeAvailable(): boolean {
        return !!window.__theiaHostCapabilities?.ctxmenu
            && typeof window.ipc?.postMessage === 'function';
    }

    protected override doRender(params: {
        menuPath: MenuPath,
        menu: CompoundMenuNode,
        anchor: Anchor,
        contextMatcher: ContextMatcher,
        args?: unknown[],
        context?: HTMLElement,
        onHide?: () => void
    }): ContextMenuAccess {
        if (this.nativeAvailable) {
            return this.doRenderNative(params);
        }
        return super.doRender(params);
    }

    private doRenderNative(params: {
        menuPath: MenuPath,
        menu: CompoundMenuNode,
        anchor: Anchor,
        contextMatcher: ContextMatcher,
        args?: unknown[],
        context?: HTMLElement,
        onHide?: () => void
    }): ContextMenuAccess {
        const { x, y } = coordinateFromAnchor(params.anchor);
        const menuId = `m${++this.sessionSeq}`;
        const items: HostMenuItem[] = [];
        const runnables: RunnableItem[] = [];
        fillHostMenuItems(params.menuPath, params.menu, params.contextMatcher, params.args ?? [], params.context, items, runnables);
        // Per-level trailing-separator trim (updateSubMenus does the same).
        trimTrailingSeparators(items, runnables);
        const session = new NativeMenuSession(menuId, runnables, params.onHide);
        this.sessions.set(menuId, session);
        window.ipc!.postMessage(`ctxmenu ${JSON.stringify({ id: menuId, x, y, items })}`);
        return session;
    }

    private onNativeSelect(id: string, path: number[]): void {
        this.sessions.get(id)?.select(path);
    }

    private onNativeClosed(id: string): void {
        const session = this.sessions.get(id);
        if (session) {
            session.closed();
            this.sessions.delete(id);
        }
        // Electron-flavour parity: the native menu consumed the keyup while
        // popped, so the page's alt-pressed state is stale — reset it or the
        // NEXT html menu (host gone / channel lost) would reveal alt labels.
        this.context.resetAltPressed();
    }
}
