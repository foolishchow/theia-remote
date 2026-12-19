# theia-remote-theia

**Theia 前后端拆分的构建装置 + 构建输入**——把 Theia 打成可独立部署的
产物对(frontend bundle + backend main.js + pair.json 自描述)。

这个包是给「生产产物的人」的;写壳的人只需要
[protocol](../../docs/theia-remote-transport-protocol.md)(API)与其中的 Coordinator seam(§2a,实现)。

## 布局

```
packages/theia/
  esbuild.mjs              构建包装:@theia/core 别名钉双 bundle 到同一副本(下)+
                           websocket-only 改写(post-build);曾承载的 prelude 注入已退役
  gen-esbuild.{browser,node}.mjs   theia 生成的 esbuild 配置(装置,不改产物语义)
  scripts/pack-dist.mjs            半装配 + 安装 tar + pair.json 生成器(build 链尾;
                           原 gen-pair-manifest 已并入本文件,不再单独存在)
  src/                     Theia 源(无 theia-remote 自有前端/后端输入;见 packages/access)
  lib/                     产物对两半(gitignored)
  dist/                    交付集(gitignored;pair.json 锁 buildId + frontend.tgz +
                           backend tar + 安装 tar)
  plugins/                 theiaPlugins(下载物,UI 相探针前提)

packages/access/           theia-remote-access — 传输机制件,前端+后端两半(构建输入;
                           判据不属本包 = north star,§9 裁定 2 / P-019)
  src/node/                backend 让出判据位(unbind 三个 stock WS 验证器,不 bind;
                           Theia 官方 backend 扩展机制)。origin 闸已退役(P-015)→
                           判据位恒空置(P-019:空置即契约,不是等某条路线)
  src/browser/             frontend ConnectionSource(Theia 官方 frontendPreload 机制;
                           子类化 WebSocketConnectionSource,rebind 载入 __from__=<页面
                           URL>,P-014;取代已退役的 bundle 头 prelude 原型补丁)
```

## 重铸纪律(子目录级)

**`src/` 下的两个构建输入会被打包进产物对 → 改动 = 产物内容变 = 必须重铸
+ 全套探针绿线。** 包根的构建配置(esbuild/gen 脚本)改动不改产物语义时
无需重铸;判断不了就重铸(幂等机证:同一内容二次构建出同一 buildId)。

**构建机路径不进三件**(lib/frontend + lib/backend + `bin/` launcher):
`esbuild.mjs` 的 sourcemap 可移植化把 `sources[]` 的仓根前缀归一为
`webpack://theia-remote/`,buildId 才是跨机器可复现的——该归一化与
buildId 口径互为前提,勿单独退役其一。

## 前端配置(`theia.frontend.config`)

`package.json` 的 `theia.frontend.config` 由 `theia generate` **直接内联**进
`src-gen/frontend/index.js`(`FrontendApplicationConfigProvider.set({...})`,
src-gen 本身 gitignored)——所以**改它 = 改前端产物 = 必须重铸 + buildId 跳**,
不是运行时开关。当前只有一条:

- `warnOnPotentiallyInsecureHostPattern: false` —— 关掉 webview 的
  "host pattern 被改过" 前端弹窗。背景:demo deployer 用
  `THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}}`(同源 webview;gpui/wry 那层
  做不了子域 vhost,是它的设计),而 Theia 默认是
  `{{uuid}}.webview.{{hostname}}`(每 webview 一个子域 = 独立 origin)。又因为
  宿主剥了 UA 的 `Electron/` token(为拿回 workbench 自己的标题栏),Theia 的
  `environment.electron.is()` 判假 → 走浏览器分支去比较 env pattern → 弹窗。
  **只关弹窗,不关风险**:后端那条
  `plugin-ext:WebviewBackendSecurityWarnings WARN WEBVIEW SECURITY WARNING`
  照样打(它属产物后端代码,没有配置开关);同源 webview 的真实含义 = webview
  里的插件内容与 workbench 共享 origin 存储,按"插件可信"假设才成立。

## 构建

```sh
make install   # 环境层:npm ci + native ABI 断言 + builtin plugins 下载(网络)
make build     # 全链:脚手架 + 两半 bundle + launcher + pack(make 层入口;见 Makefile)
```

npm 层单发等价:`npm install && npm --prefix packages/theia run download:plugins &&
npm --prefix packages/theia run build`。

build = build:theia(theia generate + copy,脚手架)+ build:frontend / build:backend
(esbuild.mjs 按半构建,--half)+ launcher + pack-dist。pack-dist 拆半(make 层:
pack-frontend / pack-backend / pack,均纯装配、只消费 lib/):--half frontend →
frontend.tgz;--half backend → backend tar + 安装 tar(注意 lib/webview 由
browser 半产出却入 backend tar,pack-backend 隐含 build-frontend 跑过);--manifest
→ dist/pair.json(buildId = 产物内容 hash,路径无关;聚合三件 —— lib/ 两半 + bin/ launcher,故独立一步)。
**pack 顺序是硬约束:frontend → backend → manifest**(半装配会把陈旧 buildId 盖进
`config/server.yaml`);`make pack` 是唯一安全入口。
原链首的 rebuild:browser 移 install 侧(环境层,B+)。plugins 供给 =
scripts/download-plugins.mjs(install 层;curl 借道代理 + 幂等标记,布局与 theia
下载器一致、但无 extension-pack 自动解析 —— 显式清单即真相)。

## 版本线(Theia 1.78)

从 1.77 起上游把运行时包全部改成 ESM,并改由**上游自己的生成器**给出后端形态:
`gen-esbuild.node.mjs` 现在含 `format: 'esm'`、一段 banner(为被打进来的
CommonJS 提供 `require` / `__filename` / `__dirname`)和一个 `esmOutputPlugin`
—— 它在 `lib/backend/` 写 `package.json {"type":"module"}`。所以本仓**没有**
手写的 ESM 形状,`gen-esbuild.*.mjs` 是 `theia generate` 的产物,按 diff 跟随即可。
`lib/backend/package.json` 会自动进交付 tar 与 buildId(打包器按目录整棵收)。

**一条不能跟随的东西**:esbuild 的 `alias`。它按**路径前缀**替换、再把余下部分当
**文件路径**解析,于是绕过包的 `exports` map —— 而 1.77 之后 `@theia/core/shared/*`
是 exports 条目、不是磁盘文件(1.78 上实测 281 个 build error)。alias 原本想守的
不变量是「access 与主 bundle 共用**同一份** @theia/core」(两份物理副本 = 两个
symbol 实例,`unbind` 找不到绑定,backend 起不来),那件事现在由**构建期断言**守:
安装树里只允许存在一个 @theia/core,否则构建响亮失败并列出每一份。
`packages/access/package.json` 的钉版因此也是承重的 —— 它落后一版就会多出一份副本。

运行时门槛(Node 24)写在 `scripts/pack-dist.mjs` 的 `NODE_RUNTIME_FLOOR`:它是
**产品承诺**,不是构建机的副产品(1.78 的产物实测也能在 node 22 上起,但 100 个 gate
全在 node 24 上跑过,所以承诺不跟着"起得来"走)。launcher 在 spawn 前硬闸拒绝。

**两条补丁**(`patches/@theia/*`,postinstall 应用):

- `core+<v>`:backend `--socket-path` 内部监听(launcher 内部 spawn 消费)。
- `plugin-ext+<v>`:图标主题的**展开态 root 图标回退**。Theia 把 VS Code 的图标主题
  CSS 模型换成了「一状态一个类名」(`theia-plugin-folder-icon` / `-folder-expanded-` /
  `-root-folder-` / `-root-folder-expanded-`),于是非 root 目录在主题只声明 `folder` 时
  需要显式回退(`collectSelectors` 里有,引 VS Code #12727),**root 那格漏了** ——
  表现 = 只给 `folder` 一个图标的主题(如 `ardonplay.vscode-jetbrains-icon-theme`)
  根行展开后图标消失。补丁让展开态 root 回退到收起态所用的那个图标(显式
  `folderExpanded: null` 仍表示"展开态无图标")。上游若修好即可退役。
