// *****************************************************************************
// title-bar.ts — put a TITLE back into the frameless window's top strip.
//
// Why this face exists (owner call 2026-12-17): a host may run its window
// frameless (Electron `titleBarStyle: 'hiddenInset'` in packages/electron,
// owner call 2026-12-16) and then nothing puts a title back. `host-menu-bar.ts`
// deliberately keeps the DOM menu bar out of `#theia-top-panel` (the menu is
// native), and Theia's own centred title widget lives in the
// `@theia/electron` custom-title-bar path — which this artifact does not ship
// (there is no `electronTheiaCore` preload bridge, and on macOS that path is
// dead anyway: `setMenu()` only builds a custom title bar `if (!isOSX)`).
// Result: a 32px themed strip whose only content is a 32x18 empty logo box —
// a title bar that shows nothing.
//
// Text source = `WindowTitleService.title`, i.e. Theia's OWN title pipeline
// (the `window.title` preference template — on macOS the stock default is
// `${activeEditorShort}${separator}${rootName}` — plus the dirty mark, which
// `WindowTitleUpdater` feeds on every main-area change).
//
// WHICH MACHINE rides the §10 channel, not a host→page call: the host knows one
// machine per WINDOW, and the capability block is injected at document start of
// every navigation — so `title: { version: 1, label }` is exactly as static as
// the window is. `HostTitleContribution` (a `WindowTitleContribution`) prefixes
// that label to the composed title; undeclared = the template text alone, which
// is what web / gpui get. The host's own window caption (`RemoteCode — machine-a
// (host:port)`) stays as it is — it is the OS-level string and is invisible on a
// frameless window, and it also carries the address, which is too long to sit in
// the middle of the strip.
//
// The user can therefore change the REST of the title with the stock
// `window.title` preference (`${activeEditorShort}`, `${rootName}`, `${appName}`,
// `${dirty}`, …) — the label is added by this face, not by the template.
//
// The one thing this face must do that stock does not: CALL `init()`. In
// @theia/core 1.76 nothing ever calls `WindowTitleService.init()` (re-checked
// on 1.78: still nothing — grepped the
// whole published tree: the only occurrence is the definition), and without it
// `titleTemplate` stays undefined so `updateTitle()` short-circuits to
// `_title = ''` — the service is effectively dead in a non-@theia/electron
// bundle. `init()` is therefore ours to call, once, after the preference
// service is ready (`window.title` / `window.titleSeparator` are registered in
// core's schema, so `init()` has real defaults to read).
//
// Not done here, on purpose:
//   - no window controls (minimize / maximize / close). macOS keeps its traffic
//     lights; this face is a title, not a window-chrome replacement.
//   - no drag region of its own: `host-window-drag.ts` owns the panel's
//     `-webkit-app-region: drag`, and this widget sets `pointer-events: none`
//     so it never becomes a no-drag island inside it.
//   - no DOM menu bar: that is `host-menu-bar.ts`'s negative space.
//
// Layout discipline: absolutely centred on the panel when the middle of the
// strip is free, and INLINE after the left-hand content when it is not (a host
// that keeps the DOM menu bar in this strip) — the two modes Theia's own
// `CustomTitleWidget` implements, for the same reason. Hidden
// (`visibility: hidden`) rather than ellipsised when even that would not fit.
// *****************************************************************************

import { inject, injectable } from '@theia/core/shared/inversify';
import { Widget } from '@theia/core/shared/@lumino/widgets';
import { FrontendApplication } from '@theia/core/lib/browser/frontend-application';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { WindowTitleService, WindowTitleContribution } from '@theia/core/lib/browser/window/window-title-service';
import { PreferenceService } from '@theia/core/lib/common/preferences/preference-service';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';

export const HOST_TITLE_ID = 'theia-host-title';

/**
 * Share of the strip the title may take before it hides itself. The stock
 * custom title bar reserves fixed pixel gutters for the menu and the window
 * controls; this strip has neither, so a ratio is the honest rule.
 */
const MAX_WIDTH_RATIO = 0.7;

const HOST_TITLE_STYLE = `
#${HOST_TITLE_ID} {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    line-height: var(--theia-private-menubar-height, 32px);
    font-size: 12px;
    color: var(--theia-titleBar-activeForeground);
    white-space: nowrap;
    pointer-events: none;
    -webkit-app-region: drag;
}
#${HOST_TITLE_ID}.hidden {
    visibility: hidden;
}
/* Fallback: something already occupies the middle (a host that keeps the DOM
   menu bar in this strip). Sit inline after it, like Theia's own custom title
   bar does when it cannot centre. */
#${HOST_TITLE_ID}.inline {
    position: relative;
    left: auto;
    transform: none;
    margin-left: 8px;
}
`;

/**
 * `WindowTitleService` with `init()` widened from `protected` to public.
 *
 * Why a subclass instead of just calling it: the method IS protected in
 * @theia/core, and stock never calls it (see the header) — so the only caller
 * that can start the title pipeline is the title face itself, which has no
 * business living in the core package. Rebinding this class (single-bound, so a
 * plain `rebind` is safe) keeps every other consumer — `WindowTitleUpdater`,
 * `enhanceTitle` contributions — on the same instance and the same pipeline.
 */
@injectable()
export class HostWindowTitleService extends WindowTitleService {

    override init(): void {
        super.init();
    }
}

/**
 * The §10 `title` face as the artifact reads it: `{ version: 1, label }`.
 * Read on every call, never latched (the family's rule — the host may re-run the
 * declaration block).
 */
function declaredTitleLabel(): string | undefined {
    const capabilities = (window as unknown as {
        __theiaHostCapabilities?: { title?: { version?: number; label?: unknown } };
    }).__theiaHostCapabilities;
    const title = capabilities?.title;
    if (!title || title.version !== 1 || typeof title.label !== 'string' || title.label.length === 0) {
        return undefined;
    }
    return title.label;
}

export const TITLE_MACHINE_KEY = 'window.titleMachineName';
export const TITLE_SEPARATOR_KEY = 'window.titleSeparator';

/** Where the machine label sits by default: in front, stock `window.title` behind. */
export const DEFAULT_TITLE_MACHINE = '${title}${separator}${machineName}';

/**
 * The one preference this face adds. Registered as a plain schema constant (the
 * same shape as the appearance face's schema): no injected service, so it cannot
 * close a construction cycle with `PreferenceService`.
 */
export const HostTitleSchema: PreferenceSchema = {
    properties: {
        [TITLE_MACHINE_KEY]: {
            type: 'string',
            default: DEFAULT_TITLE_MACHINE,
            markdownDescription: 'How the machine name joins the window title. `${title}` = the title `window.title` composed, `${machineName}` = the machine this window shows (declared by the host), `${separator}` = `window.titleSeparator`. Empty string = do not show the machine name. Hosts that declare no machine leave the title untouched whatever this says.',
        },
    },
};

/**
 * Puts the host-declared machine label into the window title using the
 * `window.titleMachineName` template — `machine-a - hello.ts - ws`.
 *
 * A contribution rather than a `${machineName}` part inside `window.title`: the
 * label must be present in the DEFAULT, and overriding @theia/core's default for
 * a stock key is order-dependent (see the header). The part is also published
 * (`machineName` in `titleParts`), so a user who wants everything in one template
 * can still write `${machineName}` into `window.title` — the `includes` guard
 * below then keeps this stage from adding a second copy.
 *
 * Undeclared label → returns the composed title unchanged, byte for byte.
 */
@injectable()
export class HostTitleContribution implements WindowTitleContribution {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    enhanceTitle(title: string, _parts: Map<string, string | undefined>): string {
        const label = declaredTitleLabel();
        if (!label || title.includes(label)) {
            return title;
        }
        // `''` = the user turned the machine name off; `??` only covers a
        // schema-less container (a test harness), never a missing default.
        const template = this.preferences.get<string>(TITLE_MACHINE_KEY) ?? DEFAULT_TITLE_MACHINE;
        if (template.length === 0) {
            return title;
        }
        const separator = this.preferences.get<string>(TITLE_SEPARATOR_KEY) ?? ' - ';
        // `split/join`, not `replace`: a repeated placeholder must all go, and
        // `$` in a replacement string would otherwise be read as `$&`-style
        // syntax. Unknown placeholders stay literal (stock `window.title`
        // behaves the same way).
        const composed = template
            .split('${title}').join(title)
            .split('${machineName}').join(label)
            .split('${separator}').join(separator);
        if (separator.length === 0) {
            return composed;
        }
        // Stock `window.title` drops empty segments before joining (`title
        // .split('${separator}').filter(...)`), so an empty `${title}` — no
        // editor open — must not leave `machine-a - ` dangling.
        return composed.split(separator).filter(part => part.trim().length > 0).join(separator);
    }
}

/**
 * A centred, read-only title in the shell's top panel, mirroring
 * `WindowTitleService.title`. Mounted for every host shape: in a stock-shaped
 * host the strip also carries the DOM menu bar, and a title beside it is
 * exactly what Theia's own custom title bar does (it falls back to inline).
 */
@injectable()
export class HostTitleBarContribution implements FrontendApplicationContribution {

    @inject(HostWindowTitleService)
    protected readonly windowTitle: HostWindowTitleService;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    protected title: Widget | undefined;

    /** Panel-width watcher; the strip is hidden until something shows it. */
    protected observer: ResizeObserver | undefined;

    onStart(app: FrontendApplication): void {
        const style = document.createElement('style');
        style.id = `${HOST_TITLE_ID}-style`;
        style.textContent = HOST_TITLE_STYLE;
        document.head.appendChild(style);

        const title = new Widget();
        title.id = HOST_TITLE_ID;
        this.title = title;
        void Promise.resolve(app.shell.addWidget(title, { area: 'top' })).then(() => {
            this.observe();
            this.render();
        });
        this.windowTitle.onDidChangeTitle(() => this.render());
        // See the header: stock never calls `init()`, and a template read before
        // the preference service is ready would be `undefined` for good (the
        // change listener only fires on CHANGES, so a late default never
        // arrives). `init()` also registers that listener for us.
        void this.preferences.ready.then(() => {
            this.windowTitle.init();
            // Publish the label as a real template part as well: `window.title`
            // users may then write `${machineName}` themselves (empty string, so
            // the placeholder is never left literal in an undeclared host).
            this.windowTitle.update({ machineName: declaredTitleLabel() ?? '' });
            this.render();
        });
    }

    /**
     * Width changes are watched, not read once: the shell's top panel starts
     * HIDDEN (stock `createTopPanel()` hides it; the panel is only shown when
     * something is added to it), so a `fit()` that runs before that has
     * `clientWidth === 0` and would latch the title hidden forever — no window
     * resize event ever arrives to re-check it.
     */
    protected observe(): void {
        const panel = this.title?.node.parentElement;
        if (!panel || this.observer) {
            return;
        }
        this.observer = new ResizeObserver(() => this.fit());
        this.observer.observe(panel);
    }

    protected render(): void {
        if (!this.title) {
            return;
        }
        this.title.node.textContent = this.windowTitle.title;
        this.fit();
    }

    /**
     * Two-mode placement, ported from Theia's `CustomTitleWidget`: centred when
     * the middle of the strip is free (a menubar host keeps nothing there), and
     * inline after the left-hand content when it is not (a stock-shaped host
     * keeps the DOM menu bar in this strip). `scrollWidth` is the natural text
     * width — the node is `nowrap` and absolutely positioned, so it does not
     * shrink to the panel.
     */
    protected fit(): void {
        const node = this.title?.node;
        const panel = node?.parentElement;
        if (!node || !panel) {
            return;
        }
        const room = panel.clientWidth;
        const siblings = [...panel.children].filter(child => child !== node && child.getBoundingClientRect().width > 0);
        const occupiedRight = siblings.reduce((max, child) => Math.max(max, child.getBoundingClientRect().right), 0);
        const centeredLeft = room / 2 - node.scrollWidth / 2;
        const crowded = centeredLeft < occupiedRight + 8;
        node.classList.toggle('inline', crowded);
        node.classList.toggle('hidden', !crowded && (room <= 0 || node.scrollWidth > room * MAX_WIDTH_RATIO));
    }
}
