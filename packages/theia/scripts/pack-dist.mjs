#!/usr/bin/env node
// @ts-check
/**
 * pack-dist.mjs — pair-dist 打包步(确定性打包纪律:同源产物 → 同 tar 哈希)
 *
 * 将 lib/ 产物打包为交付物集(tar 集 + v2 清单)。pack 拆半(B+ 的 pack 层延伸 ——
 * 纯装配:只消费 lib/ 与既有产物,不触发任何 bundle):
 *
 *   node scripts/pack-dist.mjs                     # 全量:三个 tar + pair.json
 *   node scripts/pack-dist.mjs --half frontend      # 仅 frontend.tgz(消费 lib/frontend)
 *   node scripts/pack-dist.mjs --half backend      # 仅 backend tar + 安装 tar(消费
 *                                                  #   lib/backend + lib/webview +
 *                                                  #   lib/prebuilds + plugins/ + launcher bin)
 *   node scripts/pack-dist.mjs --manifest          # 仅 dist/pair.json(buildId + 既有 tar 的 sha)
 *   node scripts/pack-dist.mjs --merge --out <dir> <distA> <distB> …
 *                                                  # release 终装配:合并各平台 dist
 *                                                  #   (pair.json + tar),跨平台 buildId 聚合 +
 *                                                  #   frontend 三元组对账(github-prepare P-1.4)
 *                                                  #   不触 lib/STAGE,纯消费既有交付物
 *
 * 半模式产出的 tar 与全量模式逐字节相同(同 walkSorted 排序 + 同 filters)。
 * 拆半动因:frontend 半迭代无需重打 backend/plugins staging(≈245MB),backend
 * 迭代无需重打 frontend。pair.json 是聚合面(buildId = f(三件:lib/ 两半 + bin/ launcher))→ 归
 * --manifest / 全量;单独 pack-backend 不更新它(输出里有提示)。
 *
 * 注意:lib/webview 由 browser 半产出(gen-esbuild.browser 的 copy 插件),却入
 * backend tar —— pack-backend 隐含「build-frontend 跑过」;缺它时守卫报错指路。
 * 同理 plugins/ 是 install 层供给(make install / make plugins),pack-backend
 * 只消费不下载;缺失时守卫报错指路。
 *
 * 纪律(打包定稿):
 *   - 确定性 tar(重铸纪律的 tar 层延伸):排序文件列表 + portable 头 + noMtime —— 同源
 *     lib/ 必产相同 tar 哈希(buildId 幂等复证的 tar 版);任何不确定因素(mtime/uid/顺序)
 *     都会击穿 buildId 复证,改打包器/选项前先想这条。
 *   - 打包器 = node 侧统一库 tar@7(root node_modules,零新增依赖),跨平台同 flag;
 *     不用系统 tar(win/darwin = bsdtar,flag 语义与 GNU 不同)。
 *   - v1 根 pair.json 保持不动(壳/探针消费面 v1 兼容;dist v2 = 交付物,消费面迁移后行)。
 *   - entry 口径 = 相对 tar 解包根:frontend/index.html、lib/backend/main.js
 *     (lib 层不可省 —— Theia 生成器 src-gen/backend/server.js 顶部硬编码
 *     `process.env.THEIA_APP_PROJECT_PATH = path.resolve(__dirname,'..','..')`
 *     (无条件赋值,覆盖外部 env),projectPath = entry 上两级;entry 平铺在
 *     `<root>/backend/` 时上两级 = 解包根的父目录 → webview 静态根(同为硬编码
 *     `projectPath/lib/webview/pre`,plugin-ext plugin-service.js)全错位。tar
 *     布局必须保持 Theia 假设的 app-root 层级 `<root>/lib/backend`,与协议 §1a
 *     v1 例的 entry `lib/backend/main.js` 同口径 —— 平铺是实现漂移,2026-12-11
 *     gpui demo webview 404 实证后归位)。
 *   - buildId 独立计算(原 gen-pair-manifest 的派生算法逐字照搬:
 *     'b-' + sha256(frontendAgg + backendAgg).slice(0,12) — same source,
 *     same id; the v1 root pair.json generation step is RETIRED with the
 *     protocol fold §6a-2 ③: all four shells consume the v2 dist now).
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync, rmSync, statSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(__dirname, '..');
const LIB = join(PKG_ROOT, 'lib');
const DIST = join(PKG_ROOT, 'dist');
const STAGE = join(DIST, '.stage');

// --- mode(--half frontend|backend / --manifest / --merge / 缺省全量)-------
const argv = process.argv.slice(2);
const MERGE = argv.includes('--merge'); // release 终装配路径(P-1.4;不触 lib/STAGE)
const HALF = argv.includes('--half') ? argv[argv.indexOf('--half') + 1] : null;
const MANIFEST_ONLY = argv.includes('--manifest');
if (!MERGE && !MANIFEST_ONLY && HALF !== null && HALF !== 'frontend' && HALF !== 'backend') {
    console.error(`[pack-dist] 未知 --half "${HALF}"(frontend|backend)`);
    process.exit(1);
}
const MODE = MERGE ? 'merge' : MANIFEST_ONLY ? 'manifest' : HALF ?? 'full';

const LAUNCHER_BIN = join(PKG_ROOT, '..', 'launcher', 'bin', 'theia-remote-server.cjs');
const PLUGINS_SRC = join(PKG_ROOT, 'plugins');
const NODE_MAJOR = process.versions.node.split('.')[0];
// 运行时门槛 = **产品承诺面**,不是构建机的副产品(theia-version-align R-002b)。
// 它原本是 `min: ${NODE_MAJOR}`:同一份源码在 node 22 的机器上铸出就把 22 写进安装
// 契约、在 node 24 上就写 24 —— 换一台构建机 = 换一份对外承诺,而这条承诺是**硬闸**
// (launcher: "node >= 24 required, found 22.x")。承诺必须显式、必须实测:
//   实测(2026-12-18,A-020):1.78 的重铸后端在 node 22.23.3 上起得来 —— edge ready、
//   webview vhost 200、backend.log 无 error。**但"起得来"不是"整面测过"**:三探针
//   (95 gate)全部跑在构建机 node 24 上,插件宿主 / pty / ripgrep 这些面在 22 上没有
//   一轮实测。所以承诺取 24(与上游测试面一致),在这里写死。
//   要降到 22:先在 22 上跑一轮 7/33/55 全绿,再改这个常量 —— 不是反过来。
const NODE_RUNTIME_FLOOR = 24;
if (Number(NODE_MAJOR) < NODE_RUNTIME_FLOOR) {
    console.error(`[pack-dist] 构建机 node ${NODE_MAJOR} 低于运行时门槛 ${NODE_RUNTIME_FLOOR} —— 不能铸出承诺 ${NODE_RUNTIME_FLOOR} 的产物再假装它验过`);
    process.exit(1);
}
const platform = `${process.platform}-${process.arch}`;
const pkgVersion = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version;

function requirePath(absPath, hint) {
    if (!existsSync(absPath)) {
        console.error(`[pack-dist] 缺 ${relative(PKG_ROOT, absPath)} —— ${hint}`);
        process.exit(1);
    }
}
const PLUGINS_HINT = 'builtin 插件(install 层供给,gitignored)—— 先 make install(或增量 make plugins)。';
const LAUNCHER_HINT = '先 make build-launcher(npm --prefix packages/launcher run build)。';
// 各模式消费面(缺失 = 人话报错指路,不再裸 ENOENT):
if (MODE === 'frontend' || MODE === 'full') {
    requirePath(join(LIB, 'frontend'), '先 make build-frontend。');
}
if (MODE === 'backend' || MODE === 'full') {
    requirePath(join(LIB, 'backend'), '先 make build-backend。');
    // brand 印记:server.yaml 盖 pair buildId(= f(三件:lib/ 两半 + bin/ launcher)聚合,与
    // pair.json 同源同值)—— 安装 tar 携带产物对身份,frontend 半须在场:
    requirePath(join(LIB, 'frontend'), 'brand 印章 = pair buildId(三件聚合)—— 先 make build-frontend。');
    // webview 由 browser 半产出(gen-esbuild.browser 的 copy 插件)却入 backend tar:
    requirePath(join(LIB, 'webview'), 'lib/webview 由 browser 半产出 —— 先 make build-frontend。');
    requirePath(join(LIB, 'prebuilds'), 'lib/prebuilds 由 node 半产出 —— 先 make build-backend。');
    requirePath(PLUGINS_SRC, PLUGINS_HINT);
    requirePath(LAUNCHER_BIN, LAUNCHER_HINT);
}
if (MODE === 'manifest' || MODE === 'full') {
    requirePath(join(LIB, 'frontend'), '先 make build-frontend。');
    requirePath(join(LIB, 'backend'), '先 make build-backend。');
    requirePath(PLUGINS_SRC, PLUGINS_HINT);
    // P-018:清单要盖 launcher 块(entry/sha256/runtime/launch)—— 两种模式都需它的字节
    requirePath(LAUNCHER_BIN, LAUNCHER_HINT);
    if (MODE === 'manifest') {
        requirePath(join(DIST, 'frontend.tgz'), '先 make pack-frontend(或全量 make pack)。');
        requirePath(join(DIST, `backend-${platform}.tar.gz`), '先 make pack-backend(或全量 make pack)。');
    }
}

async function fileSha256(file) {
    const h = createHash('sha256');
    await new Promise((resolve, reject) => {
        createReadStream(file).on('data', d => h.update(d)).on('end', resolve).on('error', reject);
    });
    return 'sha256:' + h.digest('hex');
}

/** 深度收集相对路径并排序(确定性 tar 的顺序面) */
async function walkSorted(root, rel = '') {
    const out = [];
    const dir = join(root, rel);
    for (const name of (await readdir(dir)).sort()) {
        // rel='.'（方案 A 打整个 STAGE）时归一化：去 `./` 前缀，tar 条目为
        // `lib/backend/...`、`plugins/...`（无 `./`），与 entry `lib/backend/main.js` 口径一致。
        const r = rel && rel !== '.' ? `${rel}/${name}` : name;
        const s = await stat(join(root, r));
        if (s.isDirectory()) {
            out.push(...(await walkSorted(root, r)));
        } else {
            out.push(r);
        }
    }
    return out;
}

// B1:frontend 交付 tar 改为 gzip 整体压缩(`.tgz`)。node-tar 7 的 gzip 是确定性
// 的(portable + noMtime 已固定头,压缩层同源 lib 必产同字节 → buildId/sha256 幂等
// 复证保持)。壳侧 `tar.x` 自动识别 gzip(实测),pair.json 指向 `.tgz` 名 + 其真实
// sha256,壳零改动。backend tar 保持未压缩(node_modules 多为已压缩内容,gzip 收益
// 微,且改动面收敛到 frontend)。
async function pack(stageSubdir, tarName, { gzip = false } = {}) {
    const tarFile = join(DIST, tarName);
    const entries = await walkSorted(STAGE, stageSubdir);
    await tar.c({ file: tarFile, cwd: STAGE, portable: true, noMtime: true, ...(gzip ? { gzip: true } : {}) }, entries);
    return { tar: tarName, sha256: await fileSha256(tarFile) };
}

async function sizeMB(file) {
    const s = await stat(file);
    return (s.size / 1024 / 1024).toFixed(1);
}

// --- buildId derivation (verbatim from the retired gen-pair-manifest:
// same aggregation, same id — re-cast discipline intact) -------------------
function walkDir(dir, rel = '') {
    const out = [];
    for (const name of readdirSync(join(dir, rel)).sort()) {
        const r = rel ? `${rel}/${name}` : name;
        if (statSync(join(dir, r)).isDirectory()) {
            out.push(...walkDir(dir, r));
        } else {
            out.push(r);
        }
    }
    return out;
}
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
function treeIntegrity(dir, { excludeMaps = false, excludeNative = false } = {}) {
    const files = walkDir(dir).filter((f) => (!excludeMaps || !f.endsWith('.map'))
        && (!excludeNative || !f.startsWith('native/')));
    const aggregate = files.map((f) => `${f}:${sha256(readFileSync(join(dir, f)))}`).join('\n');
    return `sha256:${sha256(Buffer.from(aggregate, 'utf8'))}`;
}
function computeBuildId() {
    // buildId = 源内容 id(§1a「幂等——同内容 = 同 buildId」)。
    //
    // 排除面,逐项(两项都不是「顺手加个 filter」,各有裁定与前提):
    //  - **sourcemaps:前端半不排除 = 裁定(2026-12-14);后端半仍排除(历史)。**
    //    早先的排除理由是真的:map 的 `sources[]` 记的是**绝对 file:// URL**
    //    (@theia/bundle-plugin 的 sourceMapPathsPlugin 为本地调试故意如此),于是
    //    检出路径进了 map 字节,同一份源码换个路径重铸 = 新 buildId。那个前提已被
    //    `packages/theia/esbuild.mjs` 的 sourcemap 归一化消掉(本仓根前缀 →
    //    `webpack://theia-remote/` 命名空间),map 字节因此**跨机 / 跨检出路径确定**
    //    (复证:同一份源码在 /tmp/relocated/... 重铸,27 个 esbuild 产物 0 字节差异)。
    //    既然可复现,map 就没有理由出局 —— 它只会跟着源码一起变(源码变 ⇒ bundle 与
    //    map 同变),不带来额外噪声;而把它留在面内,顺带让「只改 map 的重铸」
    //    也如实跳到新 buildId。
    //    ⚠ 这条裁定**以那条归一化为前提**:谁把归一化拿掉(或换个会把绝对路径写回
    //    map 的打包器),map 就重新把检出路径带进 id,本条当场失效。自检 = AGENTS.md
    //    「产物重铸纪律」里那条「构建机路径不得进三件」的 grep。
    //    后端半的 excludeMaps 是归一化**之前**定的,如今同样不再必要;保留只是因为它
    //    拿掉也只换来一次无收益的 buildId 跳 —— 下次为别的理由动这条线时顺手对齐。
    //  - lib/backend/native/*(环境构建/下载的二进制:drivelist 的 prebuilt 对本
    //    node ABI 无发行资产(404)→ postinstall 回退本地 gyp 构建 → Mach-O 字节
    //    每次 install 不同;且平台相关。同源同 id 须跨机器/install/平台成立 →
    //    不入 id(owner 裁决 2026-12-12)。交付 tar 的 sha256(pair.json
    //    backends[].sha256)仍如实记录它们 —— 漂移仍在,只是不再污染 id。)
    //
    // 派生面 = **三件**(owner 裁决 2026-12-14):`lib/frontend` + `lib/backend` + `bin/`
    // launcher bundle。launcher 是装配面本身(壳 spawn 并校验它),不入面的实测后果:
    // 只换 launcher 的重铸**不改 buildId**,而一个自洽陈旧 dist(清单与 tar 都旧、
    // launcher 也旧)能静默通过全部装配校验 —— brand 对账只捕「不一致」,捕不到
    // 「一致地陈旧」。入面后 launcher 字节变 ⇒ buildId 必跳,brand 对账重新有效。
    // 代价:全部既有 buildId 变一次(重铸即可,无迁移)。
    const frontendAgg = treeIntegrity(join(LIB, 'frontend'));
    const backendAgg = treeIntegrity(join(LIB, 'backend'), { excludeMaps: true, excludeNative: true });
    // 单文件(esbuild 单 bundle)→ 直接字节指纹,与清单 launcher.sha256 同源。
    const launcherAgg = `launcher:${sha256(readFileSync(LAUNCHER_BIN))}`;
    return 'b-' + sha256(frontendAgg + backendAgg + launcherAgg).slice(0, 12);
}

// —— builtin plugins 清单(P-013;pack 时算好,写进 config/server.yaml 的 env: 块) ——
// 路径相对解包根(local-dir:./plugins/<name>),排序保证确定性;实际 cp 进 tar 在下方 staging。
function defaultPluginsEnv() {
    const pluginNames = readdirSync(PLUGINS_SRC).sort();
    return pluginNames.map((n) => `local-dir:./plugins/${n}`).join(',');
}
// §1a launch contract — **P-018**:backend 的 argv 面已是 launcher 内部面(壳不 spawn backend,
// 协议 §9 裁定 1),故不再入 pair.json(`backends[].launch` 已退役)。这里只剩 pack-dist
// 仍需要从它派生的单个值:写进 config/server.yaml 的默认端口。
// P-013 的两个运行时 env(THEIA_APP_PROJECT_PATH / THEIA_DEFAULT_PLUGINS)同样不再走清单:
// 安装形态下由 config/server.yaml 的 env: 块供给(launcher 读它);直拨裸 backend 的
// 非合规遗留消费方(探针 / examples/backend)自行从解包根推导(同一算式:THEIA_DEFAULT_PLUGINS
// = readdirSync(plugins).sort().map(local-dir:./plugins/<name>).join(','))。
const DEFAULT_PORT = 3000;
// The retired A-route allowlist env (THEIA_REMOTE_IDE_HOSTS) was the only entry;
// with the origin gate removed the launch contract requires no mandatory env.
// P-019 retired the B-route artifact slot too (THEIA_REMOTE_AUTH): judgment lives
// at the edge (§9), so the artifact needs no mandatory env — ever.
const ENV_REQUIRED = [];

// P-018(协议 §1a schemaVersion 3):launcher 的 argv 模板 —— 壳的**唯一**装配输入。
// 与 backend 的 LAUNCH 的实质差别:workspace 是**选项**(`--workspace <dir>`)而非位置参;
// port/hostname 从 backend flags 移到这里(backend 只剩 launcher 内部使用的 --socket-path);
// 新增 dataDir(一机多边缘 = 多数据目录,§9「多用户 = 多边缘」的落点)。
const LAUNCHER_LAUNCH = {
    argv: [],
    flags: {
        '--workspace': '<workspace>',
        '--port': '<port>',
        '--hostname': '<host>',
        '--data-dir': '<dataDir>',
    },
    defaults: {
        '--port': 3000,
        '--hostname': '127.0.0.1',
    },
};

/** 协议 §1a 的顶层 `launcher` 块 —— install 形态的壳侧装配面。
 *  launcher 是平台无关的 JS bundle(单文件,esbuild,commander+yaml 内置),
 *  所以本块是顶层单块、不成条进 backends[](后者按平台)。 */
async function launcherBlock() {
    return {
        entry: 'bin/theia-remote-server',
        sha256: await fileSha256(LAUNCHER_BIN),
        runtime: { node: NODE_RUNTIME_FLOOR },
        launch: LAUNCHER_LAUNCH,
        envRequired: [],
    };
}

// —— staging(tar 布局 = Theia app-root 层级:lib/backend + lib/webview 在解包根
// 的 lib/ 下,prebuilds 与 plugins 平铺 —— 见 stageBackend 内注释与文件头 entry 口径条)——
// map 不入交付物:体积实测 map ≈ 120MB+ 吃光 minify 收益(bundle 30→ 15MB);
// map 产在 lib/(本地/调试可诊断),pack 排除 —— dist = 纯交付物。
// 历史 bug:filter 只拦 `.map`,而 compressAssetsPlugin 产出的 `.map.gz`(不以
// .map 结尾)漏进了 tar(B1 前 21.77MB)。B1 起 frontend 交付改为「去 gz + tar 整体
// gzip」:预压缩 `.gz` 全部不入 staging(整体压缩取代逐文件 gz),`.map.gz` 随之消失;
// 裸 `.map`(sourcemap)按 B1 决定保留进交付物(整体 gzip 会把它压到可接受体积)。
const noMap = src => !src.endsWith('.map');  // backend 半:map 不入交付物(留 lib/ 本地调试)
const noGz = src => !src.endsWith('.gz');   // 去 .gz 连带去掉 .map.gz;frontend 侧只用这个

async function stageFrontend() {
    await mkdir(join(STAGE, 'frontend'), { recursive: true });
    await cp(join(LIB, 'frontend'), join(STAGE, 'frontend'), { recursive: true, filter: noGz });
}

async function stageBackend() {
    await mkdir(join(STAGE, 'lib'), { recursive: true });
    await mkdir(join(STAGE, 'bin'), { recursive: true });
    await mkdir(join(STAGE, 'config'), { recursive: true });
    // backend bundle 落 <解包根>/lib/backend —— Theia 的 app-root 推导是硬编码:
    // src-gen/backend/server.js 顶部无条件写
    // `process.env.THEIA_APP_PROJECT_PATH = path.resolve(__dirname,'..','..')`
    // (覆盖外部 env!),projectPath = entry 上两级。entry 平铺在 <root>/backend/
    // 时上两级 = <root> 的父目录(OS tmpdir / 用户安装目录的父级)→ 一切
    // projectPath 相对路径(webview 静态根 projectPath/lib/webview/pre、
    // app-root package.json/product.json 读取)全错位。lib/ 层 = Theia 假设的
    // app-root 层级,曾因「平铺无 lib 层」约定漂移掉(2026-12-11 gpui demo 首撞
    // /webview/* 全 404 实证归位;协议 §1a v1 例 entry 本就是 lib/backend/main.js)。
    await cp(join(LIB, 'backend'), join(STAGE, 'lib', 'backend'), { recursive: true, filter: noMap });
    // webview 静态根同理 = projectPath/lib/webview/pre(plugin-ext plugin-service.js
    // configure():express.static(path.join(projectPath,'lib','webview','pre'))),
    // 与 lib/backend 同一 projectPath,归同一 lib/ 层。
    await cp(join(LIB, 'webview'), join(STAGE, 'lib', 'webview'), { recursive: true, filter: noMap });
    // prebuilds 保持与 backend bundle 同目录(bundle 内联的 node-pty 经
    // node-gyp-build 解析 <bundleDir>/prebuilds/<platform>-<arch>;源形态的
    // native 件本就 bundle 同目录),随 lib/backend 整体迁移,相对几何不变。
    await cp(join(LIB, 'prebuilds'), join(STAGE, 'lib', 'backend', 'prebuilds'), { recursive: true, filter: noMap });

    // —— plugins(P-013 运行时依赖缺口补齐:builtin 插件入交付集)——
    // backend tar 的 Node 代码本就自包含(webpack 全 bundle,真干净机器零 Cannot find
    // module),唯一缺口 = builtin plugins:不部署则 webview/终端/语言等功能面全不暴露
    // (协议 §1 议题:「无 theia download:plugins 指示部署则 builtin 插件不部署:三形态均如此」)。
    // 这里把 plugins/(install 层供给的全量)打进 backend tar(解包根,与 backend/ 同级),
    // 配合 launch.env 的 THEIA_APP_PROJECT_PATH(=解包根)+ THEIA_DEFAULT_PLUGINS
    // (local-dir:./plugins/<name>,...) 让 backend 从 tar 内加载全量插件 —— backend 单件自包含,
    // 不再依赖构建机 packages/theia。体积代价:plugins ≈ 214MB(全量 97 个),backend tar
    // 相应增大(方案 A 全量自包含的既定取舍)。
    await cp(PLUGINS_SRC, join(STAGE, 'plugins'), { recursive: true });
    // app-root 布局补齐:前端 application resolve 读 projectPath/package.json（及
    // product.json）。方案 A 首版只打了 plugins/，temp 解包根缺 package.json → 前端抛未捕获
    // `ENOENT .../package.json`（electron 渲染进程实测），webview/页面渲染不出来。把两文件打进
    // 解包根（与 lib/、plugins/ 同级）即补齐，projectPath=解包根可直接读到。
    await cp(join(PKG_ROOT, 'package.json'), join(STAGE, 'package.json'));
    await cp(join(PKG_ROOT, 'product.json'), join(STAGE, 'product.json'));

    // —— 安装版 theia-remote-server(launcher + config/server.yaml)——
    //   <installRoot>/bin/theia-remote-server   ← launcher(esbuild 单文件,commander+yaml 内置)
    //   <installRoot>/config/server.yaml        ← 配置文件(launcher --config 默认读它)
    //   <installRoot>/lib/backend|lib/webview|plugins/… ← 与 backend 交付 tar 同一套自包含运行时
    // launcher 由 packages/launcher 独立 esbuild 产出(build 链在 theia build 后串
    // launcher build);pack 时拷进 stage 并 chmod +x。
    await cp(LAUNCHER_BIN, join(STAGE, 'bin', 'theia-remote-server'));
    chmodSync(join(STAGE, 'bin', 'theia-remote-server'), 0o755);
    // config/server.yaml:安装版配置文件。由 LAUNCH + 版本 + 平台 + brand 印记派生(单一真相源
    // 仍是本 build);<installRoot> 占位由 launcher 运行时替换(同 pair.json 的 <unpackRoot> 思路)。
    // 手写模板避免引 yaml 库。launcher 默认读 <installRoot>/config/server.yaml,可 --config 覆盖或直接改。
    const DEFAULT_PLUGINS_ENV = defaultPluginsEnv();
    // brand 印记 = pair buildId:与 pair.json 的 pair.buildId / backends[].buildId 同源同值
    // (同一 computeBuildId()、同三件(lib/ 两半 + bin/ launcher),确定性)。server.yaml 在安装机上是这个身份的唯一
    // 载体 —— launcher 的 pre-auth GET /brand 读它,消费者壳拿它对自己的 pair.json 对账
    // (单平台 dist 对 pair.buildId;merged release 对本平台 backends[].buildId)。
    const buildId = computeBuildId();
    const serverYaml = [
        '# theia-remote-server configuration (generated by pack-dist; edit freely, or point --config elsewhere).',
        `version: ${pkgVersion}`,
        `platform: ${platform}`,
        '# Brand stamp — the PAIR identity (same value as pair.json). Served pre-auth',
        '# at GET /brand for consumer-side brand checks; removing it disables them.',
        `buildId: ${buildId}`,
        '',
        'backend:',
        '  entry: lib/backend/main.js',
        '  node:',
        `    min: ${NODE_RUNTIME_FLOOR}`, // 运行时门槛 = 产品承诺(见 NODE_RUNTIME_FLOOR 注释);不捆 Node
        '  # Backend log file (Theia --log-file): backend lines only; Theia rotates it',
        '  # per start (previous file kept as backend.log.<time>.old). Empty =',
        '  # <dataDir>/<prefix>/logs/backend.log. "off" = console only.',
        '  logFile: ""',
        '',
        'defaults:',
        '  hostname: 127.0.0.1',
        `  port: ${DEFAULT_PORT}`,
        '  dataDir: ~/.local/share/theia-remote',
        '  prefix: default',
        '',
        'auth:',
        '  # Bearer token the launcher edge requires on EVERY request (HTTP + WS).',
        '  # Empty = no auth (fine on loopback; a network-facing bind without a',
        '  # token is an open IDE — the launcher warns at boot). Generate:',
        '  #   openssl rand -hex 32',
        '  token: ""',
        '',
        'env:',
        '  THEIA_APP_PROJECT_PATH: <installRoot>',
        `  THEIA_DEFAULT_PLUGINS: "${DEFAULT_PLUGINS_ENV}"`,
        '',
    ].join('\n');
    await writeFile(join(STAGE, 'config', 'server.yaml'), serverYaml);

    // —— 安装版的 pair.json 副本(P-018 / 协议 §1a「清单跟着交付物走」)——
    // 只声明本包**实际携带**的面:pair 身份 + launcher。
    //   不在本包内 → 不写 frontend 三元组(install 形态只发 backend 半,前端资源走 v2 交付集的
    //     frontend.tgz,由壳单独取用);
    //   已在包内但解包 → 不写 backends[](backend 半以 lib/ 平铺在解包根,其入口与监听面
    //     由 launcher 块声明,没有可哈希的交付 tar)。
    // pair.buildId = 本平台品牌印记(与 server.yaml 的 buildId 同源同值);merged 发布形态下
    // 与 dist/pair.json 的跨平台聚合 id 不同 —— 两者不比较(§1a)。
    await writeFile(join(STAGE, 'pair.json'), JSON.stringify({
        schemaVersion: 3,
        pair: { buildId, version: pkgVersion },
        launcher: await launcherBlock(),
    }, null, 2) + '\n');
}

// —— dist/pair.json v2(tar 哈希取代聚合哈希;独立完整生成)——
// buildId 聚合三件(lib/ 两半 + bin/ launcher);tar sha 复用磁盘上刚产出的文件(full/backend 模式)或既有
// 交付物(manifest 模式)—— 两种路径同值(确定性 tar 的直接收益)。
async function writeManifest() {
    const buildId = computeBuildId(); // 与 pair.buildId 同值同源(单变量,单次计算)
    const manifest = {
        schemaVersion: 3,
        pair: { buildId, version: pkgVersion },
        frontend: { tar: 'frontend.tgz', sha256: await fileSha256(join(DIST, 'frontend.tgz')), entry: 'frontend/index.html' },
        // P-018(§1a):壳的唯一装配输入 = launcher 块。它描述的是**同一发布目录内**的
        // install 交付(theia-remote-server-*.tar.gz)所携带的 bin/theia-remote-server ——
        // 不在本 tar 集内(host 装配 tar 不含 bin/)。在场即语义:壳可按边缘形态装配。
        launcher: await launcherBlock(),
        backends: [{
            platform: process.platform,
            arch: process.arch,
            // per-platform brand stamp:单平台 dist 下 === pair.buildId(同值);merge 模式把
            // 本字段逐字携带进合并清单(merged pair.buildId 是跨平台聚合 id,品牌对账走这里)
            // —— 消费者壳的品牌检查统一对本平台条目的 buildId,两种 dist 形态同规则。
            buildId,
            tar: `backend-${platform}.tar.gz`,
            sha256: await fileSha256(join(DIST, `backend-${platform}.tar.gz`)),
            entry: 'lib/backend/main.js',
            runtime: { node: NODE_RUNTIME_FLOOR },
            // P-018:backend 的 argv 面不再入清单(launch 字段已退役)—— 壳不 spawn backend,
            // 它 spawn 的是 launcher(顶层 launcher 块);裸 TCP 直拨形态 = 非合规遗留。
            envRequired: ENV_REQUIRED
        }]
    };
    // the retired v1 root pair.json (if a previous build left one) — removed so
    // no stale v1 file can be mistaken for a live consumption surface
    rmSync(join(PKG_ROOT, 'pair.json'), { force: true });
    await mkdir(DIST, { recursive: true });
    await writeFile(join(DIST, 'pair.json'), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
}

// —— merge 模式(release 终装配;设计定稿 github-prepare P-1.4)——
//   node pack-dist.mjs --merge --out <dir> <inputDirA> <inputDirB> …
// 输入 = 各平台矩阵 job 的 dist 目录(pair.json + tar 集);输出 = 合并交付集。
// 校验全部 fail-fast(exit 1):任一条不满足即终止,不产半成品。
// (与拆半/全量路径正交:不触 lib/STAGE,纯消费既有交付物。)
async function packMerge(outDir, inputDirs) {
    if (!outDir) { console.error('[pack-dist] --merge 需要 --out <dir>'); process.exit(1); }
    if (inputDirs.length < 1) { console.error('[pack-dist] --merge 至少一个输入目录'); process.exit(1); }

    // ① 逐输入读 pair.json:schemaVersion==2;pair.version 跨输入全一致
    // ② 每输入 backends[] 恰一条;platform-arch 跨输入去重(重复即 fail)
    const loaded = inputDirs.map((dir) => {
        const pairPath = join(dir, 'pair.json');
        if (!existsSync(pairPath)) {
            console.error(`[pack-dist] merge: 缺 pair.json —— ${pairPath}`); process.exit(1);
        }
        const m = JSON.parse(readFileSync(pairPath, 'utf8'));
        if (m.schemaVersion !== 3) {
            console.error(`[pack-dist] merge: schemaVersion!=3 —— ${pairPath}`); process.exit(1);
        }
        if (!Array.isArray(m.backends) || m.backends.length !== 1) {
            console.error(`[pack-dist] merge: backends[] 须恰一条(单平台产物)—— ${pairPath}`); process.exit(1);
        }
        return { dir, m, backend: m.backends[0] };
    });
    const versions = new Set(loaded.map((x) => x.m.pair.version));
    if (versions.size !== 1) {
        console.error(`[pack-dist] merge: pair.version 不一致(${[...versions].join(', ')})`); process.exit(1);
    }
    const byPlat = new Map();
    for (const x of loaded) {
        const key = `${x.backend.platform}-${x.backend.arch}`;
        if (byPlat.has(key)) {
            console.error(`[pack-dist] merge: platform-arch 重复(${key};${byPlat.get(key).dir} 与 ${x.dir})`); process.exit(1);
        }
        byPlat.set(key, x);
    }

    // ③ frontend 三元组(tar 名 + sha256 + entry)跨输入逐字一致(跨机确定性对账——
    //    任一平台 frontend 与其余不一致即 fail,幂等漂移不可能无声进入 release)
    const ref = loaded[0].m.frontend;
    for (const x of loaded.slice(1)) {
        const f = x.m.frontend;
        if (f.tar !== ref.tar || f.sha256 !== ref.sha256 || f.entry !== ref.entry) {
            console.error(`[pack-dist] merge: frontend 三元组不一致(${x.dir}:${f.tar}/${f.sha256} vs ${ref.tar}/${ref.sha256})`); process.exit(1);
        }
    }

    // ③b launcher 块(P-018 / §1a schemaVersion 3):launcher 平台无关 —— 各输入必带且逐字一致
    //    (同一个 launcher bundle 跑在各平台 install tar 里;不一致 = 矩阵混了不同构建)
    const refLauncher = loaded[0].m.launcher;
    if (!refLauncher || typeof refLauncher !== 'object') {
        console.error(`[pack-dist] merge: 输入缺 launcher 块(§1a schemaVersion 3)—— ${loaded[0].dir}`); process.exit(1);
    }
    for (const x of loaded.slice(1)) {
        if (JSON.stringify(x.m.launcher) !== JSON.stringify(refLauncher)) {
            console.error(`[pack-dist] merge: launcher 块不一致(${x.dir} vs ${loaded[0].dir})`); process.exit(1);
        }
    }

    // ④ 各输入的 backend tar 存在;⑤ 安装 tar(名派生)存在
    for (const x of loaded) {
        if (!existsSync(join(x.dir, x.backend.tar))) {
            console.error(`[pack-dist] merge: backend tar 缺失 —— ${join(x.dir, x.backend.tar)}`); process.exit(1);
        }
        const installTar = `theia-remote-server-${x.m.pair.version}-${x.backend.platform}-${x.backend.arch}.tar.gz`;
        if (!existsSync(join(x.dir, installTar))) {
            console.error(`[pack-dist] merge: 安装 tar 缺失 —— ${join(x.dir, installTar)}`); process.exit(1);
        }
        x.installTar = installTar;
    }

    // buildId 聚合(跨平台口径):frontend sha + 排序后的 platform-arch:backend sha
    const sorted = [...loaded].sort((a, b) =>
        `${a.backend.platform}-${a.backend.arch}`.localeCompare(`${b.backend.platform}-${b.backend.arch}`));
    const aggSource = ref.sha256 + '\n' + sorted.map((x) => `${x.backend.platform}-${x.backend.arch}:${x.backend.sha256}`).join('\n');
    const aggBuildId = 'b-' + sha256(aggSource).slice(0, 12);

    // 输出:pair.json(backends[] 按 platform-arch 排序;frontend 取首个输入;
    // launch/envRequired 取各条目自带)+ tar 集拷贝(frontend + 各 backend + 各安装 tar)
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const manifest = {
        schemaVersion: 3,
        pair: { buildId: aggBuildId, version: [...versions][0] },
        frontend: { ...ref },
        // P-018:launcher 块跳输入逐字携带(已校一致;平台无关)
        launcher: refLauncher,
        backends: sorted.map((x) => ({
            platform: x.backend.platform,
            arch: x.backend.arch,
            // per-platform brand stamp 逐字携带(= 该平台安装 tar server.yaml 的 buildId);
            // 旧 dist 无此字段(undefined)时 JSON.stringify 自然省略,消费面视为未盖章
            buildId: x.backend.buildId,
            tar: x.backend.tar,
            sha256: x.backend.sha256,
            entry: x.backend.entry,
            runtime: x.backend.runtime,
            envRequired: x.backend.envRequired,
        })),
    };
    await writeFile(join(outDir, 'pair.json'), JSON.stringify(manifest, null, 2) + '\n');
    await cp(join(loaded[0].dir, ref.tar), join(outDir, ref.tar));
    for (const x of sorted) {
        await cp(join(x.dir, x.backend.tar), join(outDir, x.backend.tar));
        await cp(join(x.dir, x.installTar), join(outDir, x.installTar));
    }
    console.log(`[pack-dist] merge: ${sorted.length} 平台;buildId ${aggBuildId}`);
    console.log(`[pack-dist] merge: backends[${sorted.map((x) => `${x.backend.platform}-${x.backend.arch}`).join(', ')}]`);
    console.log(`[pack-dist] merge: ${outDir}/ 就绪(pair.json + frontend + ${sorted.length} backend tar + ${sorted.length} 安装 tar)`);
}

// ---------------------------------------------------------------------------
async function main() {
    if (MODE === 'merge') {
        const outIdx = argv.indexOf('--out');
        const outDir = outIdx >= 0 ? argv[outIdx + 1] : '';
        const inputDirs = argv.filter((a, i) => a !== '--merge' && a !== '--out' && i !== outIdx + 1);
        await packMerge(outDir ? resolve(process.cwd(), outDir) : '', inputDirs.map((d) => resolve(process.cwd(), d)));
        return;
    }
    await mkdir(DIST, { recursive: true });
    if (MODE !== 'manifest') {
        await rm(STAGE, { recursive: true, force: true });
        if (MODE === 'frontend' || MODE === 'full') await stageFrontend();
        if (MODE === 'backend' || MODE === 'full') await stageBackend();
    }

    let frontend = null;
    let backend = null;
    let installTarName = null;

    if (MODE === 'frontend' || MODE === 'full') {
        // B1 迁移遗留清理:陈旧 `frontend.tar` 会与 pair.json 指向的 `frontend.tgz`
        // 并存,误导读壳/探针的人(rename 一次性,此行防复发)。
        await rm(join(DIST, 'frontend.tar'), { force: true });
        frontend = await pack('frontend', 'frontend.tgz', { gzip: true });
    }

    if (MODE === 'backend' || MODE === 'full') {
        // 方案 A:backend tar 打整个 STAGE(顶层 backend/ + plugins/),而非仅 backend/ 子树 ——
        // 这样 builtin plugins(P-013)与 backend 代码同一交付物,解包根同时含两者,
        // 配合 launch.env 的 THEIA_APP_PROJECT_PATH=解包根 + THEIA_DEFAULT_PLUGINS 从 tar 内加载。
        // entry 仍 lib/backend/main.js(相对解包根,Theia app-root 层级)。frontend/ 不入 backend
        // tar(它属 frontend.tgz;STAGE 里 cp frontend 那份会被这里滤掉,避免重复 ~100M 且被壳的
        // frontend.tgz 解包覆盖)。
        // host 装配路径的 backend 交付 tar:排除 frontend/(属 frontend.tgz)与 bin/、config/
        // (安装版专有,host 装配不消费)。保持与引入安装版之前相同的字节面(不掺 bin/config),
        // 故 buildId(基于 lib/ 聚合,与 tar 无关)与 host 装配消费面均不受安装版影响。
        const backendEntries = (await walkSorted(STAGE, '.'))
            .filter((e) => !e.startsWith('frontend/'))
            .filter((e) => !e.startsWith('bin/') && !e.startsWith('config/'))
            // P-018:安装版的 pair.json 副本属 install 交付,不入 host 装配的 backend tar
            .filter((e) => e !== 'pair.json');
        // gzip 压缩(同 frontend.tgz):plugins ≈ 214M 大部分是已压缩 JS/JSON,gzip 后 backend
        // 交付物从 ~245M 降到 ~80-90M,分发/拷贝成本大降。解包侧(spawn-backend/壳)按
        // `.tar.gz` 后缀自动带 gzip 标志。sha256 是压缩后文件的哈希(pair.json 记录的那个)。
        await tar.c({ file: join(DIST, `backend-${platform}.tar.gz`), cwd: STAGE, portable: true, noMtime: true, gzip: true }, backendEntries);
        backend = { tar: `backend-${platform}.tar.gz`, sha256: await fileSha256(join(DIST, `backend-${platform}.tar.gz`)) };

        // —— 安装版 tar:theia-remote-server-<version>-<platform>.tar.gz ——
        // 与 host 装配 backend tar 的区别:多 bin/(launcher)+ config/(server.yaml),
        // 是给终端用户「解包即可运行」的独立分发(不依赖壳/pair.json)。同样 gzip。
        // 打整个 stage(backend + plugins + package/product.json + bin + config),顶层即
        // 解包根 —— launcher 的 <installRoot> = 解包根,server.yaml/env 占位据此替换。
        installTarName = `theia-remote-server-${pkgVersion}-${platform}.tar.gz`;
        const installEntries = (await walkSorted(STAGE, '.')).filter((e) => !e.startsWith('frontend/'));
        await tar.c({ file: join(DIST, installTarName), cwd: STAGE, portable: true, noMtime: true, gzip: true }, installEntries);
    }

    let manifest = null;
    if (MODE === 'manifest' || MODE === 'full') {
        manifest = await writeManifest();
    }

    if (MODE !== 'manifest') {
        await rm(STAGE, { recursive: true, force: true });
    }

    // —— 输出(按模式:打了什么报什么)——
    if (MODE === 'full') {
        console.log(`[pack-dist] buildId ${manifest.pair.buildId}`);
        console.log(`[pack-dist] frontend.tgz ${await sizeMB(join(DIST, 'frontend.tgz'))}MB ${frontend.sha256.slice(0, 19)}…`);
        console.log(`[pack-dist] backend-${platform}.tar.gz ${await sizeMB(join(DIST, `backend-${platform}.tar.gz`))}MB ${backend.sha256.slice(0, 19)}…`);
        console.log(`[pack-dist] ${installTarName} ${await sizeMB(join(DIST, installTarName))}MB ${(await fileSha256(join(DIST, installTarName))).slice(0, 19)}…(安装版:bin/launcher + config/server.yaml)`);
        console.log('[pack-dist] dist/ 就绪(v2 清单独立完整生成;v1 根 pair.json 已随 protocol fold 退役)');
    } else if (MODE === 'frontend') {
        console.log(`[pack-dist] frontend.tgz ${await sizeMB(join(DIST, 'frontend.tgz'))}MB ${frontend.sha256.slice(0, 19)}…(半装配;pair.json 未动)`);
    } else if (MODE === 'backend') {
        console.log(`[pack-dist] backend-${platform}.tar.gz ${await sizeMB(join(DIST, `backend-${platform}.tar.gz`))}MB ${backend.sha256.slice(0, 19)}…`);
        console.log(`[pack-dist] ${installTarName} ${await sizeMB(join(DIST, installTarName))}MB ${(await fileSha256(join(DIST, installTarName))).slice(0, 19)}…(安装版;半装配,pair.json 未动 —— 重打清单:make pack)`);
    } else {
        console.log(`[pack-dist] buildId ${manifest.pair.buildId}`);
        console.log('[pack-dist] dist/pair.json 就绪(清单步;tar 未动)');
    }
}

await main();
