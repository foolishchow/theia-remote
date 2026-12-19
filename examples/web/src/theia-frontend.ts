/**
 * theia-frontend.ts — THE THEIA FRONTEND ARTIFACT: assemble the v2 dist
 * delivery set (research theia-remote-pair-dist §2.3) into a servable
 * frontend dir. This module MATERIALIZES the artifact; serving its assets
 * lives elsewhere (serve-static.ts), keyed off the frontendDir returned here.
 *
 * The shell's consumption face of the delivery set is SLIM (§9 裁定 1: a
 * shell never runs a backend, so it never consumes the backend half):
 * dist = pair.json + frontend.tgz, and that is all this host reads. The
 * backend tar / the launcher install tar stay in the ARTIFACT SOURCE
 * (packages/theia/dist) — they belong to the DEPLOYER's face.
 *
 * ASSEMBLY — load + verify + unpack the SHELL face:
 *   { pair.json(v3) + frontend.tgz }
 * (schemaVersion 3 = v2 + the optional top-level `launcher` block, P-018.)
 * Verify the frontend tar sha256 (byte-level fingerprint) → unpack (node tar
 * lib, NOT a protocol commitment) → entry check. The backend half is NOT
 * verified here — the deployer's face owns it; a shell cannot vouch for
 * bytes it never executes. After unpacking there is deliberately NO
 * re-verification: a verified tar has locked the bytes; local integrity is
 * the deployment env's business. Rejection surface: 'manifest' · 'integrity'.
 *
 * Self-contained BY DESIGN (§6a-2): the v2 validator lives in the consuming
 * shell — NOT in packages/protocol (slated to fold) — see §6a-2's "v2 装配器
 * 写在 examples/web 壳胶水内" decision. node stdlib + artifact dist only.
 */
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import * as fs from 'fs';
import * as path from 'path';
import * as tar from 'tar';

/**
 * The pair's per-platform brand stamps, as the manifest carries them. A shell
 * reads `backends[]` for ONE thing only: the brand stamp to compare the
 * edge's `GET /brand` answer against (in a single-platform dist it equals
 * pair.buildId; in a merged release each platform carries its own —
 * pair.buildId there is the aggregate, a release-level identity, never
 * compared). The tar/sha/entry fields describe the backend half's delivery —
 * the DEPLOYER's face, not read here (§9 裁定 1: shells never run backends).
 */
export interface V2BrandStamp {
    platform: string;
    arch: string;
    buildId?: string;
}

export interface V2LauncherHalf {
    /** P-018 / protocol §1a schemaVersion 3: the edge form's shell-side
     *  assembly face. Present = this delivery set can be assembled in the
     *  EDGE form (a launcher exists for it); absent = the set describes the
     *  pair body only (a shell can then only dial a bare TCP backend, which
     *  §9 declares non-compliant).
     *
     *  CONSUMPTION, NOT SPAWNING: this shell is a PURE ROUTER — it never
     *  spawns anything (edges start independently, `examples/backend`). Its
     *  duty over this block is to READ it and act on the edge it names: point
     *  upstream at the edge, inject Bearer, brand-check at boot (§9 余量 ②,
     *  landed 2026-12-14 — gates G9.1-G9.5). `launcher.sha256` is NOT verified
     *  here: the verifier is the SPAWNER (§1a step 5) = the deployer, because
     *  under §9 裁定 1 no shell ever spawns (gate G2.4d). */
    entry: string;
    sha256: string;
    runtime: { node: string };
    launch: unknown;
    envRequired: string[];
}

export interface V2Manifest {
    schemaVersion: number;
    pair: { buildId: string; version: string };
    frontend: { tar: string; sha256: string; entry: string };
    launcher?: V2LauncherHalf;
    backends?: V2BrandStamp[];
}

export interface AssemblyOk {
    buildId: string;
    frontendDir: string;
    /** the pair's brand stamp this router compares every edge's /brand.buildId
     *  against — the host-platform entry's `buildId`. Undefined when the
     *  manifest carries no matching entry or an old unstamped dist: "check
     *  impossible", never a mismatch (a missing REFERENCE is not a refusal —
     *  the router still serves the frontend it can verify). */
    brandStamp?: string;
}

export class AssemblyRejected extends Error {
    constructor(public readonly reason: 'manifest' | 'integrity', message: string) {
        super(`${reason}: ${message}`);
    }
}

async function sha256(file: string): Promise<string> {
    const h = createHash('sha256');
    await new Promise<void>((resolve, reject) => {
        createReadStream(file).on('data', d => h.update(d)).on('end', () => resolve()).on('error', reject);
    });
    return 'sha256:' + h.digest('hex');
}

/** Load + verify + unpack the dist delivery set. Rejects (sync, before
 *  listening — zero sockets, same idiom as every shell) on manifest /
 *  integrity / platform failures; unpacks into dist/.unpacked/ (wiped and
 *  re-unpacked every start — idempotent, correctness over speed). */
export async function assembleDist(distRoot: string): Promise<AssemblyOk> {
    const manifestPath = path.join(distRoot, 'pair.json');
    let manifest: V2Manifest;
    try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
        throw new AssemblyRejected('manifest', `pair.json unreadable at ${manifestPath} (${e instanceof Error ? e.message : String(e)})`);
    }
    if (manifest.schemaVersion !== 3) {
        throw new AssemblyRejected('manifest', `unsupported schemaVersion ${String(manifest.schemaVersion)} (supported: 3)`);
    }
    // The brand reference: the host-platform entry's stamp, when the manifest
    // carries one. SOFT on purpose — a dist without a matching entry makes the
    // brand check impossible (warn + continue, never a refusal).
    const brandStamp = manifest.backends?.find(b => b.platform === process.platform && b.arch === process.arch)?.buildId;
    // integrity: the half this router SERVES. The backend half is not
    // verified here — the deployer's face (and the deployer-side probe)
    // owns it; a shell cannot vouch for bytes it never executes.
    const tarPath = path.join(distRoot, manifest.frontend.tar);
    if (!fs.existsSync(tarPath)) {
        throw new AssemblyRejected('integrity', `frontend tar missing: ${manifest.frontend.tar}`);
    }
    const actual = await sha256(tarPath);
    if (actual !== manifest.frontend.sha256) {
        throw new AssemblyRejected('integrity', `frontend tar sha256 mismatch (manifest ${manifest.frontend.sha256.slice(0, 19)}…, file ${actual.slice(0, 19)}…)`);
    }
    // unpack: wipe + re-extract the frontend half only (frontend.tgz
    // self-carries its `frontend/` root — no cwd scaffolding needed)
    const unpackDir = path.join(distRoot, '.unpacked');
    fs.rmSync(unpackDir, { recursive: true, force: true });
    fs.mkdirSync(unpackDir, { recursive: true }); // tar's cwd must exist (frontend/ self-carries from frontend.tgz)
    await tar.x({ file: tarPath, cwd: unpackDir });
    const frontendDir = path.join(unpackDir, 'frontend');
    if (!fs.existsSync(frontendDir)) {
        throw new AssemblyRejected('manifest', `unpacked frontend dir missing (${frontendDir})`);
    }
    return { buildId: manifest.pair.buildId, frontendDir, brandStamp };
}
