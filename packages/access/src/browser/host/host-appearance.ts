// *****************************************************************************
// host-appearance.ts — let the HOST say how the workbench should look, and let
// it change its mind at runtime.
//
// The channel is the one the other host adaptations already use: the host
// declares `window.__theiaHostCapabilities` at document start of every
// navigation (host.rs / electron injection) and may re-run the same snippet at
// any time. Here the declaration carries
//
//     appearance: { version: 1, prefs: { 'workbench.colorTheme': ...,
//                                        'editor.fontSize': ...,
//                                        'editor.fontFamily': ...,
//                                        'workbench.fontAliasing': ... } }
//
// and the host's snippet also defines `updateAppearance(prefs)`, a two-phase
// dispatch: with `__handleAppearance` installed it calls it — a plain
// in-memory write; without it (only the instant before this module's
// `initialize` runs) it writes `appearance.prefs` instead, which this
// contribution reads on its next pass. The two branches encode the two phases,
// so re-running the same snippet is correct at ANY moment — document start,
// pre-init, or hours later — and the handler's presence doubles as an
// artifact->host handshake ("supported, and armed") with no readiness polling.
//
// WHERE the value lands is the design decision worth recording: Session scope.
//   * bound in the FRONTEND container (core/lib/browser/preferences/
//     preference-contribution.js:42) as a plain in-memory Map;
//   * the NARROWEST scope (preference-scope.js: Session = 4, resolved last in
//     `[...validScopes].reverse()`), so it shadows the user's settings.json for
//     this page's lifetime;
//   * monaco maps it to ConfigurationTarget.MEMORY
//     (monaco-frontend-module.js:215), and monaco's configuration is a proxy
//     over the preference service (`_configuration.getValue` ->
//     createPreferenceProxy, then `_onDidChangeConfiguration.fire`), so
//     already-open editors refresh too;
//   * nothing in Theia 1.76 (nor 1.78) ever populates it — the `--session-preference` CLI
//     its comments mention is not wired in this version line.
// Consequences, both intended: NO disk write (the user's settings.json is not
// touched — this is "load with these", not "remember these"), and the host owns
// the state while the page is a projection: every navigation re-declares.
//
// THE UI KEYS ARE PREFERENCES THIS ARTIFACT REGISTERS ITSELF (a measured
// lesson baked into the shape: the schema is bound as a CONSTANT VALUE, never
// as this class — PreferenceSchemaService collects PreferenceContributions in
// its own constructor, so a schema contribution that injects PreferenceService
// closes a construction cycle PreferenceService → schemaService → contribution
// → PreferenceService and blows the stack; Theia's own schema contributions
// inject nothing of the sort, and neither does ours). Theia 1.76 has NEITHER
// key, so this class is BOTH halves for each:
//   * the SCHEMA — a PreferenceContribution, so the settings UI knows the
//     key, autocompletes it, offers its enum, and never flags it "unsupported";
//     the user may set it in settings.json (User scope) like any preference;
//   * the CONSUMER — the only one, one inline property on `document.body`
//     per key:
//       - `workbench.fontAliasing` ('default' | 'none' | 'antialiased' |
//         'subpixel-antialiased', VS Code parity — name and value set):
//         `-webkit-font-smoothing`, which inherits into the whole workbench
//         (codicon's own direct rule on icon fonts beats inheritance, so
//         icons are unaffected). 'default' removes the property; the visual
//         is macOS-only (Chromium parses the property everywhere, only macOS
//         renders it differently).
//       - `workbench.fontFamily` (VS Code parity — the UI font: menus, tabs,
//         the sidebar; the EDITOR keeps its own `editor.fontFamily`): the
//         lever is Theia's own UI font variable `--theia-ui-font-family`,
//         which Theia DEFINES on body's platform class (.mac — common-
//         frontend-contribution.js) and consumes on every UI rule — an inline
//         override on body therefore wins and retargets the whole UI subtree
//         at once. '' (and the schema default '') removes the override, i.e.
//         the stock platform stack. KNOWN SIMPLIFICATION: secondary windows
//         (theia re-adds .mac there, but our inline override lives on the
//         MAIN body only) keep the stock UI font.
// The channel writes both to Session scope like the other three keys, and
// every RESOLVED change fires `onPreferenceChanged` — host session write, the
// user editing the key in the settings UI (Theia's evictSessionOverride then
// un-shadows the user's own value), a hand edit to settings.json — which the
// consumer applies to the DOM.
//
// `prefs` semantics: INCREMENTAL (only the listed keys change) and `null`
// clears a key back to the user's value (`set(key, undefined, Session)` drops
// the session entry, so resolution falls through to settings.json). The diff is
// read from the SESSION scope via `inspectInScope`, not from a local record:
// Theia's own `evictSessionOverride` drops our session value as soon as the
// user edits the same preference in the IDE, and a local record would then
// wrongly believe the value is still applied and skip the re-apply.
//
// Validation is local and loud, never fatal. Allowlist = the three keys; the
// theme id must be in `BuiltinThemeProvider.themes` (the very array the
// frontend registers from, and it is the *id*, not the label — `getTheme()`
// falls back to the default theme silently, so a label "works" by looking
// broken); fontSize is an integer 6..72; fontFamily is a non-empty,
// control-character-free string of at most 200 chars. A rejected key is logged
// with the reason and skipped; the rest of the payload still applies.
// *****************************************************************************

import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import { PreferenceContribution, PreferenceSchema } from '@theia/core/lib/common/preferences/preference-schema';
import { BuiltinThemeProvider, ThemeService } from '@theia/core/lib/browser/theming';
import { ILogger } from '@theia/core/lib/common/logger';
import type { HostCapabilities } from './host-capabilities';

declare global {
    // Same rule as host-context-menu-renderer.ts / host-window-service.ts:
    // every reader carries the declaration, and all of them must resolve to the
    // same type (host-capabilities.ts).
    interface Window {
        __theiaHostCapabilities?: HostCapabilities;
    }
}

const APPEARANCE_VERSION = 1;

const THEME_KEY = 'workbench.colorTheme';
const FONT_SIZE_KEY = 'editor.fontSize';
const FONT_FAMILY_KEY = 'editor.fontFamily';
/** VS Code parity (name AND value set); not a Theia pref — see the header. */
const FONT_ALIASING_KEY = 'workbench.fontAliasing';
/** VS Code parity (the UI font); not a Theia pref either — see the header. */
const FONT_FAMILY_UI_KEY = 'workbench.fontFamily';
const ALLOWED = new Set([THEME_KEY, FONT_SIZE_KEY, FONT_FAMILY_KEY, FONT_ALIASING_KEY, FONT_FAMILY_UI_KEY]);

/** `-webkit-font-smoothing` on <body> — the property inherits into the shell. */
const FONT_SMOOTHING_PROPERTY = '-webkit-font-smoothing';
const FONT_ALIASING_VALUES = new Set(['default', 'none', 'antialiased', 'subpixel-antialiased']);
/** The UI font lever: Theia defines this variable on body's platform class
 *  (.mac) and consumes it on every UI rule — an inline override on body wins. */
const UI_FONT_FAMILY_PROPERTY = '--theia-ui-font-family';

const FONT_SIZE_MIN = 6;
const FONT_SIZE_MAX = 72;
const FONT_FAMILY_MAX = 200;
// C0 controls + DEL: a family string carrying a newline/ESC is a malformed
// value, not a font — reject it rather than hand it to CSS.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** The ids the frontend registers — the same array `ThemeService.init()` uses. */
const THEME_IDS = new Set(BuiltinThemeProvider.themes.map(theme => theme.id));

/**
 * The UI keys' schema (see the file header): a CONSTANT, bound as a
 * PreferenceContribution by host-adaptation-module.ts. It deliberately has no
 * class and no injections: PreferenceSchemaService collects the contributions
 * in its own constructor, so a schema holder that injected PreferenceService
 * would close a construction cycle and overflow the stack (measured:
 * `RangeError: Maximum call stack size exceeded` at boot).
 */
export const HostAppearanceSchema: PreferenceSchema = {
    type: 'object',
    properties: {
        [FONT_ALIASING_KEY]: {
            type: 'string',
            enum: [...FONT_ALIASING_VALUES],
            default: 'default',
            description: "Controls the workbench's font antialiasing (VS Code parity; macOS renders it).",
        },
        [FONT_FAMILY_UI_KEY]: {
            type: 'string',
            default: '',
            description: "Controls the workbench UI font (VS Code parity — menus, tabs, the sidebar; the editor keeps its own editor.fontFamily).",
        },
    },
};

@injectable()
export class HostAppearanceContribution implements FrontendApplicationContribution {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(ILogger)
    protected readonly logger: ILogger;

    @inject(ThemeService)
    protected readonly themeService: ThemeService;

    /**
     * Armed in `initialize`, applied in `onStart` — and the split is forced by
     * two measured failures, not by taste.
     *
     * WHY NOT `await preferences.ready` HERE: it DEADLOCKS the whole app.
     * `ready` settles only after `initializeProviders()` has walked every
     * scope, and the User provider's first read
     * (`user-storage:/user/settings.json`) joins a deferred chain that only
     * advances once the app is past `initialize`. Waiting from here blocks the
     * very work that would resolve it: the provider list stays at
     * [Default, User], `isReady` stays false, and the shell never attaches.
     *
     * WHY NOT EARLIER THAN `onStart` EITHER: `PreferenceService.set` looks its
     * provider up in a map that `initializeProviders()` fills scope-by-scope,
     * so before `ready` every write throws "Unable to write to Session
     * Settings" — there is nothing to write into yet.
     *
     * WHY NOT TRUST THE THEME'S CHANGE EVENT (the version that looked cleanest):
     * `ThemeService` reads `workbench.colorTheme` exactly once, inside its own
     * `ready` continuation, and only registers `onPreferencesChanged` after
     * that. A switch done before the store write is therefore reverted by that
     * very continuation (`validateActiveTheme` -> "configured theme is still
     * light" -> back to light), and a switch done after it depends on the
     * listener already existing — measured both ways: the same probe passed one
     * run and failed the next. Hence `write()` writes the store FIRST and then
     * calls `setCurrentTheme(id, persist: false)`: store and visuals agree, and
     * the switch no longer rides on an event.
     *
     * The visible consequence: the declaration lands when the preference
     * service is ready (a fraction of a second into startup, before the shell's
     * first layout), not on the very first frame. Font preferences are lazily
     * read by monaco through a preference proxy, so they land the same way.
     */
    initialize(): void {
        // Arm the handler FIRST: from here on a host call is a direct write,
        // and the handler's presence is the artifact->host handshake. Without
        // it the host's snippet takes its fallback branch and only records
        // `appearance.prefs`, which `onStart` reads.
        this.installHandler();
    }

    async onStart(): Promise<void> {
        await this.preferences.ready;
        await this.apply(this.declared());
        // The UI keys' consumer (see the header): apply the RESOLVED values
        // once (the user's settings.json may carry them with no host
        // declaration at all), then follow every resolved change — host
        // session writes, the user editing a key in the settings UI
        // (evictSessionOverride un-shadows their own value), hand edits to
        // settings.json.
        this.applyFontAliasing(this.preferences.get(FONT_ALIASING_KEY));
        this.applyFontFamilyUi(this.preferences.get(FONT_FAMILY_UI_KEY));
        this.preferences.onPreferenceChanged(change => {
            if (change.preferenceName === FONT_ALIASING_KEY) {
                this.applyFontAliasing(this.preferences.get(FONT_ALIASING_KEY));
            }
            if (change.preferenceName === FONT_FAMILY_UI_KEY) {
                this.applyFontFamilyUi(this.preferences.get(FONT_FAMILY_UI_KEY));
            }
        });
        this.logger.info(`[host-appearance] session scope armed — theme ids: ${[...THEME_IDS].join(', ')}`);
    }

    /** The declared payload, or undefined when absent / not this version. */
    protected declared(): Record<string, unknown> | undefined {
        const appearance = window.__theiaHostCapabilities?.appearance;
        if (!appearance) {
            return undefined;
        }
        if (appearance.version !== APPEARANCE_VERSION) {
            this.logger.warn(`[host-appearance] ignored appearance v${String(appearance.version)} — this build speaks v${APPEARANCE_VERSION}`);
            return undefined;
        }
        return appearance.prefs;
    }

    /**
     * Armed as early as possible (see `initialize`), so its presence means
     * "supported"; the declaration itself is in effect once `onStart` has run.
     * Its absence — only the instant before this module loads — is what sends
     * the host's `updateAppearance` down the fallback branch.
     */
    protected installHandler(): void {
        const capabilities: HostCapabilities = window.__theiaHostCapabilities ?? (window.__theiaHostCapabilities = {});
        capabilities.__handleAppearance = (prefs: Record<string, unknown>) => { void this.apply(prefs); };
    }

    protected async apply(prefs: Record<string, unknown> | undefined): Promise<void> {
        if (!prefs || typeof prefs !== 'object') {
            return;
        }
        for (const [key, value] of Object.entries(prefs)) {
            if (!ALLOWED.has(key)) {
                this.logger.error(`[host-appearance] '${key}' is not an appearance key (allowed: ${[...ALLOWED].join(', ')})`);
                continue;
            }
            if (value === null || value === undefined) {
                if (this.sessionValue(key) === undefined) {
                    continue;   // nothing of ours to clear
                }
                await this.write(key, undefined);
                continue;
            }
            if (!this.accepts(key, value)) {
                continue;
            }
            if (this.sessionValue(key) === value) {
                continue;   // idempotent: no write, no change event
            }
            await this.write(key, value);
        }
    }

    /** The value WE have in session scope right now (evictions included). */
    protected sessionValue(key: string): unknown {
        return this.preferences.inspectInScope(key, PreferenceScope.Session);
    }

    protected accepts(key: string, value: unknown): boolean {
        if (key === THEME_KEY) {
            if (typeof value !== 'string' || !THEME_IDS.has(value)) {
                this.logger.error(`[host-appearance] unknown theme id ${JSON.stringify(value)} — available: ${[...THEME_IDS].join(', ')}`);
                return false;
            }
            return true;
        }
        if (key === FONT_SIZE_KEY) {
            if (typeof value !== 'number' || !Number.isInteger(value) || value < FONT_SIZE_MIN || value > FONT_SIZE_MAX) {
                this.logger.error(`[host-appearance] ${key} must be an integer in ${FONT_SIZE_MIN}..${FONT_SIZE_MAX}, got ${JSON.stringify(value)}`);
                return false;
            }
            return true;
        }
        if (key === FONT_FAMILY_KEY) {
            if (typeof value !== 'string' || value.length === 0 || value.length > FONT_FAMILY_MAX || CONTROL_CHARS.test(value)) {
                this.logger.error(`[host-appearance] ${key} must be a non-empty string of at most ${FONT_FAMILY_MAX} chars without control characters`);
                return false;
            }
            return true;
        }
        if (key === FONT_ALIASING_KEY) {
            if (typeof value !== 'string' || !FONT_ALIASING_VALUES.has(value)) {
                this.logger.error(`[host-appearance] ${key} must be one of ${[...FONT_ALIASING_VALUES].join(', ')}, got ${JSON.stringify(value)}`);
                return false;
            }
            return true;
        }
        if (key === FONT_FAMILY_UI_KEY) {
            // '' is VALID (clear-to-stock, VS Code parity); the rest carries
            // the same rule as editor.fontFamily.
            if (typeof value !== 'string' || value.length > FONT_FAMILY_MAX || CONTROL_CHARS.test(value)) {
                this.logger.error(`[host-appearance] ${key} must be a string of at most ${FONT_FAMILY_MAX} chars without control characters (empty = the stock UI font)`);
                return false;
            }
            return true;
        }
        return false;   // unreachable: ALLOWED gated above
    }

    protected async write(key: string, value: unknown): Promise<void> {
        // Too early: `onStart` re-applies the same declaration once `ready`
        // has filled the provider map (see `initialize` for the measurements).
        if (!this.preferences.isReady) {
            return;
        }
        try {
            await this.preferences.set(key, value, PreferenceScope.Session);
            this.logger.info(`[host-appearance] ${key} = ${JSON.stringify(value)} (session)`);
        } catch (error) {
            this.logger.error(`[host-appearance] could not set ${key}: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        // Store first, visuals second: `ThemeService.validateActiveTheme()`
        // runs once its preference service is ready and would otherwise revert
        // a switch the store does not agree with.
        if (key === THEME_KEY) {
            this.switchTheme(typeof value === 'string' ? value : undefined);
        }
    }

    /**
     * `workbench.fontAliasing`'s landing (see the header): the RESOLVED
     * preference value (any scope) as one inline CSS property on `<body>`.
     * 'default' and a missing value REMOVE the property (the platform
     * default); the other three values map 1:1 onto the CSS value. A resolved
     * value outside the enum (schema validation is advisory for hand-edited
     * settings.json) is logged and treated as 'default' — an arbitrary string
     * never reaches CSS. Idempotent: the inline property is the state, so an
     * unchanged value writes nothing and fires no style recalc.
     */
    protected applyFontAliasing(value: unknown): void {
        let css = '';
        if (typeof value === 'string' && value !== 'default') {
            if (!FONT_ALIASING_VALUES.has(value)) {
                this.logger.error(`[host-appearance] ${FONT_ALIASING_KEY} resolved to ${JSON.stringify(value)} — must be one of ${[...FONT_ALIASING_VALUES].join(', ')}; treating as 'default'`);
            } else {
                css = value;
            }
        }
        if (document.body.style.getPropertyValue(FONT_SMOOTHING_PROPERTY) === css) {
            return;
        }
        if (!css) {
            document.body.style.removeProperty(FONT_SMOOTHING_PROPERTY);
        } else {
            document.body.style.setProperty(FONT_SMOOTHING_PROPERTY, css);
        }
        this.logger.info(`[host-appearance] ${FONT_ALIASING_KEY} = ${JSON.stringify(value)} → ${FONT_SMOOTHING_PROPERTY}${css ? ': ' + css : ' removed'}`);
    }

    /**
     * `workbench.fontFamily`'s landing (see the header): the RESOLVED
     * preference value as an inline override of Theia's own UI font variable
     * on `<body>` — every `font-family: var(--theia-ui-font-family)` rule in
     * the UI follows at once (the editor keeps its own editor.fontFamily).
     * '' and a missing value REMOVE the override (the stock platform stack);
     * a resolved value that fails the rule set (type / length / control
     * characters — schema validation is advisory) is logged and treated as
     * stock, so garbage never reaches CSS. Idempotent, same as fontAliasing.
     */
    protected applyFontFamilyUi(value: unknown): void {
        let css = '';
        if (typeof value === 'string' && value.length > 0) {
            if (value.length > FONT_FAMILY_MAX || CONTROL_CHARS.test(value)) {
                this.logger.error(`[host-appearance] ${FONT_FAMILY_UI_KEY} resolved to ${JSON.stringify(value)} — at most ${FONT_FAMILY_MAX} chars without control characters (empty = the stock UI font); treating as stock`);
            } else {
                css = value;
            }
        }
        if (document.body.style.getPropertyValue(UI_FONT_FAMILY_PROPERTY).trim() === css) {
            return;
        }
        if (!css) {
            document.body.style.removeProperty(UI_FONT_FAMILY_PROPERTY);
        } else {
            document.body.style.setProperty(UI_FONT_FAMILY_PROPERTY, css);
        }
        this.logger.info(`[host-appearance] ${FONT_FAMILY_UI_KEY} = ${JSON.stringify(value)} → ${UI_FONT_FAMILY_PROPERTY}${css ? ': ' + css : ' removed'}`);
    }

    /**
     * @param id a validated theme id, or undefined for "whatever resolves now"
     *           (used after a `null` clear, where the fallback is the user's).
     */
    protected switchTheme(id: string | undefined): void {
        const target = id ?? this.preferences.get(THEME_KEY);
        if (typeof target !== 'string') {
            return;
        }
        try {
            this.themeService.setCurrentTheme(target, false);
        } catch (error) {
            this.logger.error(`[host-appearance] could not switch to ${target}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}
