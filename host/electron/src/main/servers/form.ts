/**
 * form.ts — the machine form window's CONTEXT: which mode, which machine.
 *
 * WHO THIS SERVES: the form window (add / edit / remove) — and the IPC channel
 * that carries it. It lives with the fleet plane because that is what it is
 * about; the window module and the IPC module both read it, so neither of them
 * should own it (it used to sit in the IPC module, which made a window depend on
 * a registration surface for a domain type).
 *
 * The page never carries state of its own: `entry` is the prefill source AND the
 * remove target. `uid` rides along for the FREEZE (an address edit must never
 * re-derive the origin).
 */
import type { PersistMachine } from './machine';

export interface FormContext {
    mode: 'add' | 'edit';
    entry?: PersistMachine;
}
