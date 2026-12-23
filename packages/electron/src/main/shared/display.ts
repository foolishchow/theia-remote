/**
 * display.ts — which SCREEN a window opens on.
 *
 * The product rule is "the primary display": a host does not choose hardware for
 * its user, and a window that jumps to the projector during a talk is worse than
 * one that opens on the laptop. So the default here is unchanged from what the
 * shell did before — this module only gives the gate a way to ask for another
 * screen.
 *
 * WHY THE GATE NEEDS IT: the electron probe drives real windows for minutes at a
 * time. If running it means stealing the keyboard from whoever is sitting at the
 * machine, the honest response is to stop running it — which is the worst thing
 * that can happen to a gate. `THEIA_REMOTE_DISPLAY=secondary` (or `2`, `3`, …)
 * moves every host window to another display instead.
 *
 * ONE REFUSAL, deliberate: an unparsable value, or a display that does not
 * exist, is ignored with one log line — a typo in an environment variable must
 * not stop the app from opening a window.
 *
 * A display SMALLER than the window is NOT a refusal. Asking for a screen and
 * getting a smaller window there is what the person asked for; refusing would
 * put the window back on the screen they were trying to get away from. So the
 * window shrinks to fit and the shrink is logged (`windowFits`), because a
 * silently resized window is how "it is on the second screen" becomes a lie.
 *
 * `getAllDisplays()` promises no order, so "secondary" is defined by position
 * (leftmost non-primary first) rather than by array index.
 */
import { screen } from 'electron';
import { log } from './log';

let announced = false;

const say = (line: string): void => {
    if (announced) return;
    announced = true;
    log(`[display] ${line}`);
};

/** The work area a window of `width`x`height` should be centred in. */
export function windowWorkArea(width: number, height: number): Electron.Rectangle {
    const primary = screen.getPrimaryDisplay();
    const want = (process.env.THEIA_REMOTE_DISPLAY ?? '').trim().toLowerCase();
    if (!want || want === 'primary' || want === 'main' || want === '1') {
        return primary.workArea;
    }
    const others = screen.getAllDisplays()
        .filter(d => d.id !== primary.id)
        .sort((a, b) => (a.bounds.x - b.bounds.x) || (a.bounds.y - b.bounds.y));
    const wanted = want === 'secondary' ? 0 : Number(want) - 2;
    const index = Number.isFinite(wanted) ? wanted : -1;
    const target = index >= 0 ? others[index] : undefined;
    if (!target) {
        say(`THEIA_REMOTE_DISPLAY=${want} names no attached display (${screen.getAllDisplays().length} in total) — using the primary display`);
        return primary.workArea;
    }
    const fits = target.workArea.width >= width && target.workArea.height >= height;
    say(`windows go to display ${index + 2} (${target.workArea.width}x${target.workArea.height} at ${target.workArea.x},${target.workArea.y})`
        + (fits ? '' : ` — it cannot hold ${width}x${height}, so the window shrinks to fit`));
    return target.workArea;
}

/** Centre a window of this size in the work area chosen above. */
export function centredPlacement(width: number, height: number): { x: number; y: number } {
    const area = windowWorkArea(width, height);
    return {
        x: Math.round(area.x + (area.width - width) / 2),
        y: Math.round(area.y + (area.height - height) / 2),
    };
}
