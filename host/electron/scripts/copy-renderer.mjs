#!/usr/bin/env node
/**
 * copy-renderer.mjs — the renderer half of the build. tsc only compiles the .ts sources
 * (src/main) → lib/; the renderer files (the preloads + the
 * server-list / server-modify documents) are JS/HTML and move verbatim into
 * lib/renderer/ (R-B06:
 * the process boundary must be visible in the OUTPUT layout too —
 * lib/main/*.js vs lib/renderer/*).
 * The renderer constants in src/main/main.ts point at lib/renderer/*; this
 * step is what keeps them true after every build.
 */
import { cpSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(__dirname, '..', 'src', 'renderer');
const DST = resolve(__dirname, '..', 'lib', 'renderer');
mkdirSync(DST, { recursive: true });
cpSync(SRC, DST, { recursive: true });
console.log(`[copy-renderer] ${SRC} → ${DST}`);
