#!/usr/bin/env node
/**
 * check-allow-scripts.mjs — `allowScripts` 是**版本键控**的,而版本会漂。
 *
 * npm 11 的 `allowScripts` 按 `name@version` 精确匹配(root package.json)。依赖一
 * 升级,旧键就再也匹配不上 —— 后果不是报错,是那个包的 install script **静默跳过**
 * (只有一行 warning),原生模块不构建,直到某天运行时炸。本轮踩过两次:
 * `msgpackr-extract@3.0.4` → `@3.0.7`、`puppeteer@25.1.0` → `@25.17.0`。
 *
 * 两道判据:
 *   ① 每个 `name@version` 键,锁文件必须解析到那个**精确**版本(键陈旧 ⇒ FAIL)。
 *   ② 锁文件里每个 `hasInstallScript` 的包,必须被某个键覆盖 —— 没覆盖的进
 *      KNOWN_UNCOVERED(今天两个,都不影响交付),**新出现的直接 FAIL**。
 *
 * Usage: node scripts/check-allow-scripts.mjs   (exit 1 on any violation)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

/** 已知未覆盖的 install script(交付目标只有 nsis,mac/win 之外的东西不碰它们)。 */
const KNOWN_UNCOVERED = new Set([
    'electron-winstaller@5.4.0',
    '@vscode/windows-ca-certs@0.3.4',
]);

const violations = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
    if (!ok) violations.push(name);
};

const allow = pkg.allowScripts ?? {};
const keys = Object.keys(allow);

// 锁文件里每个包的解析版本(按包名索引)
const resolved = new Map();
for (const [entry, meta] of Object.entries(lock.packages ?? {})) {
    if (!entry.includes('node_modules/')) continue;
    const name = entry.slice(entry.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!resolved.has(name)) resolved.set(name, new Set());
    resolved.get(name).add(meta.version);
}

// ① 键是否还对得上锁文件(陈旧键 ⇒ 那个包的 install script 静默跳过)
for (const key of keys) {
    const at = key.lastIndexOf('@');
    const name = at > 0 ? key.slice(0, at) : key;
    const want = at > 0 ? key.slice(at + 1) : null;
    const got = resolved.get(name);
    if (!got) {
        check(`allowScripts key resolves: ${key}`, false, 'the lock resolves no package by that name');
        continue;
    }
    if (want === null) {
        check(`allowScripts key resolves: ${key}`, true, 'name-only (covers any version)');
        continue;
    }
    check(`allowScripts key resolves: ${key}`, got.has(want),
        got.has(want) ? '' : `the lock resolves ${name}@${[...got].join(' / ')} — the key is stale, the install script is skipped`);
}

// ② 锁文件里每个 install script 是否被覆盖
const withScript = [];
for (const [entry, meta] of Object.entries(lock.packages ?? {})) {
    if (!meta.hasInstallScript) continue;
    if (!entry.includes('node_modules/')) continue; // 根 package 自己(postinstall)
    const name = entry.slice(entry.lastIndexOf('node_modules/') + 'node_modules/'.length);
    withScript.push(`${name}@${meta.version}`);
}
const uncovered = [];
for (const full of withScript.sort()) {
    const at = full.lastIndexOf('@');
    const name = full.slice(0, at);
    const version = full.slice(at + 1);
    const covered = keys.some((k) => {
        const kat = k.lastIndexOf('@');
        if (kat <= 0) return k === name; // name-only key
        return k.slice(0, kat) === name && k.slice(kat + 1) === version;
    });
    if (covered) continue;
    if (KNOWN_UNCOVERED.has(full)) {
        console.log(`NOTE  uncovered install script (known): ${full}`);
        continue;
    }
    uncovered.push(full);
}
check('every install script in the lock is covered by a key (or is a known exception)',
    uncovered.length === 0,
    uncovered.length ? `new uncovered: ${uncovered.join(', ')} — add a key or add it to KNOWN_UNCOVERED` : '');

// ③ 已知例外不许悄悄消失(它要是被修了,这里应该提醒把它从名单里删掉)
for (const known of KNOWN_UNCOVERED) {
    if (withScript.includes(known)) continue;
    check(`known exception still exists in the lock: ${known}`, false, 'remove it from KNOWN_UNCOVERED');
}

if (violations.length) {
    console.error(`[check-allow-scripts] ${violations.length} failed`);
    process.exit(1);
}
console.log(`[check-allow-scripts] ok — ${keys.length} key(s) match the lock, ${withScript.length} install script(s) accounted for`);
