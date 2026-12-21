#!/usr/bin/env node
/**
 * normalize-src-gen.mjs — 生成物行尾归一(LF)。
 *
 * 为什么这是构建装置的事,不是洁癖:
 * `@theia/application-manager` 的 frontend-generator 用 `os.EOL` 拼前端模块清单
 * (1.78 upstream 行为),于是 Windows 上 `src-gen/frontend/index.js` 带 CRLF。
 * 这个文件是 bundle 的入口 ⇒ 它的原文进 `bundle.js.map` 的 `sourcesContent`
 * ⇒ map 字节变 ⇒ frontend.tgz 变 ⇒ 同一份提交在两个平台上铸出两份字节不同的产物,
 * 协议 §1a 的「同一 `code` 重发时前端 tar 逐字节相同」当场失效。
 *
 * 实测(2026-12-19 首发预演):win32 的 `bundle.js.map` 比 linux/mac 大 2286 字节,
 * 其中 43 字节来自这一个生成文件 —— 跨平台三元组校验把 release 拦了下来。
 * 仓库侧的对应修复是 `.gitattributes`(工作树一律 LF);生成侧归这里,因为
 * src-gen/ 不在 git 里,`.gitattributes` 管不到它。
 *
 * 判据:`src-gen/` 下的**文本**文件一律 LF。二进制(含 NUL 字节)跳过。
 * 幂等:已是 LF 则不写盘;收据只报真改了的。
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SRC_GEN = join(PACKAGE_ROOT, 'src-gen');

function walk(dir) {
    let out = [];
    let names;
    try {
        names = readdirSync(dir);
    } catch {
        return out;
    }
    for (const name of names.sort()) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) out = out.concat(walk(full));
        else if (st.isFile()) out.push(full);
    }
    return out;
}

let files = 0;
let rewritten = 0;
let lines = 0;
for (const file of walk(SRC_GEN)) {
    files += 1;
    const raw = readFileSync(file);
    if (raw.includes(0)) continue; // 二进制:不碰
    const crlf = raw.toString('latin1').split('\r\n').length - 1;
    if (crlf === 0) continue;
    const text = raw.toString('utf8');
    writeFileSync(file, text.split('\r\n').join('\n'));
    rewritten += 1;
    lines += crlf;
}

// 收据在 macOS/Linux 上恒为 "0" —— 那正是它该说的话:归一化不是平台特例,
// 是把「Windows 上也会得到 LF」这件事说死。
console.log(`[normalize-src-gen] ${files} file(s) scanned, ${rewritten} rewritten (${lines} CRLF line(s)) → LF`);
