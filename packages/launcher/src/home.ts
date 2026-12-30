/**
 * home.ts — the launcher's PERSISTENT home: <dataDir>/<prefix>/{config,workspace}.
 *
 * WHO OWNS WHAT (the rule that keeps two writers out of one directory):
 *   config/     THEIA_CONFIG_DIR — the RUNTIME CONTRACT (settings.json, plus
 *               whatever the backend keeps next to it). THE LAUNCHER OWNS IT:
 *               this file is the only writer of config/settings.json in the
 *               whole repo.
 *   workspace/  the launch workspace. The DEPLOYER owns its CONTENT (a demo
 *               copies a fixture in; a real deployment points --workspace at a
 *               real folder). This file only creates the directory.
 *   logs/       backend log files (written by cli.ts) — launcher.
 *
 * SETTINGS_DEFAULT IS WRITTEN ONCE, WHEN THE FILE IS ABSENT. No comparison, no
 * whitelist, no migration. An earlier version tried to recognise "an older
 * machine-written seed" by exact key shape (`sameFlatKeys`) and rewrite it —
 * that branch never fired even once: the demo deployer seeded a 3-key file
 * first (its own twin of this constant), 3 ≠ 2 keys meant "human hands", and
 * the 5-key default therefore landed on NO existing home (measured 2026-12-17:
 * every demo home carried the old seed while `SETTINGS_SEED`'s theme keys were
 * silently inert everywhere). A default that has to decide "is this file still
 * mine?" rots the first time either side changes; the fix is not a better
 * matcher, it is ONE writer and a one-shot write.
 *
 * CONSEQUENCE (accepted, and why this header says it): changing
 * SETTINGS_DEFAULT does NOT reach an existing home. The reset is deleting
 * config/settings.json (or the machine directory) — the same one-shot semantics
 * a shipped default file has.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The deploy default: trust pre-decided (never prompt), workspace switching IN
// PLACE, and the desktop appearance the electron/gpui shells were designed
// around. preserveWindow matters because the stock switch flow (Open Workspace
// from File... / Open Recent / browser File > Open) defaults to window.open — a
// SILENT NO-OP for every consumer of this form: a browser tab popup-blocks it
// (window.open returns null WITHOUT throwing, so Theia's reload fallback never
// fires — measured 2026-12-12, web-host E2E) and the desktop webview hosts
// (electron/gpui) cannot open windows. preserveWindow: true routes the same
// commands through reloadWindow (URL hash + location.reload) — same-page
// switching, the VS Code default UX.
const SETTINGS_DEFAULT = {
    'security.workspace.trust.enabled': false,
    'security.workspace.trust.startupPrompt': 'never',
    'workspace.preserveWindow': true,
    'workbench.colorTheme': 'Xcode Classic (Dark)',
    'workbench.iconTheme': 'vscode-jetbrains-icon-theme',
    // The title a demo machine should wear: WHICH MACHINE first, then the open
    // file — no workspace name, no app name (a demo window answers "am I on
    // machine-a?"). `window.titleMachineName` is the artifact-side template
    // (packages/access/src/browser/host/title-bar.ts); ITS schema default puts
    // the machine LAST, so this seed is a deploy preference, not a copy of that
    // default. With no editor open `window.title` yields '' and the machine
    // stage drops the empty segment — the title is `machine-a`, not `machine-a - `.
    'window.title': '${activeEditorShort}',
    'window.titleMachineName': '${machineName}${separator}${title}',
};

export function prepareHome(dataDir: string, prefix: string, entryWorkspace: string): { workspace: string; configDir: string } {
    const home = join(dataDir, prefix);
    const workspace = entryWorkspace || join(home, 'workspace');
    const configDir = join(home, 'config');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(configDir, { recursive: true });

    // ONE write, and only when nothing is there (see the header: an existing
    // file is never read, compared or migrated).
    const settingsPath = join(configDir, 'settings.json');
    if (!existsSync(settingsPath)) {
        writeFileSync(settingsPath, JSON.stringify(SETTINGS_DEFAULT, null, 2));
    }
    return { workspace, configDir };
}
