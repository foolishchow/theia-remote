# AGENTS.md

Project-level instructions for AI agents working in this repository (**theia-remote**).

## 项目定位

- 本仓是 **theia-remote 能力线**独立仓(transport protocol 参照实现 + 一致性测试)。
- 协议 = `docs/theia-remote-transport-protocol.md`(自足文档,与本仓实现同仓演进);协议条款改动须连带审视探针绿线。

## 仓布局与目录判据(packages/examples/tests 分层)

```
packages/theia         构建装置 + 产物对锚点(前端/后端构建输入现居 packages/access)
packages/access        theia-remote-access:**两维一包**(browser 半分 `transport/` + `host/`):①**分离机制**——无条件装配,判据不属本包(§9 裁定 2:判据在边缘)= 前端 ConnectionSource(唯一传输业务 = 传 `__from__`)+ 后端模块(让出判据位:unbind stock 的三个 WS validator,拓扑使能);②**宿主体验**——声明式,同一通道 `__theiaHostCapabilities`,未声明 = stock(协议 §10)= 宿主右键菜单渲染器 / 宿主菜单栏 / 宿主窗服务 / 宿主外观声明 / 窗口拖动面;③**产物布局**——无条件、与宿主无关、非声明式(不是 §10 族,别来找 capability 键)= Explorer 的 Outline 分区(`explorer-outline.ts`)+ 顶栏居中标题(`title-bar.ts`;唯一读声明的输入 = 宿主按窗口声明的 `title: {version:1,label}`,并进标题的模板偏好 = `window.titleMachineName`)
packages/launcher      theia-remote 启动器(CLI + yaml → 单文件 server 可执行;TCP 边缘 + Bearer 鉴权 + spawn 子进程 UDS 内部监听)
packages/electron      **桌面宿主 = 交付产物**(向最终用户交付 Windows/macOS 安装包;JS/Electron;纯 relay,连接不 spawn):上游是**用户配置的目标列表**(壳自己的 `userData/backends.json` = 唯一配置面,不认 `examples/backends.json`;部署者播种一次 = `scripts/seed-fleet.mjs`)+ 独立服务器列表窗 + 原生 Servers 菜单(串行切换),每目标各自凭证 + 每次切换 brand 对账;随包携带一份 pairing(`pair.json + frontend.tgz`)= 壳服务的静态面,装配校验(sha256 / schemaVersion)恒在、与来源无关。**不在 buildId 面内**
patches/                产物依赖补丁(两条;根 postinstall patch-package 应用,文件名跟着钉版走 —— 升 Theia 时 patch-package 响亮失配,那正是重铸补丁的穿越点):
                        `@theia/core+1.78`:backend `--socket-path` 内部监听,launcher 内部 spawn 消费;
                        `@theia/plugin-ext+1.78`:`collectSelectors` 的展开态 root 图标回退(只声明 `folder` 的图标主题,根行展开后不再丢图标;见该补丁内注)
examples/backends.json  **demo 清单 = 唯一拓扑声明**:一个文件讲完这个 demo 怎么玩(哪些机器/地址/凭证/workspace)。部署者与两个参照壳(web/gpui)读同一份,没人写回;交付的 electron 宿主**不认它**(它读自己的 `userData/backends.json`,部署者用 `packages/electron/scripts/seed-fleet.mjs` 播种一次)(改 token 再重启 = 轮换;加一条 = 多一台机器)。`THEIA_REMOTE_BACKENDS_FILE` = 部署者与参照壳的路径覆盖(electron 不读);**冻结**:schema 演进不改这份文件—— 字段 canonical 名 = `name`,读者以 `entry.name ?? entry.prefix` 兼容其中的 legacy `prefix` 写法。字段语义:`name` = 纯标签(菜单行/切换句柄/日志 tag;web 派生用作路由段)、`host:port+pathname` = 地址 = 身份、`workspace`(可选)= 播种源——省略 = 部署者用仓内种子 `examples/backend/workspace-seed/`(只在目标 `workspace/` 目录为空时拷贝一次;shell 不消费此字段)、部署者目录键 = `id = slug(host)-port[-slug(pathname)]`(规则生成,仅部署者消费,不上 wire)
examples/backend     权威启动者:按清单逐机解包安装 tar + 写边缘 server.yaml + spawn 边缘 + 监管(respawn;它是这个 demo 的 systemd)
examples/web      生产参照宿主:网关形态(前缀亲和 + __from__ 路由 + 资产面反代)
examples/gpui-webview   桌面变体宿主(Rust/GPUI+wry;宿主正交第三形态):同样按清单取地址+凭证,原生侧栏切换
tests/                三个一致性探针(独立复现,零 import 实现件/协议层)+ `one-off/`(一次性取证脚本:不是探针、不在绿线、无 gate)
```

四条目录判据(布局演进与代码归属争议时以这四条为准):

1. **重铸边界**:内容进 buildId 的源 = `packages/access/src/`(前端 ConnectionSource 载 `__from__` + 后端让出判据位(unbind stock 三个 WS 验证器,不 bind);改动必重铸);投影/实现/示范/探针全在产物外。包结构的第一原则是**消费者视角**(写壳的人抄 examples,产物构建在 theia),维护纪律不得反噬包结构。(**重铸 = 三件**:`packages/access/src/` → `lib/` 两半,`packages/launcher/src/` → `bin/` bundle;三者都在 buildId 派生面内,任一变即新 buildId——见下文「产物重铸纪律」。**面外** = `packages/theia`(装置)与 `packages/electron`(宿主 app):改宿主源码 **buildId 不变**,这是 §1「产物对宿主无关」的直接推论 —— 宿主不是配对的一部分,同一配对被多形态宿主消费。**自检**:动过 `packages/electron/` 后 `make build` 复跑一次 buildId,必须与动之前相同(实测 2026-12-18:整条配置面重写,buildId 仍 `b-3082dcc764f3`)。)
2. **承诺等级**:`theia` = 构建装置(产物对);**`electron` = 交付产物**(向最终用户交付 Windows/macOS 安装包 ⇒ 升格为产品面,承诺与 known simplification 都成文);`examples` = **两形态参照实现**(web 生产主参照 / gpui-webview 桌面变体 Rust/GPUI)——零承诺示范(known simplification 明示),**各自独立可抄**(零 packages 依赖;gpui 为独立 Rust crate);协议的 TS 投影已内联(guard 的 wire 名)。**升格判据**:我们向最终用户交付哪个宿主,哪个离开 examples;其余保持参照。
3. **演进轨道**:examples 由需求驱动;theia 由 Theia 版本线驱动。两条轨道不交叉。版本线现携带两条补丁(`patches/@theia/core`:backend `--socket-path`,launcher 内部 spawn 消费;`patches/@theia/plugin-ext`:图标主题的展开态 root 图标回退)——bump 版本时 patch-package 响亮失配报错 = 显式穿越点,须随线重铸补丁(或上游已收编则退役补丁)。
4. **workspace 单点化(两轴分离)**:包身份(package.json 存在)≠ 成员资格(workspaces 数组)。判据 = 目录需要自己的 node_modules 才成员化——当前成员 = `packages/theia`、`packages/electron`、`packages/launcher`。npm 包名 import 化/发布 = 独立后续事项。**`packages/launcher` 是 2026-12-19 补进来的**:它的构建依赖(commander 12 / esbuild / typescript)原本只存在于一份本地残留的 `packages/launcher/node_modules`,`make install` 从不装它 —— 本机能跑,是因为那份残留还在。CI 首次真跑当场揭穿:esbuild 落到根上的 `commander@5`,launcher 一启动就 `showHelpAfterError is not a function`。判据在这里的读法:**`npm ci` 之后能不能构建**,不是**这台机器上能不能构建**。

代码改动绿线(受影响探针必须全绿才可提交):

```sh
node tests/probe-backend-contract.mjs   # 7 gate(backend access 契约直测:空闸见证 V1/V2 + webview vhost W1-W4 + REST 面 M6 + 交付 tar 布局;探针自起 backend,零壳。**as-run = 裸 backend = §9 裁定 1 下不存在的形态**:产物级证据,永不作拓扑合规证据)
node tests/probe-electron-demo.mjs      # 60 gate(桌面宿主:CDP,Linux CI 走 xvfb;布局断言 G2.1a(侧栏宽,轮询到稳定再断言未塌陷 —— 内容 gate 看不见侧栏塌成 0);功能面 + offline/reconnect + download + secondary window + 原生右键菜单/菜单栏 + 装配瘦身面 + frontend 篡改拒绝 + 边缘消费面 E1-E7 + 宿主外观声明 G2.20 + 原生右键菜单 G2.21 + 窗口拖动面 G2.23 + RPC 平面 IPC 双工 G2.24(产物零 TCP ws 升级 + 7777 监听退役拒连;会话 origin = 每机 `<uid>.localhost` 拦截 vhost,P-020)+ 新窗与外链裁决 E8-E10(协议 §6a:外链交 OS 浏览器 / 同源新窗拒绝 / 空白窗接管)+ 字段层 G5:pathname 端到端(剥前缀代理)/校验面/唯一性三键 + REST 两面 G2.25/G2.26(下载真发 200 + 上传落盘;G2.15 的「不是 404」放过了恒 403 的坑)+ 配置归属 G7:播种面/坏源拒绝/首运行空态不代写/手改热加载/用户文件校验 + onboarding G6:列表窗空态/独立服务器表单窗/内联拒绝/空态关窗/Test 三态/行内 ✎ 编辑 + Remove + SCM 发现 G2.27 + TS 诊断 G2.28(两条此前零 gate 的插件面;探针的插件集从 3 扩到 7 —— gate 的 subject 没装就不算 gate))。as-run = §9 合规拓扑(探针扮演部署者,安装 tar 取自产物源)
node tests/probe-web-demo.mjs           # 33 gate(网关形态:__from__ 路由 + 携带/拒绝面 + 前缀亲和 + 装配瘦身面 G2.4a + frontend 篡改拒绝 G2.4b + 部署者 launcher 完整性拒绝 G2.4d + launcher 边缘消费面 G9(含 G9.6 backend 日志文件:backend.log + backend.console.log 两份都在盘、edge 行两份都不在) + 宿主外观声明 G11.1-G11.7(含窗口拖动面未声明 = stock),自带起停)。as-run = §9 合规拓扑(每台机器一个边缘,安装 tar 取自产物源);自带端口 pre-flight(3001/3002 被占 → exit 2,不碰别人的边缘)
npx tsc -p examples/web/tsconfig.json && npx tsc -p packages/electron/tsconfig.json
# 上两句只是**类型检查**门。`make clean` 会连 `examples/*/lib` 一起删,而 `make build` 不重建 examples:
# 此时探针会红在装置上(web = `[gwhost] MODULE_NOT_FOUND` 缺 `lib/host.js`;electron = 等 `session.html` 超时,
# 因为 tsc 不拷 HTML)。clean 之后用 `npm --prefix examples/web run build` + `npm --prefix packages/electron run build`
# (后者 = tsc + `copy-renderer.mjs`)。
make check-electron-layers                                 # 分层门:servers/ ↮ theia/ 不得互相 import(跨平面接线只在 main.ts)
make check-repo                                            # 发布面门(零构建,秒级):公开快照零内部标识符(check-snapshot)+ workflow 图/单一写者/资产面对账(check-release);CI 的 repo-checks 跑同样两句
npm --prefix packages/launcher run typecheck              # launcher .ts 源(strict;唯一检查面——esbuild 只剥类型不查)
```

**公开快照纪律(`scripts/make-snapshot.mjs`)**:公开仓的内容 = 从**跟踪面**(`git ls-files`)导出的**单 commit 快照**,排除**内部过程记录目录**(`EXCLUDE_PREFIXES` 的唯一一项:过程记录 + Action 文档 = 自指自解;该目录名只许出现在脚本里)。三条硬约束:①**内部标识符零命中**是机器校验(denylist 命中即 exit 1;`make check-repo` 本地、CI `repo-checks` 各跑一遍);②**内部叙事中性化只在 buildId 面之外**(`packages/{access,launcher}/src/` 的注释会进 bundle,改写它 = 公开仓构建出另一个 buildId;脚本对这两个前缀跳过并报告保留处数);③**快照可构建且产物逐字节相同**(实测 2026-12-19:快照目录 `make build-theia build-frontend pack-frontend` → `frontend.tgz` sha256 与内部仓一致 = `97408c25…`,证明排除面没切断构建、改写没碰产物面)。发布流水线形状(`release.yml` 图 / `contents: write` 唯一写者 / 资产面)由 `scripts/check-release-graph.mjs` 断言。

**as-run 拓扑与 gate 清单的唯一权威 = 各探针头注**(`AS-RUN` 段与 gate 枚举段)。AGENTS 与协议文档只记计数 + 一句话归属(拓扑合规 vs 产物级),**不复述 as-run 细节**——复述就是漂移源(历史上两处曾互相矛盾:一处写「外置裸 backend」、另一处写「边缘消费者」)。

产物重铸纪律(绿线前提;实测:一次 `git pull` 带进 P-017/P-018 源码后,三个产物仍停在旧铸,绿线变成 8/10 + G9/G10 超时——红的是产物,不是代码):

- **三类产物各自独立重铸**,`lib/`/`bin/` 是 esbuild 产物、不是源码:`packages/access/src/` → `make build-frontend` + `make build-backend`;`packages/launcher/src/` → `make build-launcher`。陈旧产物**不会自己响**(见下 buildId 条),只能靠签名自检:
  - **判据位空置没有构建级签名 —— 别再找字符串**(2026-12-18 订正:旧的 `grep -c StaticWsTokenValidator …= 0` 是**假绿**,该类在 1.76 上就已不存在,恒 0)。空置是**运行时**事实:1.78 的 stock 绑定仍是 **3 条**(`@theia/core` 的 `WsOriginValidator` + `BrowserConnectionTokenBackendContribution` + `@theia/plugin-ext` 的 `PluginApiContribution`),`unbind(整个 symbol)` 一次全摘。唯一证据 = backend 契约探针的 **V1/V2**(空闸放行 → 101);产物里查不到"闸是否空"。
  - `grep -c backendReady packages/launcher/bin/theia-remote-server.cjs` = 0 → `/brand.ready` 缺失(网关 G9 等 ready 90s 超时)
  - `grep -c 'theia-remote-credential' packages/theia/lib/frontend/bundle.js` = 0 → **前端凭证层回归**(P-019:产物前端恒持零凭证;配套正签名 `grep -c '__from__' ...` = 1 必须在场——凭证层退役不得连带打死 `__from__`)
- **打包顺序 = frontend → backend → manifest,唯一安全入口是 `make pack`**。`pack-dist --half backend` 在 staging 时把**当时的** buildId 烙进 install tar 的 `config/server.yaml`(edge `/brand` 的品牌面)。先 backend 再重铸前端 ⇒ install tar 盖旧 buildId、壳的 pair 是新 buildId ⇒ G9.1-G9.4 全红,而 G9.5(错配拒绝)因假错配"通过"。任何半装配之后都必须 `make pack` 收尾。
- **buildId 派生面 = 三件**(`lib/frontend` + `lib/backend` + `bin/` launcher bundle;裁定 2026-12-14):launcher 字节变 ⇒ buildId 必跳。入面前的实测就是那个洞——launcher sha 从 `2f6dd275…` 变 `a0a80482…` 而 buildId 纹丝不动,于是「清单/交付 tar/launcher 一致地陈旧」能静默通过全部装配校验(brand 对账只捕不一致,捕不到一致地陈旧)。入面后 launcher 陈旧 = buildId 不匹配 = 显式拒绝。
- `examples/{web,electron}/dist` 是 gitignored 的拷贝,重铸后须 `node examples/<x>/scripts/copy-dist.mjs` 刷新,否则探针吃旧 dist。
- **构建链没有 clean 步** → 上游删掉的入口会在 `lib/` 里留下上一铸的残骸,而 `lib/frontend` **在 buildId 面内** ⇒ 增量铸与干净铸对同一份源码给出不同 id(击穿协议 §1a)。实测 2026-12-18:1.78 删掉 `context/plugin-vscode-init-fe` 入口,`lib/frontend/context/plugin-vscode-init-fe.js` 留了下来。**版本线穿越的定版构建前必须** `rm -rf packages/theia/lib/{frontend,backend,webview,prebuilds}`。
- **构建机路径不得进三件**(buildId 幂等的前提):esbuild 的 `sources[]` 原本写的是绝对 `file://` URL(@theia/bundle-plugin 的 `sourceMapPathsPlugin` 为本地调试故意如此),于是检出路径进了每个 `.map`——而 `lib/frontend` 的聚合**不排除 map**,同一份源码换个检出路径重铸就是新 buildId,击穿协议 §1a 的「同内容 = 同 buildId」。归一化住 `packages/theia/esbuild.mjs`(`webpack://theia-remote/` 命名空间;`node-file:` 的原生插件条目一并处理),顺序硬约束 = 排在 `sourceMapPathsPlugin` 之后、`compressAssetsPlugin` **之前**(否则 `*.map.gz` 压的是未归一化字节,而 `.gz` 也在 `lib/frontend` 里 = 也在 id 里)。自检:`grep -rl "$(pwd)" packages/theia/lib/frontend packages/launcher/bin` 与 `grep -rl --include='*.js' --include='*.map' "$(pwd)" packages/theia/lib/backend` 都必须为空(`lib/backend/native/*` 除外——gyp 本地构建的二进制本身带路径,它已在 id 面外)。**map 不再从 buildId 排除**(裁定 2026-12-14):可移植之后它没有出局的理由(源码变 ⇒ bundle 与 map 同变,无额外噪声),前端半因此留在面内;后端半的 `excludeMaps` 是归一化之前的旧账,如今同样不必,保留只因拿掉也只换来一次无收益的 id 跳。裁定落点与前提 = `pack-dist.mjs` 的 `computeBuildId` 注释。

**探针证据分级(P-019 裁定,勿混)**:
- **拓扑合规证据** = 网关探针 + Electron 探针(驱动真壳 + 真边缘,§9 全形态约束在其 as-run 上成立)。Electron 探针的 as-run 已随 2026-12-14 重铸落地:探针扮演部署者(逐机解包本 dist 的安装 tar、写 token 与 `machine-c` 的故意错 buildId、起 launcher 边缘、发布 manifest、退避重启),宿主退化为纯边缘消费者 ⇒ E1-E5(裸 HTTP 401 / boot brand 拒绝 / 切换新会话 / 切换 brand 拒绝 / sidebar 属宿主 chrome)把「裸 backend as-run 下空转」的消费者义务变成可观测面;E6/E7(多窗 `open` 动词 / 列表第二入口)是 2026-12-17 多窗能力线追加的同族面。前置:根 `make install`(即 `npm ci`;宿主依赖全部提升到根 `node_modules`,`packages/electron` 自己**不再**有 `node_modules` —— 2026-12-18 起,本地那份会让锁文件分叉)。
- **产物级证据** = backend 契约探针(裸 backend 直拨)。它测的是产物自身属性(webview vhost / REST / 交付 tar 布局),在 §9 下无合法部署位——装置而非部署,标注必须诚实(头注 ⚠ 段 + 启动横幅)。

探针序列注意:杀参照壳后旧 backend 优雅退出需数秒——继续下一探针前等 `pgrep -f 'lib/backend/main[.]js'` 清零,否则旧 backend 污染后续探针的进程对账 gate。**P-018 后 backend 的路径有三种形态**(`packages/theia/lib/backend/main.js` / `.unpacked/<prefix>/install/lib/backend/main.js` / `/tmp/gw-edge-*/lib/backend/main.js`),`theia/lib/...` 这个旧字面**只匹配第一种**——边缘形态的 as-run 里它恒为空,进程对账会假绿。

探针环境纪律(production 化实施累积,实测踩坑):
- **探针与 demo 实例不可同时跑**:两者共用 3001-3005(`examples/backends.json` 五台机器,而探针自己扮演部署者、用的正是同一组端口)。同时跑 = 双方边缘 EADDRINUSE,或探针吃到别人的边缘/brand(实测 2026-12-15:与一次 demo 启动撞车,web 探针 G11.6 60s 超时,收尾时把 demo 的 5 个边缘当成自家残留 SIGKILL 掉——demo 的进程死了、数据目录(`examples/backend/.unpacked/`)完好,重启 `node examples/backend/src/host.mjs` 即恢复)。跑探针前 `lsof -nP -iTCP:3001-3005` 确认为空,或先停 demo;
- **web 探针每次运行留 3 个解包目录**(`/tmp/gw-edge-<pid>-*`,≈190MB/个;cleanup 只清进程、不清目录)——累计实测 100 个 / 19GB,占盘明显时 `rm -rf /tmp/gw-edge-*`;
- **边缘被 SIGKILL 会留下无主 socket**(`$TMPDIR/theia-remote-<pid>.sock`;SIGTERM 才 unlink)——按 pid 存活性批量清理,勿无条件删(可能删掉在跑实例的);
- **杀壳后必复核孤儿**(壳死了它 spawn 的子进程不死,占端口会让下一探针 EADDRINUSE 崩、waitHttp 误过 → 直测 gate 全反)。三查,模式必须**路径无关**——安装形态的副本在 `/tmp/gw-edge-*`、`examples/backend/.unpacked/` 下,**不在 `packages/theia/` 里**,带 `theia/` 前缀的 pgrep 会漏(实测:一次失败运行的 5 个残留全部漏检):①`pgrep -af 'bin/theia-remote-serve[r]'`(边缘,注意方括号——否则 pgrep/pkill 会匹配到自己的 argv);②`pgrep -af 'lib/backend/main[.]js'`(backend;含 `packages/theia/lib/` 与各安装副本);③边缘被 `SIGKILL` 时**不会**带走 backend 子进程(它只转发 SIGTERM),故①清空后仍须跑②;
- **pkill 不与起壳/含目标字面的命令放同一条 bash**(pkill -f 会匹配到自身 argv 里的字面而自杀,exit 137);**绝不用 `pgrep | xargs kill`**(同图);pkill 自身不自杀,但同命令行的其他字面会中招;
- **electron 探针跑之前必须就绪的三件**:①该边缘的 `config/` 由 **launcher 写**(`settings.json` 默认值 = trust 预决 + `preserveWindow` + 主题 + 标题模板,键数随实现走、别写死在文档里;探针不再自己 prewrite——它曾经写的那份 3 键孪生把 launcher 默认值不落地的缺陷挡在绿线之外;缺省空 config 会令树渲染被 trust 竞态拖出探针窗口,G2.2-G2.4 必挂 = 非产品回归);②selective-3 插件面(stamp 进该边缘 `config/server.yaml` 的 `THEIA_DEFAULT_PLUGINS`);③探针自建的 per-machine workspace fixture(`/tmp/separate-ws-<prefix>`,探针 `seedWorkspace()` 幂等写,切换目标按 `-machine-b` 派生)。**as-run 拓扑(谁 spawn 谁、错 buildId 靶子落哪台)以探针头注 `AS-RUN` 段为准**,本文件不复述。

探针 as-run 环境前提:`packages/theia/plugins/` 须全量(make install / make plugins 供给;缺失时 boot 时序变化,UI 相探针 FAIL 非 product 回归);探针的 workspace fixture **自带**(探针开头 `seedWorkspace()` 幂等写 `/tmp/separate-ws-<prefix>`,README.md + src/hello.ts 含 needle;demo 的播种源是仓内 `examples/backend/workspace-seed/`,两者刻意不共用——探针的 fixture 属装置,不是 demo 素材);web 探针浏览器 = 本地 Chrome(puppeteer-core 化,零下载;env THEIA_REMOTE_TEST_BROWSER / PUPPETEER_EXECUTABLE_PATH 可指定——本机 Chrome 在 puppeteer 缓存、**不在探针候选路径上**,须显式指定:`THEIA_REMOTE_TEST_BROWSER=$HOME/.cache/puppeteer/chrome/linux-160.0.8162.0/chrome-linux64/chrome`)。

网络与 GitHub 操作纪律(实测累积):
- **外网(github/open-vsx)一律走本地 7890 代理**:`HTTP(S)_PROXY=http://127.0.0.1:7890`;直连会卡死/超时(download:plugins 两连 900s 超时的真凶)。
- **gh 走代理**:`HTTPS_PROXY=http://127.0.0.1:7890 gh ...`(gh 不读 npm 代理配置);git push/pull 同理(网络慢/超时时加同一前缀)。
- 插件下载已自动化:`scripts/download-plugins.mjs`(install 层,make install / make plugins)。curl 借道代理(env HTTPS_PROXY 优先;未设且 127.0.0.1:7890 可达则自动借用,否则直连 = CI runner),幂等标记 `.plugin-dl/ok/`(外置 —— readdirSync(plugins) 入 THEIA_DEFAULT_PLUGINS;强制重下删 .plugin-dl),解包布局与 @theia/cli 下载器一致(vsix → plugins/<key>/;集合 tar.gz 按成员解开)。刻意不做 extension-pack/extensionDependencies 的 open-vsx 自动解析(隐藏网络面 + 向产物掺未声明内容;历史 97 = 89 集合 + 8 显式,自动解析零新增)——加插件往 theiaPlugins 加显式条目。@theia/cli 下载器弃用(不读代理 env + 集合包幂等失效);手动 `curl -x http://127.0.0.1:7890` + unzip 仅作后备。
