// *****************************************************************************
// host-adaptation-module.ts — assembly for the WHOLE host-adaptation family
// (the `__theiaHostCapabilities` faces; the channel shape lives in
// host-capabilities.ts). One module, not one per face, because the faces share
// one channel, one discipline (undeclared = stock — the per-host branch lives
// INSIDE each adapter, never here) and exactly one consumer: every host shape
// loads the SAME artifact, so per-face modules buy nothing at load time.
//
// Three assembly kinds, stated once each:
//
//   SEAM REBINDS — a stock Theia component exists; rebind redirects every
//   consumer (they hold the identifier, nobody injects the concrete class):
//     ContextMenuRenderer        → HostContextMenuRenderer    (ctxmenu face)
//     BrowserMenuBarContribution → HostMenuBarContribution   (menubar face)
//       Theia binds this contribution twice (toSelf + toService), so rebinding
//       the class also redirects the contribution provider — one rebind and
//       no DOM menu bar is ever added to the shell.
//     DefaultWindowService       → HostWindowService          (windows face)
//       The odd one: the WindowService INTERFACE binding is a toService
//       redirect to this concrete class, so the CONCRETE class is the rebind
//       handle — swapping it redirects both the service consumers and the
//       contribution lifecycle (onStart → unload listeners) onto the same
//       singleton.
//
//   PLAIN CONTRIBUTION BINDS — no stock seam (no Theia component owns "the
//   host wants this theme" / "this window has no title bar"): the faces bind
//   into the FrontendApplicationContribution multi-binding and hook the
//   lifecycle (host-appearance / host-window-drag).
//
//   `isBound` guard (same idiom as transport/connection-source-module.ts):
//   `rebind` (= unbind + bind) throws "Could not unbind" when there is
//   nothing to unbind; branch so the module also works in a standalone
//   container. Core modules load BEFORE extension frontend modules, so in the
//   build the stock bindings already exist when this runs.
// *****************************************************************************

import { ContainerModule } from '@theia/core/shared/inversify';
import { ContextMenuRenderer } from '@theia/core/lib/browser/context-menu-renderer';
import { BrowserMenuBarContribution } from '@theia/core/lib/browser/menu/browser-menu-plugin';
import { DefaultWindowService } from '@theia/core/lib/browser/window/default-window-service';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { PreferenceContribution } from '@theia/core/lib/common/preferences/preference-schema';
import { HostContextMenuRenderer } from './host-context-menu-renderer';
import { HostMenuBarContribution } from './host-menu-bar';
import { HostWindowService } from './host-window-service';
import { HostAppearanceContribution, HostAppearanceSchema } from './host-appearance';
import { HostWindowDragContribution } from './host-window-drag';
import { NavigatorWidgetFactory } from '@theia/navigator/lib/browser/navigator-widget-factory';
import { OutlineViewContribution } from '@theia/outline-view/lib/browser/outline-view-contribution';
import { ExplorerOutlineContribution, ExplorerOutlineWidgetFactory } from './explorer-outline';
import { HostTitleBarContribution, HostTitleContribution, HostTitleSchema, HostWindowTitleService } from './title-bar';
import { WindowTitleContribution, WindowTitleService } from '@theia/core/lib/browser/window/window-title-service';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    // seam 1: the ctxmenu face
    if (isBound(ContextMenuRenderer)) {
        rebind(ContextMenuRenderer).to(HostContextMenuRenderer).inSingletonScope();
    } else {
        bind(ContextMenuRenderer).to(HostContextMenuRenderer).inSingletonScope();
    }
    // seam 2: the menubar face
    if (isBound(BrowserMenuBarContribution)) {
        rebind(BrowserMenuBarContribution).to(HostMenuBarContribution).inSingletonScope();
    } else {
        bind(BrowserMenuBarContribution).to(HostMenuBarContribution).inSingletonScope();
    }
    // seam 3: the windows face (concrete-class handle — see header)
    if (isBound(DefaultWindowService)) {
        rebind(DefaultWindowService).to(HostWindowService).inSingletonScope();
    } else {
        bind(DefaultWindowService).to(HostWindowService).inSingletonScope();
    }
    // The fourth appearance key's schema, bound as a CONSTANT on purpose:
    // PreferenceSchemaService collects PreferenceContributions in its own
    // constructor, so a schema holder that injected PreferenceService would
    // close a construction cycle and overflow the stack (measured). A constant
    // has no constructor and no injections — cycle-proof by shape.
    bind(PreferenceContribution).toConstantValue({ schema: HostAppearanceSchema });
    // faces with no stock seam: plain contribution binds
    bind(HostAppearanceContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(HostAppearanceContribution);
    bind(HostWindowDragContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(HostWindowDragContribution);
    // layout (not a host face — see explorer-outline.ts header): the outline
    // becomes the Explorer container's third section instead of a right-panel
    // view, and the top strip gets a centred title back (title-bar.ts).
    //
    // Both overrides target a CONCRETE, single-bound class on purpose:
    // `rebind` = unbind-ALL + bind-one, so `rebind(WidgetFactory)` or
    // `rebind(FrontendApplicationContribution)` would wipe every other
    // contribution of that kind. Overriding the class keeps the stock
    // `toService(...)` bindings intact and simply resolves them to the
    // subclass.
    if (isBound(NavigatorWidgetFactory)) {
        rebind(NavigatorWidgetFactory).to(ExplorerOutlineWidgetFactory).inSingletonScope();
    } else {
        bind(NavigatorWidgetFactory).to(ExplorerOutlineWidgetFactory).inSingletonScope();
    }
    if (isBound(OutlineViewContribution)) {
        rebind(OutlineViewContribution).to(ExplorerOutlineContribution).inSingletonScope();
    } else {
        bind(OutlineViewContribution).to(ExplorerOutlineContribution).inSingletonScope();
    }
    bind(HostTitleBarContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(HostTitleBarContribution);
    // The title face needs `init()` (stock never calls it — title-bar.ts
    // header), which is `protected` in @theia/core; the subclass widens it.
    // Single-bound, so `rebind` here is safe (see the note above).
    // The declared machine label (`title: {version:1,label}`) is prefixed to the
    // composed window title — a contribution, not a template part (see
    // title-bar.ts). Undeclared hosts keep Theia's own title byte-for-byte.
    bind(HostTitleContribution).toSelf().inSingletonScope();
    bind(WindowTitleContribution).toService(HostTitleContribution);
    // `window.titleMachineName` — a schema constant (same reason as the
    // appearance schema: a holder that injected PreferenceService would close a
    // construction cycle).
    bind(PreferenceContribution).toConstantValue({ schema: HostTitleSchema });
    bind(HostWindowTitleService).toSelf().inSingletonScope();
    if (isBound(WindowTitleService)) {
        rebind(WindowTitleService).toService(HostWindowTitleService);
    } else {
        bind(WindowTitleService).toService(HostWindowTitleService);
    }
});
