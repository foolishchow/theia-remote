// *****************************************************************************
// host-menu-items.ts — one walk of Theia's menu model, two host bridges.
//
// Why this file exists: the artifact ships TWO menu surfaces to the host —
//   ctxmenu  (host-context-menu-renderer.ts) — transient popups, per open
//   menubar  (host-menu-bar.ts)                 — the persistent app menu
// Both must show exactly what the DOM menus show, because the same artifact
// also runs under hosts that declare neither capability and get the HTML
// menus. Two independent walks would drift the first time Theia changes a
// separator rule; one walk cannot. The reference implementation this mirrors
// is `DynamicMenuWidget.createItems` (Theia's own DOM context menu) — the
// walk below is a transcription of it, with two additions:
//   * `id` on leaves — the menubar addresses commands by id (its menu is
//     persistent and gets rebuilt on every model change, so positional paths
//     would go stale); ctxmenu keeps using index paths into the parallel
//     runnable tree, which are valid for exactly one popup session.
//   * the runnable twin — the display tree is what crosses the wire, the
//     runnable tree never leaves the page (execution stays page-side, as the
//     protocol requires: the host receives display data only).
//
// NOT covered here (v1): Monaco's raw-lumino CodeAction branch and the
// input/textarea native edit menus — see the ctxmenu header.

import { ContextMatcher } from '@theia/core/lib/browser/context-key-service';
import { AcceleratorSource } from '@theia/core/lib/browser/menu/action-menu-node';
import { CommandMenu, CompoundMenuNode, MenuPath, RenderedMenuNode } from '@theia/core/lib/common/menu/menu-types';

/** One entry of a serialized menu, as the host receives it. */
export interface HostMenuItem {
    /** separator item (no label/action) */
    sep?: boolean;
    label?: string;
    /** command id (leaves only) — the menubar's addressing key */
    id?: string;
    enabled?: boolean;
    /** checkbox/radio rendering hint */
    toggled?: boolean;
    /** keybinding hints for display (formatted accelerator strings) */
    key?: string[];
    children?: HostMenuItem[];
}

/**
 * The page-side runnable tree, parallel to HostMenuItem: same shape, but the
 * leaves carry closures and the submenus carry their own runnable children —
 * an index path into HostMenuItem[] walks the identical path here.
 */
export type RunnableItem = { sep: true } | {
    sep: false;
    /** leaf command (submenu nodes get the no-op) */
    run: () => void;
    /** submenu children (parallel to HostMenuItem.children) */
    children?: RunnableItem[];
};

/** The leaf half of RunnableItem. Spelled out because this package compiles
 *  without `strictNullChecks`: `if (x && !x.sep)` does not narrow the union
 *  there, and every reader ends up casting. One guard instead. */
export type LeafItem = { sep: false; run: () => void; children?: RunnableItem[] };

export function isLeaf(item: RunnableItem | undefined): item is LeafItem {
    return !!item && !item.sep;
}

/** Drop trailing separators: a group that ends a menu must not leave a rule. */
export function trimTrailingSeparators(items: HostMenuItem[], runnables: RunnableItem[]): void {
    while (items.length > 0 && items[items.length - 1].sep) {
        items.pop();
        runnables.pop();
    }
}

/**
 * Mirror of DynamicMenuWidget.createItems — same walk, same separator rules,
 * but building two parallel trees: the display tree for the host and the
 * runnable tree for page-side execution.
 */
export function fillHostMenuItems(
    parentPath: MenuPath,
    menu: CompoundMenuNode,
    contextMatcher: ContextMatcher,
    args: unknown[],
    context: HTMLElement | undefined,
    items: HostMenuItem[],
    runnables: RunnableItem[],
): void {
    for (const node of menu.children) {
        const nodePath = node.effectiveMenuPath || [...parentPath, node.id];
        if (!node.isVisible(nodePath, contextMatcher, context, ...args)) {
            continue;
        }
        if (CompoundMenuNode.is(node)) {
            if (RenderedMenuNode.is(node)) {
                const subItems: HostMenuItem[] = [];
                const subRunnables: RunnableItem[] = [];
                fillHostMenuItems(nodePath, node, contextMatcher, args, context, subItems, subRunnables);
                trimTrailingSeparators(subItems, subRunnables);
                if (subItems.length > 0) {
                    items.push({ label: node.label, children: subItems });
                    runnables.push({ sep: false, run: () => { /* submenu — never a leaf */ }, children: subRunnables });
                }
            } else if (node.id !== 'inline') {
                const groupItems: HostMenuItem[] = [];
                const groupRunnables: RunnableItem[] = [];
                fillHostMenuItems(nodePath, node, contextMatcher, args, context, groupItems, groupRunnables);
                if (groupItems.length > 0) {
                    // Leading separator only if the previous item isn't
                    // already one — INCLUDING at the start of an empty
                    // menu (createItems parity: `undefined !== 'separator'`).
                    if (!items[items.length - 1]?.sep) {
                        items.push({ sep: true });
                        runnables.push({ sep: true });
                    }
                    items.push(...groupItems);
                    runnables.push(...groupRunnables);
                    items.push({ sep: true });
                    runnables.push({ sep: true });
                }
            }
        } else if (CommandMenu.is(node)) {
            const enabled = node.isEnabled(nodePath, ...args);
            const toggled = node.isToggled ? !!node.isToggled(nodePath, ...args) : false;
            // 'physical' is not a preference: these strings leave the page and
            // become NATIVE menu accelerators on the host side (Electron matches
            // physical key codes against the OS layout). 1.78 turned the form
            // into a required second argument defaulting to 'logical'; a
            // single-arg call still compiles and still returns strings, so the
            // drift would be silent — on a non-US layout the menu would simply
            // stop matching the key the user presses.
            const key = AcceleratorSource.is(node) ? node.getAccelerator(context, 'physical') : [];
            items.push({ label: node.label, id: node.id, enabled, toggled, key: key.length ? key : undefined });
            runnables.push({
                sep: false,
                run: () => {
                    // createItems parity: restore focus to the previously
                    // focused element before executing, so focus-dependent
                    // commands (clipboard) target the right element.
                    const previous = document.activeElement;
                    if (previous instanceof HTMLElement) {
                        previous.focus({ preventScroll: true });
                    }
                    node.run(nodePath, ...args);
                },
            });
        }
    }
}
