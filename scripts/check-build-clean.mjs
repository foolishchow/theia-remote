#!/usr/bin/env node
/**
 * check-build-clean.mjs — 每一半自己清自己的输出(build-clean-step,2026-12-31)。
 *
 * 判据不是「code 相等」(`code` 由源码派生,两次当然相等 —— 那正是缺陷看起来不存在的
 * 原因),而是**文件系统**:一个上游删掉的入口留下的残骸,必须在下一次铸的时候消失;
 * 而**不是这一半写的**文件(脚手架产出的 `index.html`)必须活下来。
 *
 * 变异实测:往清单里塞一条不存在的入口 + 在磁盘上真的造出那个文件,然后跑一次
 * browser 半。残骸必须消失、入口必须还在。
 *
 * Usage: node scripts/check-build-clean.mjs   (exit 1 on any violation)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(ROOT, 'packages', 'theia', 'lib');
const FRONTEND = path.join(LIB, 'frontend');
const STAMP = path.join(LIB, '.browser-outputs.json');
const FOREIGN = 'index.html'; // 脚手架(build-theia)写,不是 browser 半写
const STALE = 'frontend/stale-entry.js';

const violations = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
    if (!ok) violations.push(name);
};

if (!fs.existsSync(STAMP)) {
    console.log('[check-build-clean] skipped — no browser output stamp (run `make build` first)');
    process.exit(0);
}

const before = fs.readdirSync(FRONTEND).sort();
const stampBefore = JSON.parse(fs.readFileSync(STAMP, 'utf8'));

// ① 一个普通的半目标铸:清单必须被重写,且**幂等**(两次的清单逐字相同)
execFileSync('make', ['build-frontend'], { cwd: ROOT, stdio: 'pipe' });
const stampAfter = JSON.parse(fs.readFileSync(STAMP, 'utf8'));
check('the browser half rewrites its output stamp on every build',
    Array.isArray(stampAfter) && stampAfter.length > 0, `${stampAfter.length} file(s)`);
check('the stamp is stable across two identical builds',
    JSON.stringify(stampBefore) === JSON.stringify(stampAfter));
check('the scaffolding file is NOT in the stamp (it is not this half\'s output)',
    !stampAfter.some((r) => r === `frontend/${FOREIGN}`));

// ② 变异:塞一条"上次写过、这次不再写"的入口
fs.writeFileSync(path.join(LIB, STALE), 'console.log("stale entry left behind");\n');
fs.writeFileSync(STAMP, JSON.stringify([...stampAfter, STALE], null, 2) + '\n');
execFileSync('make', ['build-frontend'], { cwd: ROOT, stdio: 'pipe' });

check('a stale entry left behind by a deleted upstream entry is cleaned',
    !fs.existsSync(path.join(LIB, STALE)));
check('the scaffolding file survives the clean (it is restored, not re-emitted)',
    fs.existsSync(path.join(FRONTEND, FOREIGN)));
const after = fs.readdirSync(FRONTEND).sort();
check('the output directory is back to exactly what the build produced',
    JSON.stringify(after) === JSON.stringify(before));
const stampFinal = JSON.parse(fs.readFileSync(STAMP, 'utf8'));
check('the stale entry is gone from the stamp too',
    !stampFinal.includes(STALE));

if (violations.length) {
    console.error(`[check-build-clean] ${violations.length} failed`);
    process.exit(1);
}
console.log('[check-build-clean] ok — the half cleans what it wrote and keeps what it did not');
