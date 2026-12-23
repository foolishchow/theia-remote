// *****************************************************************************
// explorer-outline.ts — make the Explorer what VS Code's Explorer is: a
// container of SECTIONS, with the Outline as the third one.
//
// Why this face exists (owner call 2026-12-17): the outline sat in the RIGHT
// panel, because stock `OutlineViewContribution` asks for
// `defaultWidgetOptions: { area: 'right', rank: 500 }` and its
// `initializeLayout()` calls `openView()` at startup. The left column therefore
// carried the file tree alone while the right column carried an outline of a
// file nobody had opened. The owner wants the outline UNDER the file tree.
//
// This is composition, not a hack: @theia/navigator's Explorer is already a
// `ViewContainer` (`explorer-view-container`) that composes two widgets as
// collapsible sections — the file tree (`order: 1`, `canHide: false`) and OPEN
// EDITORS (`order: 0`, `initiallyCollapsed: true`). Adding a third
// `addWidget(outline, { order: 2, ... })` is the same call the stock factory
// makes; the sections, their collapse state, the drag handle and the
// visibility commands all come for free.
//
// What it takes is two REBINDS, and both target a CONCRETE, single-bound class:
//
//   1. `NavigatorWidgetFactory` → `ExplorerOutlineWidgetFactory`.
//      @theia/navigator binds `bind(NavigatorWidgetFactory).toSelf()
//      .inSingletonScope()` plus `bind(WidgetFactory)
//      .toService(NavigatorWidgetFactory)` — so overriding the class alone
//      swaps the one factory registered under the id `explorer-view-container`
//      (`WidgetManager` keys its factory map by `id`, last binding wins, and
//      this module loads after the stock ones).
//   2. `OutlineViewContribution` → `ExplorerOutlineContribution`.
//      `bindViewContribution` binds the class to Self plus the contribution
//      identifiers, so overriding the class reaches all of them.
//
// NEVER rebind a MULTI-bound identifier here (`WidgetFactory`,
// `FrontendApplicationContribution`): `rebind` = unbind-all + bind-one, so
// `rebind(WidgetFactory)` would wipe every other widget factory in the app.
//
// What the second rebind must kill: stock `initializeLayout()` calls
// `openView()`, and `openView()` docks the widget into `area: 'right'`
// whenever `shell.getTabBarFor(widget)` is undefined — which is ALWAYS true for
// a widget held as a container SECTION (sections have no tab bar). So the stock
// toggle command would yank the outline out of the Explorer on the first press,
// and startup would dock a second copy on the right. Overridden: no auto-open
// at startup, and the toggle REVEALS the section
// (`ViewContainer.revealWidget`) instead of re-docking it.
//
// Ownership note: this is a LAYOUT preference, not a host experience — it is
// not gated on `__theiaHostCapabilities`, so it applies to every host shape
// (web / electron / gpui). It ships from this package because the artifact has
// no frontend code directory of its own (owner call 2026-12-17); the other
// candidate home would be a new `packages/theia/src/`.
//
// KNOWN one-time issue on UPGRADE: a layout saved by a build that predates this
// face still has the outline docked in the right panel. The restore then
// re-parents the very widget the container just mounted, which leaves an empty
// section behind. It is NOT repaired here on purpose — Theia's migration hook
// (`ApplicationShellLayoutMigration`) only runs for versions ABOVE the stored
// one (bumping that const means patching @theia/core), and a `StorageService`
// reset from a contribution's `initialize()` (the one hook that runs before the
// restore) was measured to HANG the page in every Electron window opened after
// the first one (probe E7 + G5.1 red, 2026-12-17). One-time workaround for an
// existing profile: close the right-panel Outline tab once, or clear the site
// data (`theia:*:layout`) — the default layout is then built with the outline
// already in its new home.
// *****************************************************************************

import { injectable } from '@theia/core/shared/inversify';
import { ViewContainer } from '@theia/core/lib/browser/view-container';
import { OpenViewArguments } from '@theia/core/lib/browser/shell/view-contribution';
import { FrontendApplication } from '@theia/core/lib/browser/frontend-application';
import {
    OutlineViewContribution,
    OUTLINE_WIDGET_FACTORY_ID
} from '@theia/outline-view/lib/browser/outline-view-contribution';
import { OutlineViewWidget } from '@theia/outline-view/lib/browser/outline-view-widget';
import {
    EXPLORER_VIEW_CONTAINER_ID,
    NavigatorWidgetFactory
} from '@theia/navigator/lib/browser/navigator-widget-factory';

/**
 * Section options. Order mirrors VS Code: OPEN EDITORS (0) / file tree (1) /
 * OUTLINE (2). Collapsed at first run for the same reason OPEN EDITORS is: the
 * file tree is what an Explorer is for, the outline is the thing you scroll down
 * to. The collapse state is a widget option, not a preference — Theia persists
 * the user's own toggle in the layout state afterwards.
 */
const EXPLORER_OUTLINE_SECTION: ViewContainer.Factory.WidgetOptions = {
    order: 2,
    weight: 20,
    canHide: true,
    initiallyCollapsed: true,
    // Same reason as the file tree: a section that can be dragged to another
    // container would leave the Explorer holding an orphan.
    disableDraggingToOtherContainers: true
};

@injectable()
export class ExplorerOutlineWidgetFactory extends NavigatorWidgetFactory {

    override async createWidget(): Promise<ViewContainer> {
        const container = await super.createWidget();
        const outline = await this.widgetManager.getOrCreateWidget(OUTLINE_WIDGET_FACTORY_ID);
        container.addWidget(outline, EXPLORER_OUTLINE_SECTION);
        return container;
    }
}

/**
 * The outline contribution with the two right-panel behaviours removed:
 * startup auto-open (the section is created with the Explorer instead) and
 * `openView()`'s re-dock (the section is revealed in place).
 */
@injectable()
export class ExplorerOutlineContribution extends OutlineViewContribution {

    override async initializeLayout(_app: FrontendApplication): Promise<void> {
        // Intentionally empty: the outline is a section of the Explorer, which
        // the shell restores (or creates) on its own. Stock behaviour here is
        // `await this.openView()`, i.e. a second copy docked on the right.
    }

    override async openView(_args: Partial<OpenViewArguments> = {}): Promise<OutlineViewWidget> {
        const widget = await this.widgetManager.getOrCreateWidget<OutlineViewWidget>(OUTLINE_WIDGET_FACTORY_ID);
        const container = this.shell.getWidgetById(EXPLORER_VIEW_CONTAINER_ID);
        if (container instanceof ViewContainer) {
            // Expands the section if collapsed, scrolls it into view if not.
            container.revealWidget(OUTLINE_WIDGET_FACTORY_ID);
        }
        return widget;
    }
}
