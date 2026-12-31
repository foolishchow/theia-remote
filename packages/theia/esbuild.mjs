/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 *
 * theia-remote (A-route transport spike, cloned from the standard-ide baseline):
 * the baseline's "no VIBE injection plugins" note carries over. The WS route-signal
 * mechanism (`__from__=<page URL>` on every WS dial) is NO LONGER a bundle-top
 * prototype patch here — it moved to a proper DI subclass: packages/access's
 * AccessConnectionSource (extends WebSocketConnectionSource, overrides
 * createWebSocket), rebound in the ui PRELOAD container via
 * theiaExtensions.frontendPreload (access/src/browser/). That's the idiomatic
 * customization point (Electron subclasses it the same way); the retired
 * esbuild prelude injection was a prototype monkey-patch doing the same job.
 * The target itself stays the stock same-origin derivation — we carry a route
 * signal, we don't rewrite where the WS dials (P-014). No token attached
 * (A-route: auth slot vacant; B-route is downstream).
 *
 * NOTE on secondary-window coverage: the old prelude was injected into BOTH browser
 * entries (bundle + secondary-window). The DI-rebind path covers the MAIN window via
 * its preload container; secondary-window preload coverage is a separate concern to
 * verify (see access/src/browser/connection-source.ts).
 *
 * KEPT (below): a post-build patch forcing the socket.io client to WEBSOCKET-ONLY
 * transport — same fix as the in-production ide/node/esbuild.mjs. Here the reason
 * is the SPLIT topology itself: socket.io v4 defaults to polling-first, and the
 * runtime's socket.io server sends no Access-Control-Allow-Origin header, so the
 * cross-origin XHR polling handshake from the static origin (:7777) to the runtime
 * (:3000) is CORS-blocked and engine.io-client retries polling forever without
 * ever dialing websocket — the ui hangs past "container created" and the
 * shell never attaches (empirically observed 2026-11-28, probe boot phase).
 * Rewriting the default transports to `["websocket"]` makes the first dial a WS
 * upgrade, which is the intended cross-origin transport (Origin allowlist, lock ②).
 * Both WS-dialing entries are rewritten (bundle.js + secondary-window.js) — the
 * same dual-entry principle as the prelude injection above.
 */
import { browserOptions, watch } from './gen-esbuild.browser.mjs';
import { nodeOptions } from './gen-esbuild.node.mjs';
import esbuild from 'esbuild';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// NOTE: the retired prototype-patch prelude injection (esbuild preload of
// src/browser/theia-remote-ws-prelude.js into BOTH browser entries) is GONE —
// `__from__` is now carried by a proper DI subclass, packages/access's
// AccessConnectionSource, rebound in the ui PRELOAD container
// (theiaExtensions.frontendPreload). See access/src/browser/ for the timing
// rationale (preload rebind beats the @postConstruct socket dial).
// 同上行的 plugins mutate 模式。三个定制:
// 1) keepNames:minify 的类名 mangle 会击穿探针的 DI 容器 needle(按 id.name
//    扫 binding)与 Theia 的 named-binding RPC;keepNames 保名(体积代价换机制完整,
//    实测 matrix 副窗 gate)。
// 2) sourcemap:与 production 解耦,恒 linked —— map 产在 lib(本地/调试可诊断),
//    并**随交付物发货**(B1:ui 交付 tar 整体 gzip,map 压完约 25MB,不再
//    吃光 minify 收益;`.gz` 副本不入 staging 但 map 本体入)。map 里的构建机路径
//    由下面的 normalizeSourceMaps 归一化。
browserOptions.keepNames = true;
nodeOptions.keepNames = true;
browserOptions.sourcemap = 'linked';
nodeOptions.sourcemap = 'linked';

// 3) nodePaths:把裸导入(@theia/* 等)钉到 packages/theia/node_modules,让整张
//    node bundle(含 runtime 贡献包 theia-remote-access)解析到**同一份** @theia/core。
//    背景:access(原 guard)挪到 packages/access 后,它 import 的 @theia/core/lib/node/ws-request-
//    validators 会按 node 解析往上走到**仓库根** node_modules(npm 为 host/electron
//    workspace hoist 了一份 @theia/core),而主 bundle(entry 在 packages/theia 下)用的是
//    packages/theia/node_modules 那份 —— 两份物理副本 = 两个不同的
//    WsRequestValidatorContribution symbol 实例,access 模块的 `unbind(
//    WsRequestValidatorContribution)` 便找不到绑定(报「Could not unbind」),runtime 起
//    不来。nodePaths 让 esbuild 先从 packages/theia/node_modules 解析裸导入,access 与主
//    bundle 共用同一 @theia/core 实例,symbol 身份一致,unbind/rebind 恢复正常。
//    (access 在 packages/theia 内时无此问题——它随主 bundle 走同一份;挪出后必须显式钉。)
//    注:实测 nodePaths 不足以覆盖 esbuild 对 scoped 包的目录上溯(esbuild 仍从根
//    node_modules 解析 access 的 @theia/core)。改用更强制的 alias:把 @theia/core 直接
//    映射到那份**唯一物理副本的绝对路径**,access 与主 bundle 必然共用同一副本 = 同一
//    symbol 实例,unbind/rebind 恢复。
//    PATH RESOLUTION (robustness): DON'T hardcode packages/theia/node_modules/@theia/core —
//    npm workspace hoisting MOVES @theia/core around (a root `npm install` hoisted it to
//    <root>/node_modules/@theia/core and DELETED the packages/theia copy, which made a
//    hardcoded alias fail with "remapped ... but couldn't be resolved" → 2963 build errors).
//    Instead resolve wherever @theia/core ACTUALLY lives right now, from this file's dir
//    (packages/theia) so it follows the same resolution esbuild uses for the main bundle.
import { createRequire } from 'node:module';
// fileURLToPath, NOT `new URL(...).pathname`: on Windows the latter yields `/D:/a/...`
// (a leading slash in front of the drive), and every path derived from it is garbage —
// `require.resolve` then cannot find @theia/core and the build dies at the first line.
// Found by the release rehearsal 2026-12-19: linux + both macs green, win32 red.
const requireFromHere = createRequire(fileURLToPath(import.meta.url));
const THEIA_CORE_REAL = requireFromHere.resolve('@theia/core/package.json').replace(/\/package\.json$/, '');
// Pin BOTH bundles (node AND browser) to the SAME physical @theia/core. The runtime
// needs it so access's WsRequestValidatorContribution symbol matches the main bundle's
// ("Could not unbind"). The BROWSER needs it for the same reason on the ui half:
// now that access declares @theia/core as a dep (packages/access/package.json), npm
// materializes a SECOND copy under packages/access/node_modules/@theia/core, so the
// frontendPreload module's import of WebSocketConnectionSource would resolve to a
// DIFFERENT class than the main bundle's WebSocketConnectionSource (which
// messaging-frontend-module binds) — the preload rebind would bind the wrong class
// identity and never take effect (symptom: isBound=false, our subclass never constructed,
// WS dials carry no __from__ route signal → gateway shells can't route them → the shell
// never attaches).
// Aliasing forces access's ui import onto the very same copy the main browser
// bundle uses, so rebind(WebSocketConnectionSource) mutates the binding the dial
// actually resolves. Verified 2026-12-11: without the browser alias G7 fails
// (open lines carry no __from__); with it G7 PASS (every WS carries the page URL).
// 1.77 起:**alias 已不可用,改由构建期断言守这条不变量**(2026-12-18 实测)。
// esbuild 的 `alias` 按**路径前缀**替换,然后把剩下的部分当**文件路径**解析 ——
// 它绕过包的 `exports` map。而 1.77 的运行时包全部 ESM 化后,`@theia/core/shared/*`
// 是 exports 条目而不是磁盘文件,于是 alias 把每一条都变成不可解析的绝对路径
// (281 个 build error,`shared/react/jsx-runtime` / `shared/@lumino/coreutils` …)。
// alias 想守的是「access 与主 bundle 共用同一份 @theia/core」= 一份物理副本;
// 那件事现在直接断言:安装树里只允许存在一个 @theia/core,否则构建期响亮失败。
// (历史:P-2 之前 npm 会把 @theia/core 同时放在仓库根与 packages/access 下,两份 =
// 两个 WsRequestValidatorContribution symbol,access 的 unbind 找不到绑定,runtime 起不来。)
const CORE_REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CORE_COPIES = ['.', 'packages/theia', 'packages/access', 'packages/launcher', 'examples/web', 'host/electron']
    .map(root => path.join(CORE_REPO_ROOT, root, 'node_modules/@theia/core/package.json'))
    .filter(candidate => fs.existsSync(candidate));
if (CORE_COPIES.length !== 1) {
    console.error(`[theia-remote-esbuild] 安装树里有 ${CORE_COPIES.length} 份 @theia/core(必须恰好 1 份 —— 两份 = 两个 symbol 实例,unbind/rebind 失效):`);
    for (const copy of CORE_COPIES) {
        console.error(`  - ${copy}`);
    }
    process.exit(1);
}
console.log(`[theia-remote-esbuild] @theia/core: single copy at ${CORE_COPIES[0].replace(CORE_REPO_ROOT + '/', '')} (resolved as ${THEIA_CORE_REAL.replace(CORE_REPO_ROOT + '/', '')})`);

// Half selection (--half browser|node; absent = both halves — plain `theia build`
// semantics unchanged). The product chain is split into frontend/backend half
// targets (Makefile `build-ui`/`build-runtime`); this file stays the ONE
// bundling entry either way. gen-esbuild's own yargs parser is non-strict, so
// the extra flag is tolerated when theia build forwards argv. The post-build
// socket.io patch below belongs to the browser half only.
// IMPORTANT: only the selected half's context is CREATED — an esbuild context
// holds a live service connection, and an undisposed one keeps the node
// process from exiting (found the hard way: half builds hung at exit).
const halfIdx = process.argv.indexOf('--half');
const HALF = halfIdx === -1 ? 'all' : process.argv[halfIdx + 1];
if (!['all', 'browser', 'node'].includes(HALF)) {
    console.error(`[theia-remote-esbuild] --half expects browser|node (got "${HALF}")`);
    process.exit(1);
}

// --- sourcemap 可移植化(构建机路径不得进交付物)------------------------------
// esbuild 把**绝对路径**写进 `sources[]`,于是本仓库的检出路径
// (`/Users/<me>/Workspaces/<checkout>/node_modules/...`)被烘进每一个 `.map`。
// 两种 scheme 各有一份:普通文件是 `file:///Users/...`,node_modules 里的**原生插件**
// 是 `node-file:/Users/...`(esbuild 用一段合成的 `require(path)` wrapper 包它,那段
// wrapper 的 sourcesContent 里也带着同一个绝对路径)。两处后果,后一处才是要紧的:
//   1. 交付物泄漏构建机的目录布局(对用户无意义);
//   2. **复铸可比性**:前端半的 map 是交付物字节的一部分(没有 excludeMaps),所以
//      同一份源码换个检出路径重铸就是不同的字节。身份(`code`)现在来自源码、不看字节,
//      于是一条换机就红的门不会再被这条击穿;但「同一 `code` 重发时前端 tar 逐字节相同」
//      这条(协议 §1a / R-3.6)仍然要求 map 与构建机路径无关 —— 同机复铸看不出问题,
//      换 worktree / CI 路径 / 跨机才会现形。
// 归一化只改**本仓库根前缀**,scheme 与其余部分逐字保留:
//   file://<repoRoot>/node_modules/x.ts    →  webpack://theia-remote/node_modules/x.ts
//   node-file:<repoRoot>/native/x.node     →  node-file:webpack://theia-remote/native/x.node
//   (后者只出现在后端 map 的 drivelist / @parcel/watcher-*.node 上,实测 4 条;那几条的
//    sourcesContent 是 esbuild 合成的 wrapper,一并归一化——只碰这几条,不碰任何真实源码
//    文本,免得把用户代码里恰好写到的路径改掉。)
// 这些绝对 URL 不是事故,是 @theia/bundle-plugin 的 `sourceMapPathsPlugin` **故意**写的:
// 相对路径在 HTTP host root 之上会被折叠,调试器就找不到磁盘上的原始源码;绝对 file URL
// 对 Node 与 Chrome 两种调试适配器都统一有效,还能省掉 launch 配置里的
// `sourceMapPathOverrides`。本仓保留这个**开发期**收益(见上面第 2 条:map 产在 lib),
// 只在**打包形态**上纠正它——代价照实记:源码树路径变成 `webpack://theia-remote/...`
// 之后,调试器不再自动把断点对回磁盘文件,要读源码靠 map 内嵌的 sourcesContent
// (它一直都在,4233/4233 条);若要按路径跳磁盘,launch 配置里补一条
// `sourceMapPathOverrides: {"webpack://theia-remote/*": "${workspaceFolder}/*"}`。
// 顺序是硬约束:esbuild 按**注册顺序**跑 onEnd,而 `compressAssetsPlugin` 会把
// `.gz` 兄弟文件按当时的字节压出来(上游注释明写"register this plugin last")。
// 所以本插件必须排在 `sourceMapPathsPlugin` 之后、`compressAssetsPlugin` **之前**
// ——否则 `.map.gz` 压的是未归一化的字节,构建机路径照样进交付面(实测踩过:
// 6 个 `*.map.gz` 里各 1 处)。`.gz` 虽不入 staging,但它在 lib/frontend 里,
// 是 `ui.tgz` 的输入。
//
// 为什么是 `webpack://`:它在这张 map 里**已是在用的 scheme**(上游 webpack 建的
// 依赖就这么标:`webpack://vscode-uri/src/uri.ts`,实测 134 条),而且它是**不可取**的
// 虚拟命名空间——devtools 把它渲染成分组树、不发请求、不会 404。若改写成相对路径,
// devtools 会相对 map 的 URL 去取 `<host>/node_modules/...` 而取不到(源码内容其实
// 已内嵌在 sourcesContent 里,取不取到都不影响阅读,只是多一轮 404)。
// 上游烘进去的绝对路径(形如 `/home/<user>/Git/OpenSource/theia/vscode/...`)不动:它们来自
// 已发布的 npm 包,跨机逐字节相同,不是本机的环境产物。
// 归一化量入构建日志(而不是静默):将来若换个角落又冒出绝对路径,这行数字会变——
// 不必等到跨机对账才发现。
const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url));   // packages/theia
const LIB_DIR = path.join(PACKAGE_ROOT, 'lib');
const REPO_ROOT = path.resolve(PACKAGE_ROOT, '..', '..');           // 仓库根(检出路径前缀就是它)
const SOURCE_MAP_NAMESPACE = 'webpack://theia-remote/';
// 把 scheme 摘掉之后,绝对路径可能的长相:POSIX(`/Users/.../`)、Windows 正斜杠、
// Windows 原生反斜杠。末尾必带分隔符,保证只匹配**目录前缀**(不误伤兄弟目录)。
const ROOT_SPELLINGS = [...new Set([
    REPO_ROOT.replaceAll('\\', '/') + '/',
    REPO_ROOT + path.sep,
])];
const NORMALIZED_SCHEMES = ['file://', 'node-file:'];

function walkFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkFiles(full));
        } else {
            out.push(full);
        }
    }
    return out;
}

/** `file://` 的 Windows 形态是**三斜杠**:`file:///D:/a/…` —— 盘符前多一个前导斜杠。
 *  不剥掉它,`rest` 永远配不上 `D:/a/…` 那条 spelling,归一化静默失效(不是报错,
 *  是把绝对路径原样留在 map 里)。2026-12-19 首发预演实测:win32 上 4012 → 4 条
 *  re-rooted、12541 条 absolute left as-is ⇒ 同一份源码在 Windows 上铸出另一个
 *  ui.tgz(release 的跨平台三元组校验当场拦下)。 */
const stripDriveSlash = (p) => (/^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p);

/** 一条 source 的可移植形态;未命中本仓库根前缀则原样返回。 */
function portableSource(source) {
    for (const scheme of NORMALIZED_SCHEMES) {
        if (!source.startsWith(scheme)) continue;
        const rest = stripDriveSlash(source.slice(scheme.length));
        for (const spelling of ROOT_SPELLINGS) {
            if (rest.startsWith(spelling)) {
                // `file://` 由命名空间**取代**(不是叠在前面:那是 file://webpack://…
                // 这种半截 URL);`node-file:` 要保留,它标的是"这是原生插件"这个种类。
                const keep = scheme === 'file://' ? '' : scheme;
                return keep + SOURCE_MAP_NAMESPACE + rest.slice(spelling.length);
            }
        }
    }
    return source;
}

/** 文本里的仓库根前缀 → 命名空间(只用于 node-file: 那几条合成 wrapper)。 */
function portableText(text) {
    let out = text;
    for (const spelling of ROOT_SPELLINGS) {
        out = out.split(spelling).join(SOURCE_MAP_NAMESPACE);
    }
    return out;
}

function normalizeSourceMaps() {
    let maps = 0, reRooted = 0, wrappers = 0, keptAbsolute = 0;
    for (const sub of ['frontend', 'backend', 'webview']) {
        const dir = path.join(LIB_DIR, sub);
        if (!fs.existsSync(dir)) continue;
        for (const file of walkFiles(dir)) {
            if (!file.endsWith('.map')) continue;
            const raw = fs.readFileSync(file, 'utf8');
            if (!ROOT_SPELLINGS.some(spelling => raw.includes(spelling))) continue;
            // 结构化重写:只动 sources(以及那几条合成 wrapper 的 sourcesContent),
            // mappings 一个字节都不碰。实测这张 map 就是 JSON.stringify 的输出
            // (round-trip 逐字节相同),所以重写不引入格式漂移。
            const map = JSON.parse(raw);
            const external = [];
            let touched = 0;
            map.sources = (map.sources || []).map((source, index) => {
                const portable = portableSource(source);
                if (portable === source) {
                    if (/^(file:\/\/|node-file:)/.test(source)) keptAbsolute += 1;
                    return source;
                }
                touched += 1;
                if (source.startsWith('node-file:')) external.push(index);
                return portable;
            });
            if (touched === 0) continue;
            if (Array.isArray(map.sourcesContent)) {
                for (const index of external) {
                    const content = map.sourcesContent[index];
                    if (typeof content === 'string') {
                        map.sourcesContent[index] = portableText(content);
                        wrappers += 1;
                    }
                }
            }
            fs.writeFileSync(file, JSON.stringify(map));
            maps += 1;
            reRooted += touched;
        }
    }
    if (maps > 0) {
        console.log(`[theia-remote-esbuild] sourcemaps portable: ${reRooted} sources re-rooted in ${maps} map(s) → ${SOURCE_MAP_NAMESPACE}`
            + ` (+${wrappers} synthetic native-module wrapper(s) normalised; ${keptAbsolute} upstream absolute path(s) left as-is)`);
    }
}

// onEnd 而不是“rebuild 之后调一次”:两个半各带一份、watch 的每次重建都会跑到,
// 不必在三个调用点重复(也躲开 watch 路径上“先 watch 后归一化”的时序)。
const sourceMapPortabilityPlugin = {
    name: 'theia-remote-sourcemap-portability',
    setup(build) {
        build.onEnd(result => {
            if (result.errors.length === 0) {
                normalizeSourceMaps();
            }
        });
    },
};
// 插在压缩插件**之前**(node 半没有压缩插件,则追加到末尾——它已经排在
// sourceMapPathsPlugin 之后)。
function registerBeforeCompression(options) {
    const plugins = options.plugins ?? [];
    const at = plugins.findIndex(plugin => plugin?.name === 'theia-compress-assets');
    options.plugins = at === -1
        ? [...plugins, sourceMapPortabilityPlugin]
        : [...plugins.slice(0, at), sourceMapPortabilityPlugin, ...plugins.slice(at)];
}
registerBeforeCompression(browserOptions);
registerBeforeCompression(nodeOptions);

// --- 每一半自己清自己的输出(build-clean-step,2026-12-31)-----------------
// 为什么不是目录级 rm -rf:lib/frontend 被**两个**步骤写 —— 脚手架(build-theia)
// 写 index.html,browser 半写其余 25 个文件。目录级清理会把 index.html 一起删掉,
// 而半目标不重建它,于是铸出一份**缺入口**的 ui.tgz(清单的 ui.entry 指的就是
// ui/index.html),而 code 照样不变。所以清理范围必须由"这一步写了什么"推导。
//
// 做法:开铸前把这一半的输出目录整体**挪到一边**,于是 esbuild 写出来的那一份
// 就只有它自己写的东西("写了什么"不再需要猜)。铸完:
//   ① 这份新目录 = 这次写出来的 → 记成清单(lib/.<half>-outputs.json);
//   ② 挪走的那份里,**不是这一半上次写的**文件搬回来(index.html 这类脚手架产物);
//   ③ 是这一半上次写的、这次没再写的 → 就地丢弃(上游删掉的入口在这里消失)。
// 清单住 lib/ 下而不是 lib/frontend 里:后者是 ui.tgz 的输入,多一个文件就是多一组字节。
const HALF_OUTPUT_DIRS = { browser: ['frontend', 'webview'], node: ['backend'] };
const outputStampPath = (half) => path.join(LIB_DIR, `.${half}-outputs.json`);
const prevDirPath = (half) => path.join(LIB_DIR, `.${half}-prev`);

function relFiles(root) {
    const out = [];
    if (!fs.existsSync(root)) return out;
    for (const file of walkFiles(root)) {
        out.push(path.relative(root, file).split(path.sep).join('/'));
    }
    return out.sort();
}

function readStamp(half) {
    try {
        const parsed = JSON.parse(fs.readFileSync(outputStampPath(half), 'utf8'));
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null; // 首次运行:没有清单 ⇒ 挪走的那份全部视为外来文件,等价于今天的行为
    }
}

/** 开铸前:把这一半的输出目录整体挪开,让 build 写出的只有它自己写的。 */
function setAsideOutputs(half) {
    const prev = prevDirPath(half);
    fs.rmSync(prev, { recursive: true, force: true });
    fs.mkdirSync(prev, { recursive: true });
    for (const sub of HALF_OUTPUT_DIRS[half]) {
        const dir = path.join(LIB_DIR, sub);
        if (fs.existsSync(dir)) fs.renameSync(dir, path.join(prev, sub));
    }
}

/** 铸完之后:记下这次写出来的,并把外来的文件从挪走的那份搬回来。 */
function settleOutputs(half, last) {
    const prev = prevDirPath(half);
    const fresh = [];
    for (const sub of HALF_OUTPUT_DIRS[half]) {
        for (const rel of relFiles(path.join(LIB_DIR, sub))) fresh.push(`${sub}/${rel}`);
    }
    fs.writeFileSync(outputStampPath(half), JSON.stringify(fresh, null, 2) + '\n');
    const written = new Set(last ?? []);
    let restored = 0;
    for (const rel of relFiles(prev)) {
        if (written.has(rel)) continue; // 这一半上次写的、这次没再写 → 丢(上游删掉的入口)
        const to = path.join(LIB_DIR, rel);
        if (fs.existsSync(to)) continue; // 这次又写了(内容以这次为准)
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(path.join(prev, rel), to);
        restored += 1;
    }
    fs.rmSync(prev, { recursive: true, force: true });
    return { written: fresh.length, restored };
}

/** 铸失败:把挪走的那份原样搬回来(别让一次失败的构建把产物目录留在半空)。 */
function restoreOutputs(half) {
    const prev = prevDirPath(half);
    for (const sub of HALF_OUTPUT_DIRS[half]) {
        const to = path.join(LIB_DIR, sub);
        const from = path.join(prev, sub);
        if (!fs.existsSync(from)) continue;
        fs.rmSync(to, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(from, to);
    }
    fs.rmSync(prev, { recursive: true, force: true });
}

const browserContext = HALF !== 'node' ? await esbuild.context(browserOptions) : undefined;
const nodeContext = HALF !== 'browser' ? await esbuild.context(nodeOptions) : undefined;

// Post-build: force socket.io WEBSOCKET-ONLY in BOTH browser bundles. socket.io's
// Manager defaults to `["polling","websocket","webtransport"]` and always opens the
// FIRST transport (polling) before upgrading; cross-origin polling XHR needs CORS
// headers the runtime does not send (see header note), so under the split topology
// polling can never handshake — every connection must be a WS upgrade. In-repo
// production precedent: ide/node/esbuild.mjs does the same rewrite (there for the
// token guard, here for cross-origin CORS), extended to the secondary window too.
const FRONTEND_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'frontend');
const DEFAULT_TRANSPORTS = '["polling", "websocket", "webtransport"]';
const WEBSOCKET_ONLY = '["websocket"]';
// minify 会吃掉数组字面量逗号后的空格(pair-dist production build 实测),
// 锚串两形态都要认(dev 形态 / minify 形态),否则 patch 静默失效。
const DEFAULT_TRANSPORTS_MIN = '["polling","websocket","webtransport"]';
function forceWebsocketOnly() {
    for (const name of ['bundle.js', 'secondary-window.js']) {
        const bundlePath = path.join(FRONTEND_DIR, name);
        if (!fs.existsSync(bundlePath)) continue;
        const src = fs.readFileSync(bundlePath, 'utf8');
        if (src.includes(DEFAULT_TRANSPORTS) || src.includes(DEFAULT_TRANSPORTS_MIN)) {
            const patched = src
                .replaceAll(DEFAULT_TRANSPORTS, WEBSOCKET_ONLY)
                .replaceAll(DEFAULT_TRANSPORTS_MIN, WEBSOCKET_ONLY);
            fs.writeFileSync(bundlePath, patched);
            console.log(`[theia-remote-esbuild] socket.io transports forced to websocket-only: ${name}`);
        } else if (!src.includes(WEBSOCKET_ONLY)) {
            console.warn(`[theia-remote-esbuild] WARN: default transports string not found in ${name}; transport not patched`);
        }
    }
}

if (watch) {
    // watch = both halves always (half selection is a production-chain concern)
    await Promise.all([
        browserContext.watch(),
        nodeContext.watch(),
    ]);
    forceWebsocketOnly();
} else {
    // 挪开 → 铸 → 记账 → 搬回外来文件。顺序是硬约束(挪开之后 esbuild 写出的
    // 才是"这一半自己写的",清单才有意义)。
    const halves = HALF === 'all' ? ['browser', 'node'] : [HALF];
    const last = {};
    for (const h of halves) {
        last[h] = readStamp(h);
        setAsideOutputs(h);
    }
    try {
        if (HALF !== 'node') {
            await browserContext.rebuild();
            await browserContext.dispose();
        }
        if (HALF !== 'browser') {
            await nodeContext.rebuild();
            await nodeContext.dispose();
        }
    } catch {
        for (const h of halves) restoreOutputs(h);
        process.exit(1);
    }
    for (const h of halves) {
        const { written, restored } = settleOutputs(h, last[h]);
        if (restored > 0) {
            console.log(`[theia-remote-esbuild] ${h} half: ${written} output(s) written, ${restored} foreign file(s) restored`);
        }
    }
    if (HALF !== 'node') {
        forceWebsocketOnly();
    }
}
