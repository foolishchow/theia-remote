/**
 * log.ts — the shell's stdout line format (one place: timestamp + tag).
 * Extracted with the module split (R-B06) so brand/menu/ipc log in the
 * same voice as the boot chain.
 */
export function log(line: string): void {
    const ts = new Date().toISOString().slice(11, 19);
    console.log(`${ts} [electron-host] ${line}`);
}
