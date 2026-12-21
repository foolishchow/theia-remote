/**
 * assembly.ts — THE THEIA FRONTEND ARTIFACT for the electron host: load the
 * shell's consumption face of the delivery set (verify → unpack) into a
 * servable frontend dir.
 *
 * (Named `frontend.ts` / "theia-frontend.ts" in its header until the layout
 * pass: it now holds ASSEMBLY ONLY. The static channel that serves the
 * unpacked dir moved to `theia/static.ts`, which is the one copy — the
 * node-http twin that used to live here died with the TCP listener in P-020.)
 *
 * The shell's consumption face of the delivery set is SLIM (§9 裁定 1: a shell
 * never runs a backend, so it never consumes the backend half): dist =
 * pair.json + frontend.tgz, and that is all this host reads. The backend tar /
 * the launcher install tar stay in the ARTIFACT SOURCE (packages/theia/dist) —
 * they belong to the DEPLOYER's face (examples/backend, the probes' deployer
 * role), not to a shell.
 *
 * THE BACKEND HALF IS NOT VERIFIED HERE — a shell cannot vouch for bytes it
 * never executes. The runtime pairing mechanism is the brand check (edge
 * `GET /brand` vs the pair's stamp, see theia/brand.ts).
 *
 * SOURCE vs TARGET (owner call 2026-12-18): the dist is the SOURCE and it is
 * READ-ONLY — in a packaged app it lives inside `Contents/Resources`, and an
 * asar/app bundle is not writable at all. So the unpack TARGET is the app's own
 * cache: `<userData>/cache/frontend-<code>/`. Two reasons, one of them
 * structural: ① a shipped app must not write into its own install directory;
 * ② the code-keyed target is the seam that lets the SOURCE later become a
 * priority chain (bundled > user directory) without touching verification —
 * sha256 + schemaVersion are the same check for any source. Stale
 * `frontend-*` siblings are pruned on a successful assembly (a rebuild mints a
 * new key, so the old unpack would otherwise sit there forever: ~36 MB each).
 *
 * Self-contained BY DESIGN (§6a-2): the validator lives in the consuming shell
 * — NOT in packages/protocol. node stdlib + artifact dist only. Each example
 * evolves its own inline; NOT shared packages.
 */
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import * as fs from 'fs';
import * as path from 'path';
import * as tar from 'tar';
import { identityOf, type PairIdentity } from './brand';

/**
 * The backend half's delivery entries. A shell does NOT read them: the tar/sha/
 * entry fields describe the DEPLOYER's face (§9 裁定 1: shells never run
 * backends), and the identity is pair-level now — there is no per-platform
 * brand stamp to compare against. They stay in the type because the manifest
 * carries them.
 */
export interface PairBackendEntry {
    platform: string;
    arch: string;
    sha256: string;
    tar: string;
    entry: string;
}

export interface PairLauncherHalf {
    /** P-018 / protocol §1a schemaVersion 3: the edge form's shell-side
     *  assembly face (present = this delivery set is edge-assemblable;
     *  absent = pair body only, which §9 declares non-compliant).
     *
     *  CONSUMPTION, NOT SPAWNING — this host is a pure relay too ("connect,
     *  never spawn": edges are started by `examples/backend`). Its duty over
     *  this block: point upstream at the edge it names, inject Bearer,
     *  brand-check at boot (§9 余量 ②, landed 2026-12-14 — gates E1-E5).
     *  `launcher.sha256` is NOT verified here: the verifier is the SPAWNER
     *  (§1a step 5) = the deployer, because under §9 裁定 1 no shell spawns. */
    entry: string;
    sha256: string;
    runtime: { node: string };
    launch: unknown;
    envRequired: string[];
}

export interface PairManifest {
    schemaVersion: number;
    pair: PairIdentity;
    frontend: { tar: string; sha256: string; entry: string };
    launcher?: PairLauncherHalf;
    backends?: PairBackendEntry[];
}

/** The manifest schema this host can PARSE. Separate from the pairing keys on
 *  purpose: "I cannot parse this" and "I cannot judge this pair" are two
 *  answers with two prescriptions (identity-keys R-2.8). */
const KNOWN_SCHEMAS = [4];

export interface AssemblyOk {
    /** This pair's identity — the reference side of every brand check (boot,
     *  per-switch, the onboarding Test). Absent keys are a refusal, never a
     *  default. */
    identity: PairIdentity;
    frontendDir: string;
}

export class AssemblyRejected extends Error {
    constructor(public readonly reason: 'manifest' | 'pairing' | 'integrity', message: string) {
        super(`${reason}: ${message}`);
    }
}

/** Best effort: a new `code` means every older `frontend-<code>` under the
 *  cache is dead weight (~36 MB). Failures are ignored on purpose — a
 *  locked/foreign directory must never fail a boot. */
function pruneStaleCache(cacheRoot: string, currentCode: string): void {
    let entries: string[];
    try {
        entries = fs.readdirSync(cacheRoot);
    } catch {
        return;
    }
    for (const name of entries) {
        if (!name.startsWith('frontend-') || name === `frontend-${currentCode}`) {
            continue;
        }
        try {
            fs.rmSync(path.join(cacheRoot, name), { recursive: true, force: true });
        } catch { /* locked or not ours — leave it */ }
    }
}

async function sha256(file: string): Promise<string> {
    const h = createHash('sha256');
    await new Promise<void>((resolve, reject) => {
        createReadStream(file).on('data', d => h.update(d)).on('end', () => resolve()).on('error', reject);
    });
    return 'sha256:' + h.digest('hex');
}

/** Load + verify + unpack the dist delivery set (mirrors the gateway
 *  assembly's rejection surface: manifest / integrity).
 *
 *  `distRoot` is read-only (it may be inside the app bundle); everything this
 *  function WRITES goes under `cacheRoot` (the app's own userData). */
export async function assembleDist(distRoot: string, cacheRoot: string): Promise<AssemblyOk> {
    const manifestPath = path.join(distRoot, 'pair.json');
    let manifest: PairManifest;
    try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
        throw new AssemblyRejected('manifest', `pair.json unreadable at ${manifestPath} (${e instanceof Error ? e.message : String(e)})`);
    }
    // ① Can this host parse the manifest? A whitelist is allowed here and only
    // here: an unknown schema is fail-closed (this host does not know the shape).
    if (!KNOWN_SCHEMAS.includes(manifest.schemaVersion)) {
        throw new AssemblyRejected('manifest', `unsupported schemaVersion ${String(manifest.schemaVersion)} (supported: ${KNOWN_SCHEMAS.join(', ')})`);
    }
    // ② Can this pair be judged? Presence of the keys — never a version
    // comparison, and never a default (a missing key is not "probably fine").
    const identity = identityOf(manifest.pair);
    if (!identity) {
        throw new AssemblyRejected('pairing', 'pair.json carries no deps/ecore/edgecore/code — a v3 delivery set: '
            + 'the pairing cannot be judged. Repack with a b1- release (identity is derived from source now).');
    }
    // integrity: the half this host SERVES. The backend half is not verified
    // here — the deployer's face (and the deployer-side probe) owns it; a
    // shell cannot vouch for bytes it never executes.
    const tarPath = path.join(distRoot, manifest.frontend.tar);
    if (!fs.existsSync(tarPath)) {
        throw new AssemblyRejected('integrity', `frontend tar missing: ${manifest.frontend.tar}`);
    }
    const actual = await sha256(tarPath);
    if (actual !== manifest.frontend.sha256) {
        throw new AssemblyRejected('integrity', `frontend tar sha256 mismatch (manifest ${manifest.frontend.sha256.slice(0, 19)}…, file ${actual.slice(0, 19)}…)`);
    }
    // unpack: wipe + re-extract the frontend half only (frontend.tgz
    // self-carries its `frontend/` root — no cwd scaffolding needed).
    // The target is `code`-keyed: a NEW implementation never lands on a live
    // dir, and verification (sha256) is re-run every boot whatever the target
    // holds. Two codes may pair (wide pairing), but their unpacked trees must
    // never be confused with each other.
    const unpackDir = path.join(cacheRoot, `frontend-${identity.code}`);
    fs.rmSync(unpackDir, { recursive: true, force: true });
    fs.mkdirSync(unpackDir, { recursive: true }); // tar's cwd must exist (frontend/ self-carries from frontend.tgz)
    await tar.x({ file: tarPath, cwd: unpackDir });
    const frontendDir = path.join(unpackDir, 'frontend');
    if (!fs.existsSync(frontendDir)) {
        throw new AssemblyRejected('manifest', `unpacked frontend dir missing (${frontendDir})`);
    }
    pruneStaleCache(cacheRoot, identity.code);
    return { identity, frontendDir };
}
