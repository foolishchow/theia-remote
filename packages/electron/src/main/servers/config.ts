/**
 * config.ts — WHERE this app's machine list lives (R-B01: ownership moved
 * from the repo into the app's own userData; the Action electron-config-line
 * Part B).
 *
 * EXACTLY ONE SOURCE (owner call 2026-12-18): `userData/backends.json`.
 * `THEIA_REMOTE_BACKENDS_FILE` is GONE — a delivered app does not read the
 * deployer's repo file (AGENTS 裁定 3: `examples/backends.json` is the DEMO's
 * topology declaration, and a shipped host must not depend on a file it does
 * not own). What replaces it is not a second face but the deployer's SEEDING
 * step: they write this file once (`scripts/seed-fleet.mjs`, or their own
 * install step), or the user adds machines in the form — and from then on THE
 * APP OWNS IT. One face ⇒ one validation path, one watch, one write
 * discipline; no read-only fork to keep in sync.
 *
 * A MISSING file = a fresh install = the EMPTY fleet (the onboarding window) —
 * the app never writes it on its own: the file appears on the first USER
 * write, never at boot. (First-run seeding and "Reset to defaults" both
 * REMOVED 2026-12-16: out of the box the app is empty and there is no shipped
 * fleet.)
 *
 * The write path is USER ACTIONS ONLY (the machine form's add / edit /
 * remove / version normalization): atomic (tmp + rename), previous copy
 * kept as `.bak`, top-level `version` stamped. Hand edits to the file are a
 * first-class input: `fs.watch` on the directory + basename filter + 200 ms
 * debounce reloads them; our own writes suppress the watcher for 300 ms so
 * the reload never chases its own tail.
 *
 * VALIDATION is NOT here — the same `readTargets()` path validates every
 * source (R-B05: one set of rules, no per-source forks). This module only
 * decides WHERE, and writes SAFELY.
 */
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import type { PersistMachine } from './machine';
import { log } from '../shared/log';

export function configFilePath(): string {
    // MUST be called after app.setName (Electron keys userData off the app
    // name) — this host calls setName at module scope, before any of this.
    return path.join(app.getPath('userData'), 'backends.json');
}

// ---- the write path (user actions only — see the header) --------------------

/** One write discipline for every user action: `.bak` the previous copy,
 *  write a tmp file, rename over (atomic — a crash mid-write can never leave
 *  a torn JSON), and stamp the top-level version (normalization: a
 *  hand-written file without `version` gets it on the next user write). */
export function writePersist(machines: PersistMachine[]): void {
    const file = configFilePath();
    if (fs.existsSync(file)) {
        try {
            fs.copyFileSync(file, `${file}.bak`);
        } catch { /* unreadable previous copy — the new write still goes on */ }
    }
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, machines }, null, 2)}\n`);
    fs.renameSync(tmp, file);
    suppressUntil = Date.now() + 300; // our own watch must not reload our own write
}

// ---- the watch (hand edits are a first-class input) --------------------------

let suppressUntil = 0;

/** Watch the config file (NOT the seed; NOT an env override) and reload with
 *  a 200 ms debounce. The reload itself is the caller's business (validation
 *  + target-list swap live in main); this only fires it. */
export function watchConfig(onReload: () => void): void {
    const file = configFilePath();
    const dir = path.dirname(file);
    const base = path.basename(file);
    let timer: NodeJS.Timeout | undefined;
    try {
        fs.watch(dir, (_event, filename) => {
            if (filename !== base) return;         // .bak/.tmp churn is not a reload
            if (Date.now() < suppressUntil) return; // self-write suppression
            if (timer) clearTimeout(timer);         // debounce: editors write in bursts
            timer = setTimeout(onReload, 200);
        });
    } catch (e) {
        log(`[config] watch unavailable (${e instanceof Error ? e.message : String(e)}) — hand edits need a restart`);
    }
}
