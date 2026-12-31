#!/usr/bin/env node
// @ts-check
/**
 * download-plugins.mjs — builtin plugins 环境供给(install 层;P-013 的下载面)
 *
 * 为什么不用 `theia download:plugins`(AGENTS 曾实录两硬伤):
 *   1. 其 requestService 不读代理环境变量 —— 本机 github/open-vsx 须走
 *      127.0.0.1:7890(AGENTS §网络),直连卡死/超时(900s 两连的真凶);
 *   2. 集合包(vscode-builtin-extensions tar.gz)的 already-downloaded 检查按条目名
 *      查 plugins/<key>/ 目录,而集合包解开是 89 个散目录 → 每次全量重下。
 *
 * 本脚本(解包语义与 theia 下载器对齐,布局零漂移):
 *   - 下载走 curl。代理:HTTPS_PROXY/https_proxy 环境变量优先;未设且
 *     127.0.0.1:7890 可达则自动借用(本机纪律);否则直连(CI runner 即直连)。
 *   - .vsix/.theia → 解压到 plugins/<key>/(zip 原样,extension/ 等内部结构保留);
 *     tar.gz 且内容全为 .vsix(集合包)→ 每个 <name>.vsix 解到 plugins/<去后缀名>/;
 *     普通 tar.gz → 整包解到 plugins/<key>/。消费面(pack-dist readdir /
 *     探针 local-dir:./plugins/<name>)零改动。
 *   - 幂等(per-entry marker + 输出在场校验,自愈):每条目 marker 记录
 *     { key, url, out },out 全在场才跳过;删输出/单删 marker 都触发重下。
 *     刻意不以「目录在场」作跳过依据:集合包 92 成员里含与显式条目同名的
 *     目录(vscode.git/git-base/typescript-language-features),若按目录跳过,
 *     集合包的影子版本会屏蔽显式清单(旧树 1.108.2 错位即此成因,theia
 *     下载器同病)。强制全量重下:删 .plugin-dl。
 *   - 刻意不做 extension-pack/extensionDependencies 的 open-vsx 自动解析
 *     (theia 下载器的隐藏网络面,且是向产物集掺入未声明内容的反模式):历史实录
 *     97 = 89 集合 + 8 显式,自动解析零新增。将来加插件 → 往 theiaPlugins 加显式
 *     条目(可复现供给,显式清单即真相)。
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';
import extract from 'extract-zip'; // root node_modules 既有依赖(零新增;pack-dist 同款纪律)

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(__dirname, '..');
const PLUGINS = join(PKG_ROOT, 'plugins');
const DL = join(PKG_ROOT, '.plugin-dl');   // 临时下载区 + 幂等标记(plugins/ 外!)
const MARKERS = join(DL, 'ok');
const TMP = join(DL, 'tmp');

const die = (msg) => { console.error(`[download-plugins] ${msg}`); process.exit(1); };

/** 代理:环境变量优先;未设且本地 7890 可达则借用;否则直连 */
function detectProxy() {
    const fromEnv = process.env.HTTPS_PROXY || process.env.https_proxy
        || process.env.HTTP_PROXY || process.env.http_proxy;
    if (fromEnv) return Promise.resolve(fromEnv);
    return new Promise((resolve) => {
        const s = net.connect(7890, '127.0.0.1');
        const no = () => { s.destroy(); resolve(null); };
        s.setTimeout(500, no);
        s.on('connect', () => { s.destroy(); resolve('http://127.0.0.1:7890'); });
        s.on('error', no);
    });
}

/** curl 下载到文件(走代理;重试交给 curl) */
function curl(url, out, proxy) {
    return new Promise((resolve, reject) => {
        const args = ['-fsSL', '--retry', '2', '--connect-timeout', '20',
            '-o', out, ...(proxy ? ['-x', proxy] : []), url];
        const p = spawn('curl', args, { stdio: ['ignore', 'ignore', 'inherit'] });
        p.on('error', (e) => reject(new Error(`curl 不可用(${e.code}):本脚本依赖 curl 做代理下载`)));
        p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`curl exit ${code}: ${url}`))));
    });
}

/** tar.gz 解包:集合包(内容全 .vsix)按成员解到 plugins/<去后缀名>/ 并返回
 *  成员清单;普通包整解到 plugins/<key>/。返回 { bundle, members } 供幂等 marker。 */
async function unpackTarGz(key, tmpFile) {
    const files = [];
    await tar.t({
        file: tmpFile,
        onentry: (e) => { if (e.type === 'File') files.push(e.path); },
    });
    if (files.length > 0 && files.every((p) => p.endsWith('.vsix'))) {
        // 集合包(vscode-builtin-extensions):每个 <name>.vsix → plugins/<去后缀名>/
        const tmpDir = join(TMP, 'bundle');
        await rm(tmpDir, { recursive: true, force: true });
        await mkdir(tmpDir, { recursive: true });
        await tar.x({ file: tmpFile, cwd: tmpDir });
        const members = [];
        for (const f of files) {
            const id = basename(f).replace(/\.vsix$/, '');
            await extract(join(tmpDir, f), { dir: join(PLUGINS, id) });
            members.push(id);
            console.log(`  + ${id}`);
        }
        await rm(tmpDir, { recursive: true, force: true });
        return { bundle: true, members };
    }
    // 普通 tar.gz → 整包解到 plugins/<key>/(theia 同语义)
    const target = join(PLUGINS, key);
    await mkdir(target, { recursive: true });
    await tar.x({ file: tmpFile, cwd: target });
    return { bundle: false, members: null };
}

/** 条目幂等判定:marker 记录 { key, url, out },out 全在场才算齐。 */
function entryDone(markerPath) {
    try {
        const m = JSON.parse(readFileSync(markerPath, 'utf8'));
        const outs = Array.isArray(m.out) ? m.out : [m.out];
        return outs.length > 0 && outs.every((d) => existsSync(join(PLUGINS, d)));
    } catch {
        return false;
    }
}

async function main() {
    const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'));
    const entries = Object.entries(pkg.theiaPlugins || {}).filter(([, v]) => typeof v === 'string');
    if (entries.length === 0) die('package.json 无 theiaPlugins 条目');
    await mkdir(PLUGINS, { recursive: true });
    await mkdir(MARKERS, { recursive: true });
    await mkdir(TMP, { recursive: true });
    const proxy = await detectProxy();
    console.log(`[download-plugins] proxy = ${proxy || '(direct)'}`);
    for (const [key, url] of entries) {
        if (!(url.endsWith('.vsix') || url.endsWith('.theia') || url.endsWith('.tar.gz'))) {
            die(`'${key}' 不支持的类型:${url}(仅 .vsix/.theia/.tar.gz)`);
        }
        const marker = join(MARKERS, key.replace(/[^\w.-]/g, '_') + '.json');
        if (entryDone(marker)) {
            console.log(`- ${key}: already downloaded - skipping`);
            continue;
        }
        const tmpFile = join(TMP, key + (url.endsWith('.tar.gz') ? '.tar.gz' : '.vsix'));
        await rm(tmpFile, { force: true });
        console.log(`↓ ${key}: ${url}`);
        try {
            await curl(url, tmpFile, proxy);
            if (url.endsWith('.tar.gz')) {
                const r = await unpackTarGz(key, tmpFile);
                await writeFile(marker, JSON.stringify({ key, url, out: r.bundle ? r.members : [key] }, null, 2) + '\n');
            } else {
                await extract(tmpFile, { dir: join(PLUGINS, key) });
                await writeFile(marker, JSON.stringify({ key, url, out: [key] }, null, 2) + '\n');
            }
        } catch (e) {
            die(`${key}: ${e.message}\n  (本机须走代理:HTTPS_PROXY=http://127.0.0.1:7890;CI runner 直连)`);
        }
        await rm(tmpFile, { force: true });
    }
    await rm(TMP, { recursive: true, force: true });
    // 期望目录集 = 各条目 marker 里记的 `out` 并集(集合包解出 N 个成员 + 普通条目 1 个),
    // **派生**而非硬编码计数。硬编码会在一种变更上说假话:把"覆盖钉"并回集合版本时,
    // 目录名不变、计数不变、内容全变(2026-12-18 实测:三条 1.79.0 覆盖钉并回 1.108.2,
    // 97 还是 97)。派生之后"缺"和"多"都是两个方向的事实,而不是一个数字对不上。
    const expected = new Set();
    for (const marker of await readdir(MARKERS)) {
        if (!marker.endsWith('.json')) continue;
        const m = JSON.parse(readFileSync(join(MARKERS, marker), 'utf8'));
        for (const name of m.out ?? []) expected.add(name);
    }
    const names = (await readdir(PLUGINS)).sort();
    const missing = [...expected].filter(name => !names.includes(name)).sort();
    const extra = names.filter(name => !expected.has(name));
    const note = missing.length || extra.length
        ? `(期望 ${expected.size};缺 ${missing.length}${missing.length ? ': ' + missing.join(',') : ''};` +
          `多 ${extra.length}${extra.length ? ': ' + extra.join(',') : ''} —— 显式清单之外有面在动,先查再继续)`
        : '(与声明清单一致)';
    console.log(`[download-plugins] plugins/ = ${names.length} 个目录 ${note}`);
}

await main();
