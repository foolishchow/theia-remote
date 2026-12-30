#!/usr/bin/env node
// @ts-check
/**
 * preflight.mjs — build 入口预检(make build 的第一个 prereq)
 *
 * 只查一件事:node_modules 在场与否。缺失时 `theia generate` 报的是裸
 * command not found / ENOENT(不可读),这里换成一句人话 + 指路。
 * 刻意不查:plugins(pack-backend 自动供给,B3)、浏览器(探针自含解析 ——
 * 独立复现原则,谁消费谁守卫)。
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(ROOT, 'node_modules'))) {
    console.error('[preflight] 缺 node_modules —— 先 make install(npm ci + rebuild + plugins 下载)。');
    process.exit(1);
}
