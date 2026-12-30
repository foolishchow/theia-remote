/**
 * build.mjs — bundle the theia-remote-server launcher into a SINGLE executable.
 *
 * Produces bin/theia-remote-server: one self-contained node script with
 * commander + yaml bundled in (platform-independent, no node_modules needed at
 * the install root). Runs on any `node` >= the config's backend.node.min (NOT
 * bundled — owner decision 2026-12-10). The shebang banner makes it directly
 * executable once `chmod +x`.
 *
 * Disciplines:
 *   - format 'cjs' + a `.cjs` extension: commander is CJS, and Node MUST load a
 *     `.cjs` file as CommonJS (an extensionless bin with a shebang gets ESM-
 *     detected from its syntax, which breaks commander's require() and
 *     import.meta.url). `.cjs` sidesteps all extension/`"type"` ambiguity.
 *   - minify: OFF — the launcher is tiny and a readable artifact is easier to
 *     trust/debug on an installed machine.
 *   - deterministic: same source ⇒ same bytes (no timestamps) — keeps the
 *     install tar reproducible (mirrors pack-dist's noMtime discipline).
 */
import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outfile = join(here, 'bin', 'theia-remote-server.cjs');

await mkdir(dirname(outfile), {recursive: true});
await build({
    entryPoints: [join(here, 'src', 'cli.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    // Shebang on line 1 so the artifact is directly executable (chmod +x). Note
    // esbuild itself shims `import.meta.url` for cjs output — no manual shim needed
    // (a literal `import.meta` in a .cjs file is a SyntaxError).
    banner: {js: '#!/usr/bin/env node'},
    minify: false,
    sourcemap: false,
    legalComments: 'none',
});
console.log(`[launcher] bundled → bin/theia-remote-server`);
