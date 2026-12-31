#!/usr/bin/env node
// @ts-check
/**
 * pack-dist.mjs — pair-dist 打包步(确定性打包纪律:同源产物 → 同 tar 哈希)
 *
 * 将 lib/ 产物打包为交付物集(tar 集 + v2 清单)。pack 拆半(B+ 的 pack 层延伸 ——
 * 纯装配:只消费 lib/ 与既有产物,不触发任何 bundle):
 *
 *   node scripts/pack-dist.mjs                     # 全量:两个 tar + manifest.json
 *   node scripts/pack-dist.mjs --half ui      # 仅 frontend.tgz(消费 lib/frontend)
 *   node scripts/pack-dist.mjs --half runtime      # 仅安装 tar(消费 lib/backend + lib/webview +
 *                                                  #   lib/prebuilds + plugins/ + server bin)
 *   node scripts/pack-dist.mjs --manifest          # 仅 dist/manifest.json(三键 + 既有 tar 的 sha)
 *   node scripts/pack-dist.mjs --merge --out <dir> <distA> <distB> …
 *                                                  # release 终装配:合并各平台 dist
 *                                                  #   (manifest.json + tar),三键跨输入逐字一致 +
 *                                                  #   ui 三元组对账(github-prepare P-1.4)
 *                                                  #   不触 lib/STAGE,纯消费既有交付物
 *
 * 半模式产出的 tar 与全量模式逐字节相同(同 walkSorted 排序 + 同 filters)。
 * 拆半动因:ui 半迭代无需重打 runtime/plugins staging(≈245MB),runtime
 * 迭代无需重打 ui。manifest.json 是聚合面(三键来自源码,重铸不改变它)→ 归
 * --manifest / 全量;单独 pack-runtime 不更新它(输出里有提示)。
 *
 * **交付集 = 两个 tar + 一份清单**(per platform):`frontend.tgz`(宿主消费面)、
 * `theia-remote-server-<ver>-<platform>.tar.gz`(部署者消费面,即安装 tar)、
 * `manifest.json`。曾经并存的 `runtime-<platform>.tar.gz` 已停发:它等于安装 tar
 * 减去 bin/config(实测 54.4MB vs 54.5MB),而它唯一的用途——壳自己解包一份
 * runtime——随 §9 退役(壳从不跑 runtime)。清单的 `servers[].tar` 现在指向
 * 安装 tar:为部署者真正下载的那个文件盖章,比为没人下载的中间件盖章更硬。
 *
 * 注意:lib/webview 由 browser 半产出(gen-esbuild.browser 的 copy 插件),却入
 * 安装 tar —— pack-runtime 隐含「build-ui 跑过」;缺它时守卫报错指路。
 * 同理 plugins/ 是 install 层供给(make install / make plugins),pack-runtime
 * 只消费不下载;缺失时守卫报错指路。
 *
 * 纪律(打包定稿):
 *   - 确定性 tar(重铸纪律的 tar 层延伸):排序文件列表 + portable 头 + noMtime —— 同源
 *     lib/ 必产相同 tar 哈希(`code` 幂等复证的 tar 版);任何不确定因素(mtime/uid/顺序)
 *     都会击穿这条复证,改打包器/选项前先想这条。
 *   - 打包器 = node 侧统一库 tar@7(root node_modules,零新增依赖),跨平台同 flag;
 *     不用系统 tar(win/darwin = bsdtar,flag 语义与 GNU 不同)。
 *   - v1 根 manifest.json 保持不动(壳/探针消费面 v1 兼容;dist v2 = 交付物,消费面迁移后行)。
 *   - entry 口径 = 相对 tar 解包根:frontend/index.html、lib/backend/main.js
 *     (lib 层不可省 —— Theia 生成器 src-gen/backend/server.js 顶部硬编码
 *     `process.env.THEIA_APP_PROJECT_PATH = path.resolve(__dirname,'..','..')`
 *     (无条件赋值,覆盖外部 env),projectPath = entry 上两级;entry 平铺在
 *     `<root>/runtime/` 时上两级 = 解包根的父目录 → webview 静态根(同为硬编码
 *     `projectPath/lib/webview/pre`,plugin-ext plugin-service.js)全错位。tar
 *     布局必须保持 Theia 假设的 app-root 层级 `<root>/lib/backend`,与协议 §1a
 *     v1 例的 entry `lib/backend/main.js` 同口径 —— 平铺是实现漂移,2026-12-11
 *     gpui demo webview 404 实证后归位)。
 *   - 身份三键由 scripts/identity.mjs 从**源码**派生(见下方 identity 段):打包器只消费,
 *     不自己算 id。打包器算的那份字节哈希已经退役 —— 它拿产物当身份,而产物本身不确定。
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync, rmSync, statSync, existsSync, chmodSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tar from 'tar';
// Identity is derived from SOURCE, in one place. This file must never compute a
// key of its own: the packer and the shell's builder both import that module.
import { deriveIdentity, IDENTITY_GENERATION, IDENTITY_KEYS, NODE_RUNTIME_FLOOR } from '../../../scripts/identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = join(__dirname, '..');
const LIB = join(PKG_ROOT, 'lib');
const DIST = join(PKG_ROOT, 'dist');
const STAGE = join(DIST, '.stage');

// --- mode(--half ui|runtime / --manifest / --merge / 缺省全量)-------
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
// NODE_RUNTIME_FLOOR 已搬进 scripts/identity.mjs:它既是产品承诺,又是 `deps` 的一个
// 输入,所以只能有一个来源(搬动的理由与实测记录见那个常量上方)。
if (Number(NODE_MAJOR) < NODE_RUNTIME_FLOOR) {
    console.error(`[pack-dist] 构建机 node ${NODE_MAJOR} 低于运行时门槛 ${NODE_RUNTIME_FLOOR} —— 不能铸出承诺 ${NODE_RUNTIME_FLOOR} 的产物再假装它验过`);
    process.exit(1);
}
const platform = `${process.platform}-${process.arch}`;

/** The three keys, derived once from source. `code` doubles as the release tag
 *  and as the asset name: one identity, one name, no version string. */
const ID = deriveIdentity();

/** 本平台的交付 tar 名 = 部署者解包就运行的那一个(安装 tar)。
 *  名字派生而非自由命名:merge 模式从各输入的 manifest.json 推出同一个名字来校验在场。 */
const installTarName = () => `theia-remote-server-${ID.code}-${platform}.tar.gz`;

function requirePath(absPath, hint) {
    if (!existsSync(absPath)) {
        console.error(`[pack-dist] 缺 ${relative(PKG_ROOT, absPath)} —— ${hint}`);
        process.exit(1);
    }
}
const PLUGINS_HINT = 'builtin 插件(install 层供给,gitignored)—— 先 make install(或增量 make plugins)。';
// The manifest schema this packer writes and the merge accepts. ONE constant:
// the merge step used to carry its own literal, and it was left at 3 while the
// per-platform writer moved to 4 — so every CI release shipped a manifest the
// host refused (`unsupported schemaVersion 3`). A schema number repeated in two
// places is a schema number that disagrees with itself.
// 5 = the shell↔artifact key (`ecore`) retired: the identity is three keys.
const SCHEMA = 6;

const LAUNCHER_HINT = '先 make build-launcher(npm --prefix packages/launcher run build)。';
// 各模式消费面(缺失 = 人话报错指路,不再裸 ENOENT):
if (MODE === 'frontend' || MODE === 'full') {
    requirePath(join(LIB, 'frontend'), '先 make build-frontend。');
}
if (MODE === 'backend' || MODE === 'full') {
    requirePath(join(LIB, 'backend'), '先 make build-backend。');
    // brand 印记:server.yaml 盖三键(与 manifest.json 同源同值,都来自 scripts/identity.mjs)——
    // 安装 tar 携带产物对身份,ui 半须在场:
    requirePath(join(LIB, 'frontend'), 'brand 印章 = 三键(源码派生)—— 先 make build-frontend。');
    // webview 由 browser 半产出(gen-esbuild.browser 的 copy 插件)却入安装 tar:
    requirePath(join(LIB, 'webview'), 'lib/webview 由 browser 半产出 —— 先 make build-frontend。');
    requirePath(join(LIB, 'prebuilds'), 'lib/prebuilds 由 node 半产出 —— 先 make build-backend。');
    requirePath(PLUGINS_SRC, PLUGINS_HINT);
    requirePath(LAUNCHER_BIN, LAUNCHER_HINT);
}
if (MODE === 'manifest' || MODE === 'full') {
    requirePath(join(LIB, 'frontend'), '先 make build-frontend。');
    requirePath(join(LIB, 'backend'), '先 make build-backend。');
    requirePath(PLUGINS_SRC, PLUGINS_HINT);
    // P-018:清单要盖 server 块(entry/sha256/runtime/launch)—— 两种模式都需它的字节
    requirePath(LAUNCHER_BIN, LAUNCHER_HINT);
    if (MODE === 'manifest') {
        requirePath(join(DIST, 'frontend.tgz'), '先 make pack-frontend(或全量 make pack)。');
        // 清单的 servers[].tar/sha256 盖的是本平台的交付 tar(安装 tar)——
        // 它不在场就没有可盖章的东西:
        requirePath(join(DIST, installTarName()), '先 make pack-backend(或全量 make pack)。');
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

// B1:ui 交付 tar 改为 gzip 整体压缩(`.tgz`)。node-tar 7 的 gzip 是确定性
// 的(portable + noMtime 已固定头,压缩层同源 lib 必产同字节 → code/sha256 幂等
// 复证保持)。壳侧 `tar.x` 自动识别 gzip(实测),manifest.json 指向 `.tgz` 名 + 其真实
// sha256,壳零改动。runtime tar 保持未压缩(node_modules 多为已压缩内容,gzip 收益
// 微,且改动面收敛到 ui)。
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

// --- identity --------------------------------------------------------------
// The three keys come from scripts/identity.mjs, derived from SOURCE — same
// source, same keys, on any machine, before or after a build. The packer
// consumes them and never computes an id of its own: an id over built bytes
// would not see the plugins (83.6% of the bytes), and would drift on every
// rebuild of a gyp native.
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// —— builtin plugins 清单(P-013;pack 时算好,写进 config/server.yaml 的 env: 块) ——
// 路径相对解包根(local-dir:./plugins/<name>),排序保证确定性;实际 cp 进 tar 在下方 staging。
function defaultPluginsEnv() {
    const pluginNames = readdirSync(PLUGINS_SRC).sort();
    return pluginNames.map((n) => `local-dir:./plugins/${n}`).join(',');
}
// §1a launch contract — **P-018**:runtime 的 argv 面已是 server 内部面(壳不 spawn runtime,
// 协议 §9 裁定 1),故不再入 manifest.json(`servers[].launch` 已退役)。这里只剩 pack-dist
// 仍需要从它派生的单个值:写进 config/server.yaml 的默认端口。
// P-013 的两个运行时 env(THEIA_APP_PROJECT_PATH / THEIA_DEFAULT_PLUGINS)同样不再走清单:
// 安装形态下由 config/server.yaml 的 env: 块供给(server 读它);直拨裸 runtime 的
// 非合规遗留消费方(探针 / examples/backend)自行从解包根推导(同一算式:THEIA_DEFAULT_PLUGINS
// = readdirSync(plugins).sort().map(local-dir:./plugins/<name>).join(','))。
const DEFAULT_PORT = 3000;
// The retired A-route allowlist env (THEIA_REMOTE_IDE_HOSTS) was the only entry;
// with the origin gate removed the launch contract requires no mandatory env.
// P-019 retired the B-route artifact slot too (THEIA_REMOTE_AUTH): judgment lives
// at the server (§9), so the artifact needs no mandatory env — ever.
const ENV_REQUIRED = [];

// P-018(协议 §1a schemaVersion 3):server 的 argv 模板 —— 壳的**唯一**装配输入。
// 与 runtime 的 LAUNCH 的实质差别:workspace 是**选项**(`--workspace <dir>`)而非位置参;
// port/hostname 从 runtime flags 移到这里(runtime 只剩 server 内部使用的 --socket-path);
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

/** 协议 §1a 的顶层 `server` 块 —— install 形态的壳侧装配面。
 *  server 是平台无关的 JS bundle(单文件,esbuild,commander+yaml 内置),
 *  所以本块是顶层单块、不成条进 servers[](后者按平台)。 */
async function serverBlock() {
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
// 两侧对 sourcemap 的处理不同,是**有意**的,不是遗漏 —— 改动前先读这段:
//   ui 半 → 交付物**带**裸 `.map`(B1 决定;整体 gzip 把它压到 ~25MB)。
//     理由 = 可调试性:装好的宿主里 devtools 能直接映射 Theia 帧,这是测试阶段
//     最有用的工具。体积不是目标(剥掉能省 ~100MB,不值)。
//   runtime 半 → 交付物**不带** `.map`(lib/backend 里 map = 74.6MB / 117MB,全部是
//     本地调试产物,没有任何交付形态需要它)。
// `.gz` 两侧都去:预压缩 `.gz` 一律不入 staging(整体 gzip 取代逐文件 gz),`.map.gz` 随之消失。
const noMap = src => !src.endsWith('.map');  // runtime 半:map 不入交付物(留 lib/ 本地调试)
const noGz = src => !src.endsWith('.gz');   // 两侧都去 .gz(连带 .map.gz);ui 只去它

async function stageFrontend() {
    await mkdir(join(STAGE, 'frontend'), { recursive: true });
    await cp(join(LIB, 'frontend'), join(STAGE, 'frontend'), { recursive: true, filter: noGz });
}

async function stageBackend() {
    await mkdir(join(STAGE, 'lib'), { recursive: true });
    await mkdir(join(STAGE, 'bin'), { recursive: true });
    await mkdir(join(STAGE, 'config'), { recursive: true });
    // runtime bundle 落 <解包根>/lib/backend —— Theia 的 app-root 推导是硬编码:
    // src-gen/backend/server.js 顶部无条件写
    // `process.env.THEIA_APP_PROJECT_PATH = path.resolve(__dirname,'..','..')`
    // (覆盖外部 env!),projectPath = entry 上两级。entry 平铺在 <root>/runtime/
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
    // prebuilds 保持与 runtime bundle 同目录(bundle 内联的 node-pty 经
    // node-gyp-build 解析 <bundleDir>/prebuilds/<platform>-<arch>;源形态的
    // native 件本就 bundle 同目录),随 lib/backend 整体迁移,相对几何不变。
    await cp(join(LIB, 'prebuilds'), join(STAGE, 'lib', 'backend', 'prebuilds'), { recursive: true, filter: noMap });

    // —— plugins(P-013 运行时依赖缺口补齐:builtin 插件入交付集)——
    // runtime tar 的 Node 代码本就自包含(webpack 全 bundle,真干净机器零 Cannot find
    // module),唯一缺口 = builtin plugins:不部署则 webview/终端/语言等功能面全不暴露
    // (协议 §1 议题:「无 theia download:plugins 指示部署则 builtin 插件不部署:三形态均如此」)。
    // 这里把 plugins/(install 层供给的全量)打进 runtime tar(解包根,与 runtime/ 同级),
    // 配合 launch.env 的 THEIA_APP_PROJECT_PATH(=解包根)+ THEIA_DEFAULT_PLUGINS
    // (local-dir:./plugins/<name>,...) 让 runtime 从 tar 内加载全量插件 —— runtime 单件自包含,
    // 不再依赖构建机 packages/theia。体积代价:plugins ≈ 214MB(全量 97 个),runtime tar
    // 相应增大(方案 A 全量自包含的既定取舍)。
    await cp(PLUGINS_SRC, join(STAGE, 'plugins'), { recursive: true });
    // app-root 布局补齐:前端 application resolve 读 projectPath/package.json（及
    // product.json）。方案 A 首版只打了 plugins/，temp 解包根缺 package.json → 前端抛未捕获
    // `ENOENT .../package.json`（electron 渲染进程实测），webview/页面渲染不出来。把两文件打进
    // 解包根（与 lib/、plugins/ 同级）即补齐，projectPath=解包根可直接读到。
    await cp(join(PKG_ROOT, 'package.json'), join(STAGE, 'package.json'));
    await cp(join(PKG_ROOT, 'product.json'), join(STAGE, 'product.json'));

    // —— 安装版 theia-remote-server(server + config/server.yaml)——
    //   <installRoot>/bin/theia-remote-server   ← server(esbuild 单文件,commander+yaml 内置)
    //   <installRoot>/config/server.yaml        ← 配置文件(server --config 默认读它)
    //   <installRoot>/lib/backend|lib/webview|plugins/… ← 与 runtime 交付 tar 同一套自包含运行时
    // server 由 packages/launcher 独立 esbuild 产出(build 链在 theia build 后串
    // server build);pack 时拷进 stage 并 chmod +x。
    await cp(LAUNCHER_BIN, join(STAGE, 'bin', 'theia-remote-server'));
    chmodSync(join(STAGE, 'bin', 'theia-remote-server'), 0o755);
    // config/server.yaml:安装版配置文件。由 LAUNCH + 版本 + 平台 + brand 印记派生(单一真相源
    // 仍是本 build);<installRoot> 占位由 server 运行时替换(同 manifest.json 的 <unpackRoot> 思路)。
    // 手写模板避免引 yaml 库。server 默认读 <installRoot>/config/server.yaml,可 --config 覆盖或直接改。
    const DEFAULT_PLUGINS_ENV = defaultPluginsEnv();
    // Brand stamp = the three identity keys (same values as manifest.json's `pair`).
    // server.yaml is the only carrier of this identity on an install machine: the
    // server serves it pre-auth at GET /brand and the consuming shell reconciles
    // its own manifest.json against it. There is no version string: the tag is `code`.
    const serverYaml = [
        '# theia-remote-server configuration (generated by pack-dist; edit freely, or point --config elsewhere).',
        `platform: ${platform}`,
        '# Brand stamp — the PAIR identity (same values as manifest.json). Served pre-auth',
        '# at GET /brand for consumer-side checks; removing a key makes the pairing',
        '# unjudgeable (a refusal), never a default.',
        `identityVersion: ${IDENTITY_GENERATION}`,
        `deps: ${ID.deps}`,
        `servercore: ${ID.servercore}`,
        `code: ${ID.code}`,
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

    // —— 安装版的 manifest.json 副本(P-018 / 协议 §1a「清单跟着交付物走」)——
    // 只声明本包**实际携带**的面:pair 身份 + server。
    //   不在本包内 → 不写 ui 三元组(install 形态只发 runtime 半,前端资源走 v2 交付集的
    //     frontend.tgz,由壳单独取用);
    //   已在包内但解包 → 不写 servers[](runtime 半以 lib/ 平铺在解包根,其入口与监听面
    //     由 server 块声明,没有可哈希的交付 tar)。
    // pair = 品牌印记(与 server.yaml 的三键同源同值)。身份来自源码,所以每个平台的安装
    // tar 带的是同一组值:不存在「本平台印记」与「跨平台聚合」两套可比的 id(§1a)。
    await writeFile(join(STAGE, 'manifest.json'), JSON.stringify({
        schemaVersion: SCHEMA,
        identity: { identityVersion: ID.identityVersion, deps: ID.deps, servercore: ID.servercore, code: ID.code },
        server: await serverBlock(),
    }, null, 2) + '\n');
}

// —— dist/manifest.json(独立完整生成)——
// 三键来自源码;tar sha 复用磁盘上刚产出的文件(full/backend 模式)或既有
// 交付物(manifest 模式)—— 两种路径同值(确定性 tar 的直接收益)。
//
// servers[].tar/sha256 盖的是**本平台的交付 tar**(安装 tar):宿主从 /brand 取身份做
// 品牌对账(不从这一块读),部署者只下载安装 tar —— 为那个文件盖章,比给一个没人下载的
// 中间件盖章更硬。曾经的 runtime tar 两侧都没有消费者,已停发。
async function writeManifest() {
    const manifest = {
        schemaVersion: SCHEMA,
        // The three keys — the same values stamped into server.yaml. There is no
        // aggregated id: it was derived from the platform tarballs' sha256, so it
        // drifted whenever gyp rebuilt a native binary, and it never matched what
        // a server reported about itself.
        identity: { identityVersion: ID.identityVersion, deps: ID.deps, servercore: ID.servercore, code: ID.code },
        frontend: { tar: 'frontend.tgz', sha256: await fileSha256(join(DIST, 'frontend.tgz')), entry: 'frontend/index.html' },
        // P-018(§1a):壳的唯一装配输入 = server 块。它描述的是**同一发布目录内**的
        // 交付 tar(theia-remote-server-*.tar.gz)所携带的 bin/theia-remote-server。
        // 在场即语义:壳可按边缘形态装配。
        server: await serverBlock(),
        servers: [{
            platform: process.platform,
            arch: process.arch,
            tar: installTarName(),
            sha256: await fileSha256(join(DIST, installTarName())),
            entry: 'lib/backend/main.js',
            runtime: { node: NODE_RUNTIME_FLOOR },
            // P-018:runtime 的 argv 面不再入清单(launch 字段已退役)—— 壳不 spawn runtime,
            // 它 spawn 的是 server(顶层 server 块);裸 TCP 直拨形态 = 非合规遗留。
            envRequired: ENV_REQUIRED
        }]
    };
    // the retired v1 root manifest.json (if a previous build left one) — removed so
    // no stale v1 file can be mistaken for a live consumption surface
    rmSync(join(PKG_ROOT, 'manifest.json'), { force: true });
    rmSync(join(DIST, 'pair.json'), { force: true });
    await mkdir(DIST, { recursive: true });
    await writeFile(join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
}

// —— merge 模式(release 终装配;设计定稿 github-prepare P-1.4)——
//   node pack-dist.mjs --merge --out <dir> <inputDirA> <inputDirB> …
// 输入 = 各平台矩阵 job 的 dist 目录(manifest.json + tar 集);输出 = 合并交付集。
// 校验全部 fail-fast(exit 1):任一条不满足即终止,不产半成品。
// (与拆半/全量路径正交:不触 lib/STAGE,纯消费既有交付物。)
async function packMerge(outDir, inputDirs) {
    if (!outDir) { console.error('[pack-dist] --merge 需要 --out <dir>'); process.exit(1); }
    if (inputDirs.length < 1) { console.error('[pack-dist] --merge 至少一个输入目录'); process.exit(1); }

    // ① 逐输入读 manifest.json:schemaVersion == SCHEMA;三键跨输入逐字一致
    // ② 每输入 servers[] 恰一条;platform-arch 跨输入去重(重复即 fail)
    const loaded = inputDirs.map((dir) => {
        const pairPath = join(dir, 'manifest.json');
        if (!existsSync(pairPath)) {
            console.error(`[pack-dist] merge: 缺 manifest.json —— ${pairPath}`); process.exit(1);
        }
        const m = JSON.parse(readFileSync(pairPath, 'utf8'));
        if (m.schemaVersion !== SCHEMA) {
            console.error(`[pack-dist] merge: schemaVersion!=${SCHEMA} —— ${pairPath}(旧 dist 需重铸)`); process.exit(1);
        }
        for (const key of IDENTITY_KEYS) {
            if (typeof m.identity?.[key] !== 'string') {
                console.error(`[pack-dist] merge: 缺身份键 ${key} —— ${pairPath}`); process.exit(1);
            }
        }
        if (!Array.isArray(m.servers) || m.servers.length !== 1) {
            console.error(`[pack-dist] merge: servers[] 须恰一条(单平台产物)—— ${pairPath}`); process.exit(1);
        }
        return { dir, m, backend: m.servers[0] };
    });
    for (const key of IDENTITY_KEYS) {
        const seen = new Set(loaded.map((x) => x.m.identity[key]));
        if (seen.size !== 1) {
            console.error(`[pack-dist] merge: identity.${key} 跨输入不一致(${[...seen].join(', ')})`);
            console.error('[pack-dist] merge: 身份由源码派生 —— 各平台必须从同一棵树铸出');
            process.exit(1);
        }
    }
    const byPlat = new Map();
    for (const x of loaded) {
        const key = `${x.backend.platform}-${x.backend.arch}`;
        if (byPlat.has(key)) {
            console.error(`[pack-dist] merge: platform-arch 重复(${key};${byPlat.get(key).dir} 与 ${x.dir})`); process.exit(1);
        }
        byPlat.set(key, x);
    }

    // ③ ui 三元组(tar 名 + sha256 + entry)跨输入逐字一致(跨机确定性对账——
    //    任一平台 ui 与其余不一致即 fail,幂等漂移不可能无声进入 release)
    const ref = loaded[0].m.frontend;
    for (const x of loaded.slice(1)) {
        const f = x.m.frontend;
        if (f.tar !== ref.tar || f.sha256 !== ref.sha256 || f.entry !== ref.entry) {
            console.error(`[pack-dist] merge: frontend 三元组不一致(${x.dir}:${f.tar}/${f.sha256} vs ${ref.tar}/${ref.sha256})`); process.exit(1);
        }
    }

    // ③b server 块(P-018 / §1a schemaVersion 3):server 平台无关 —— 各输入必带且逐字一致
    //    (同一个 server bundle 跑在各平台 install tar 里;不一致 = 矩阵混了不同构建)
    const refServer = loaded[0].m.server;
    if (!refServer || typeof refServer !== 'object') {
        console.error(`[pack-dist] merge: 输入缺 server 块(§1a schemaVersion 3)—— ${loaded[0].dir}`); process.exit(1);
    }
    for (const x of loaded.slice(1)) {
        if (JSON.stringify(x.m.server) !== JSON.stringify(refServer)) {
            console.error(`[pack-dist] merge: server 块不一致(${x.dir} vs ${loaded[0].dir})`); process.exit(1);
        }
    }

    // ④ 本平台交付 tar(安装 tar)存在 —— 清单的 servers[].tar 指向它
    for (const x of loaded) {
        const installTar = `theia-remote-server-${x.m.identity.code}-${x.backend.platform}-${x.backend.arch}.tar.gz`;
        if (x.backend.tar !== installTar) {
            console.error(`[pack-dist] merge: servers[].tar 不是安装 tar(${x.dir}: ${x.backend.tar} ≠ ${installTar})`);
            console.error('[pack-dist] merge: 旧 dist 的 backend tar 已停发(它与安装 tar 同字节)—— 该平台需重铸');
            process.exit(1);
        }
        if (!existsSync(join(x.dir, installTar))) {
            console.error(`[pack-dist] merge: 交付 tar 缺失 —— ${join(x.dir, installTar)}`); process.exit(1);
        }
    }

    // 排序只影响输出顺序,不影响身份:三键来自源码,跨平台已校一致(上面那一步)。
    // Byte order, never localeCompare: the manifest's byte content must not
    // depend on the machine's locale (the same rule the identity normalization
    // follows — this one is about the manifest, not the keys, and both are
    // shipped bytes).
    const key = (x) => Buffer.from(`${x.backend.platform}-${x.backend.arch}`, 'utf8');
    const sorted = [...loaded].sort((a, b) => Buffer.compare(key(a), key(b)));

    // 输出:manifest.json(servers[] 按 platform-arch 排序;ui 取首个输入;
    // launch/envRequired 取各条目自带)+ tar 集拷贝(ui + 各平台交付 tar)
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const manifest = {
        // PROPAGATED, not restated: every input was asserted to be SCHEMA above,
        // so the merged set is the same schema by construction.
        schemaVersion: loaded[0].m.schemaVersion,
        identity: { ...loaded[0].m.identity },
        frontend: { ...ref },
        // P-018:server 块跳输入逐字携带(已校一致;平台无关)
        server: refServer,
        servers: sorted.map((x) => ({
            platform: x.backend.platform,
            arch: x.backend.arch,
            tar: x.backend.tar,
            sha256: x.backend.sha256,
            entry: x.backend.entry,
            runtime: x.backend.runtime,
            envRequired: x.backend.envRequired,
        })),
    };
    await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    await cp(join(loaded[0].dir, ref.tar), join(outDir, ref.tar));
    for (const x of sorted) {
        await cp(join(x.dir, x.backend.tar), join(outDir, x.backend.tar));
    }
    console.log(`[pack-dist] merge: ${sorted.length} 平台;code ${loaded[0].m.identity.code}`);
    console.log(`[pack-dist] merge: servers[${sorted.map((x) => `${x.backend.platform}-${x.backend.arch}`).join(', ')}]`);
    console.log(`[pack-dist] merge: ${outDir}/ 就绪(manifest.json + frontend + ${sorted.length} 交付 tar)`);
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

    if (MODE === 'frontend' || MODE === 'full') {
        // B1 迁移遗留清理:陈旧 `ui.tar` 会与 manifest.json 指向的 `frontend.tgz`
        // 并存,误导读壳/探针的人(rename 一次性,此行防复发)。
        await rm(join(DIST, 'frontend.tar'), { force: true });
        frontend = await pack('frontend', 'frontend.tgz', { gzip: true });
    }

    if (MODE === 'backend' || MODE === 'full') {
        // 每平台一份交付 tar = 安装 tar。它自带该平台需要的一切(lib/backend +
        // lib/webview + plugins/ + bin/ server + config/ + 它自己的 manifest.json 副本),
        // 所以旁边不再有第二份「runtime tar」—— 那个产物曾是 host 装配输入(壳自己
        // 解包一份 runtime),而 §9 退役了那条消费路径;两份并发的代价是同一份 ~54MB
        // 发两遍(实测:runtime tar = 安装 tar 减 bin/config,54.4MB vs 54.5MB)。
        //
        // 布局:打整个 stage(顶层即解包根)—— server 的 <installRoot> = 解包根,
        // server.yaml/env 占位据此替换;entry 仍 lib/backend/main.js(Theia app-root 层级)。
        // frontend/ 不入本 tar(它属 frontend.tgz:STAGE 里 cp ui 那份会被这里滤掉,
        // 避免重复 ~100M 且被壳的 frontend.tgz 解包覆盖)。
        const installName = installTarName();
        const installEntries = (await walkSorted(STAGE, '.')).filter((e) => !e.startsWith('frontend/'));
        await tar.c({ file: join(DIST, installName), cwd: STAGE, portable: true, noMtime: true, gzip: true }, installEntries);

        // 迁移清理(dist 只说这一版的话):
        //   - runtime tar 已停发(manifest.json 指向安装 tar),留着会让「交付集里有什么」说谎;
        //   - 别的版本的安装 tar 同样要删 —— release 的上传/挂载面是 glob
        //     (`theia-remote-server-*.tar.gz`),一份旧版本残件会跟着上车。
        for (const f of readdirSync(DIST)) {
            if (/^backend-.*\.tar(\.gz)?$/.test(f) || (/^theia-remote-server-.*\.tar\.gz$/.test(f) && f !== installName)) {
                rmSync(join(DIST, f), { force: true });
                console.log(`[pack-dist] removed stale artifact: ${f}`);
            }
        }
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
        console.log(`[pack-dist] code ${manifest.identity.code} (deps ${manifest.identity.deps} · servercore ${manifest.identity.servercore})`);
        console.log(`[pack-dist] frontend.tgz ${await sizeMB(join(DIST, 'frontend.tgz'))}MB ${frontend.sha256.slice(0, 19)}…`);
        console.log(`[pack-dist] ${installTarName()} ${await sizeMB(join(DIST, installTarName()))}MB ${(await fileSha256(join(DIST, installTarName()))).slice(0, 19)}…(交付 tar:bin/launcher + backend + plugins + config)`);
        console.log('[pack-dist] dist/ 就绪(v3 清单独立完整生成;v1 根 manifest.json 已随 protocol fold 退役)');
    } else if (MODE === 'frontend') {
        console.log(`[pack-dist] frontend.tgz ${await sizeMB(join(DIST, 'frontend.tgz'))}MB ${frontend.sha256.slice(0, 19)}…(半装配;manifest.json 未动)`);
    } else if (MODE === 'backend') {
        console.log(`[pack-dist] ${installTarName()} ${await sizeMB(join(DIST, installTarName()))}MB ${(await fileSha256(join(DIST, installTarName()))).slice(0, 19)}…(半装配,manifest.json 未动 —— 重打清单:make pack)`);
    } else {
        console.log(`[pack-dist] code ${manifest.identity.code}`);
        console.log('[pack-dist] dist/manifest.json 就绪(清单步;tar 未动)');
    }
}

await main();
