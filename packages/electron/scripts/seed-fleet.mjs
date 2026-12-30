#!/usr/bin/env node
/**
 * seed-fleet.mjs — the deployer's ONE-TIME fleet seeding step.
 *
 * The shipped host has exactly ONE config face: `<userData>/backends.json`
 * (the `THEIA_REMOTE_BACKENDS_FILE` override retired 2026-12-18 — a delivered
 * app reads nothing it does not own, and `examples/backends.json` is the DEMO's
 * topology declaration, not this app's input). Seeding is therefore a DEPLOYER
 * action, not a runtime path: copy the fleet you run into that file ONCE, and
 * from then on the app owns it (form add/edit/remove, hand edits hot-reloading,
 * atomic writes, one validation rule set).
 *
 * usage: node scripts/seed-fleet.mjs <manifest.json> [--user-data-dir=<dir>] [--force]
 *
 *   --user-data-dir=<dir>  seed a specific profile instead of the app's real
 *                          userData. This is the SAME flag the app takes, so
 *                          one directory serves both (`--user-data-dir` on the
 *                          electron command line, `--user-data-dir=` here).
 *   --force                overwrite an existing fleet. Default: REFUSE — after
 *                          the first write the file is the USER's, and quietly
 *                          replacing it would drop machines they added.
 *
 * NOTHING is validated beyond "the source parses": the app validates on read
 * (one rule set, R-B05), so a bad manifest must fail in the APP's words — a
 * second checker here would be a second, divergent opinion.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
const PRODUCT = PKG.productName ?? PKG.name;

/** Electron's default userData directory, derived the way Electron derives it
 *  (appData + the app NAME). The app's name comes from the same package.json
 *  field this script reads, so the two cannot drift. */
function defaultUserDataDir() {
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', PRODUCT);
    }
    if (process.platform === 'win32') {
        return path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), PRODUCT);
    }
    return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), PRODUCT);
}

const args = process.argv.slice(2);
const flag = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const manifest = args.find(a => !a.startsWith('--'));
const force = args.includes('--force');
const userDataDir = flag('user-data-dir') ?? defaultUserDataDir();

if (!manifest) {
    console.error('usage: node scripts/seed-fleet.mjs <manifest.json> [--user-data-dir=<dir>] [--force]');
    process.exit(2);
}
if (!fs.existsSync(manifest)) {
    console.error(`[seed] no manifest at ${manifest}`);
    process.exit(2);
}
let text;
let machines;
try {
    text = fs.readFileSync(manifest, 'utf8');
    const parsed = JSON.parse(text);
    machines = Array.isArray(parsed?.machines) ? parsed.machines.length : undefined;
} catch (e) {
    console.error(`[seed] ${manifest} is not JSON: ${e.message}`);
    process.exit(2);
}

const target = path.join(userDataDir, 'backends.json');
if (fs.existsSync(target) && !force) {
    console.error(`[seed] ${target} already exists — this profile has a fleet (the app owns it now).`);
    console.error('[seed] pass --force to replace it, or seed a different profile with --user-data-dir=<dir>.');
    process.exit(1);
}
fs.mkdirSync(userDataDir, { recursive: true });
fs.writeFileSync(target, text);
console.log(`[seed] ${manifest} → ${target} (${machines ?? '?'} machine(s))`);
console.log('[seed] the app reads this file at boot; if it is already running, the write is a hand edit → it hot-reloads.');
