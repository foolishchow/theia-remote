# 桌面宿主(`packages/electron`)— **local frontend + remote backend**,多会话切换

**这是交付物,不是 demo**(owner 裁定 2026-12-18):本目录向最终用户交付 Windows/macOS
安装包,所以它不在 `examples/` 里,也不在 buildId 面内(§1:产物对宿主无关)。窗口里跑
**本地前端**(本壳自己服务 frontend,§2 B-1),
数据面经壳逐字节中继到**远端边缘**(§9 裁定 1:backend 恒由边缘启动,不绑 TCP)。
壳只拥有桌面进程生命周期——**从不 spawn** 任何东西(connect-never-spawn)。

**上游是一张列表,不是一个地址**:本产品的形态就是「本地前端 +
远端后端」,单固定 localhost 上游等于 theia 默认 electron(前后端同机,只差一个进程
边界)。所以上游来自部署者的注册文件(prefix → host:port:token),用户从**独立服务器列表窗**
(或原生 Servers 菜单)选服务器。切换语义 = **串行独占**(与 `examples/gpui-webview` 的原生侧栏
同一语义,只是换 Electron 的实现):管道按连接建到当时目标,页面重载结束旧会话,
**旧远端不碰生死**——本壳不 spawn、不杀远端会话。

**多窗**:机器是被查看的**资源**,窗是**查看器**。两个动词语义不相交
——`Switch To ▸` 把**本窗**换成另一台机器(document 换掉,窗数不变),`Open in New Window ▸`
为另一台**再开一个窗**(窗数 +1,已有窗的 document 逐字不变)。**一台机器最多一个窗**:同 uid
的两个 document 共享 `localStorage`,工作台布局会 last-write-wins,所以已被别窗显示的机器,
两个入口都是**去那个窗**(聚焦),不是复制视图。两个子菜单共用一条灰项判据 ——
**焦点窗正在显示的那台永远是灰的**(“你在这”是状态不是动作;radio 圆点只标 `Switch To ▸`
的位置)。菜单栏是进程级单值,所以它跟**最后活动的 IDE 窗**(每窗缓存自己的页面菜单半);
第二窗按 +28px 级联,不落在第一窗正上方。

**关窗 = 关掉那个查看器**(机器不动、边缘不动、`current` 不动 —— close = DISCONNECT,列表行
点击即重开):入口是**标题栏的 X**。`Servers` 菜单**没有**每台机器的条目(此前:
菜单只留 `Open Server List` / 两个动词 / `New Server…`;每台机器的编辑在列表行自己的 ✎ 上)——
宿主侧另有一个 `session:close` 动词(列表窗/测试装置用),它不是菜单项。页面自调
`window.close()` 关不掉自己:Chromium 对"无 opener 且导航条目 > 1"的页面静默忽略。

**服务器列表窗 = 宿主 chrome,不是 HTTP 面**(`session.html` + `session-preload.js`,
此前;窗模型同日修订):列表是**自己的顶层窗**(380×520,普通标题栏;本地文件
`file://`,IPC 驱动),Theia 窗 = 产物独占,不再有宿主列。每服务器一行
(名称 + 地址、active 高亮、行内 ✎ 编辑、点击切换),底部 `+` 新增;**零服务器 =
列表窗的空态面**(onboarding:唯一会默认开它的形态,无 Theia 窗、无服务面)。窗语义
(此前 修订):**有会话的启动只开 Theia 窗**——列表窗按需(菜单 `Open
Server List`(⌘⇧L)/ dock 激活);**关 Theia 窗 = 断会话**(点行即重开);**全关不退出**
(darwin:菜单栏 + dock 继续活着,dock 激活按启动默认恢复——有会话开 Theia 窗、零服务器开
列表窗;linux 仍退出)。主进程模块按**为谁服务**分(2026-12-17;跨在哪不是归属,所以没有 `bridge/`):
`src/main/servers/` = **宿主 chrome**(消费者 = 面对机群的用户:清单 `targets.ts` /
持久化 `config.ts` / `machine.ts` / `form.ts` / 列表窗 `list-window.ts` / 表单窗
`modify-window.ts` / 菜单栏唯一写者 `menu.ts` / `session:*`+`form:*` 的 `ipc.ts`);
`src/main/theia/` = **产物会话面**(消费者 = 页面:装配 `assembly.ts` / `static.ts` /
vhost 服务面 `vhost.ts` / 品牌 `brand.ts` / 页面菜单方言 `menu.ts` / 产物页通道
`theia-host-ipc` + 原生右键菜单 `ipc.ts` / 字节中继 `ipc-transport.ts` / 面板与
Theia 窗 `window.ts`——**窗口注册表**(`Map<合成 id, TheiaWindow>`;身份**不用** webContentsId,
因为 switch 会换 document),每窗一份 `TheiaPane{url,session}`,`theiaWindowOf(wcId)` 是唯一归属
判据);`src/main/shared/` =
**两者都消费的名词与机制**(`target.ts` 一份机器模型 / `view-window.ts` 三窗 scaffold /
`log.ts`)。`main.ts` 是唯一同时 import 两平面的文件 = 组装根:跨平面的调用(页面推菜单
→ 宿主菜单栏接管、页面导航走 → 通知菜单栏清空)都在这里用回调接线。分层可查:
`make check-electron-layers`(两句 grep,任一平面 import 另一平面即红)。
文档**永不导航**:点击走 IPC,高亮由主进程
回推的状态重绘,所以不存在「导航中白帧 / 异常留下空白页」那一类问题;它也天然与
产物不同源(不共享 localStorage / Cache API)。会话 origin = 每机 vhost `http://<uid>.localhost/`
(session 级 http 拦截应答:静态直答 + 资产面反代,Bearer 主进程注入;RPC 腿走 IPC 字节双工)——
`localhost:7777` TCP 监听已退役(P-020),壳不起任何 TCP origin;每机 `uid` = origin 句柄
(add 盖章冻结,旧清单读侧 `idOf(address)` 兜底),按机隔离 localStorage/IndexedDB。
**切换 = 新文档**:旧 Theia 视口整个销毁重建(旧会话的管道随渲染进程一起死),
不是 reload——因为 Theia 会把 workspace 写进 URL hash,reload 会把**旧机器的工作区路径**
带给新机器。

**RPC 平面走 IPC 字节双工**(2026-12-17,owner 裁定「theia 的 websocket 改成 electron 的
ipc」):产物的 socket.io 拨号不再从页面网络栈出。`theia-preload.js` 以 contextBridge 暴露
`window.__theiaHostTransport`(v1:`open/send/close` + `data/closed` 事件——必须在页面脚本
之前存在,故走 preload 而非 `__theiaHostCapabilities` 的 document-start 注入);产物侧
`packages/access` 的 `ipc-connection-source.ts` **声明在即消费**(engine.io transport 替换:
只换最底层 socket,EIO / INITIAL_CONNECT / frontendId 全是 stock 代码,协议栈零行改动;
未声明 = stock TCP WS——web / gpui 形态与任何未带 preload 的页面照旧)。主进程
`theia/ipc-transport.ts` 是哑字节中继:open 时定格会话身份,握手头改写注入
`Authorization: Bearer`(**凭证恒归宿主,渲染侧零凭证**),之后双向逐字节;边缘看到的仍是
标准 socket.io over WS,**wire 零变**。TCP 升级路径仍接线 = 回落面。切换 = 旧通道
`renderer gone` 关闭(带字节对账)、新页开新通道。证据:探针 G2.24 + G2.10;协议面 =
`docs/theia-remote-transport-protocol.md` §10「IPC 传输声明」。

**窗口无原生标题栏**(`titleBarStyle: 'hiddenInset'`,此前)→ 拖动面 =
**Theia 自己的 titlebar,经能力面**:宿主在 `__theiaHostCapabilities` 里声明
`windowDrag: 'v1'`(main.ts,与 ctxmenu / menubar 同一通道同一机制),产物侧
`packages/access/src/browser/host/host-window-drag.ts` 把 shell 的 top panel(经类型化
API `app.shell.topPanel` 取)标记为 `-webkit-app-region: drag`——菜单栏已推原生,
top panel 就是那根空的主题化标题条。**宿主只声明,不注入 CSS**(过渡形态已于
2026-12-16 收编退役)。Theia stock 自己也预期这个分工:`bundle.css` 给
`.quick-input-widget` 备了 `no-drag` 退场,只是从不自己加 drag。列表窗升为独立窗后
自带普通标题栏——列时代的 drag CSS(session.html 那套)整体退役,drag 面只剩 Theia 窗
的 top panel。macOS 隐藏标题栏下 `-webkit-app-region` 是唯一拖动机制(`titleBarOverlay` 只给 CSS env
变量)。证据:探针 G2.23;web 形态不声明 = stock(G11.7)。

那根条子里**有什么**:产物侧的两件布局面(无条件、与宿主无关,不归本仓宿主代码、
不走能力面):①**居中标题**——文本 = `WindowTitleService.title`(`window.title` 模板)+ 宿主按窗口声明的机器名(`title: {version:1,label}`,纯标签;并进标题的模板偏好 = `window.titleMachineName`,默认机器名在最后,`""` = 关掉),
中间被占用时改行内,实现 `packages/access/src/browser/host/title-bar.ts`;②**Explorer 的
Outline 分区**——outline 从右栏挂进 Explorer 容器(stock OPEN EDITORS 同一组合方式),
实现 `packages/access/src/browser/host/explorer-outline.ts`。旧 profile 的已存布局会把
outline 还原到右栏一次(关掉那个 tab 即回到新布局),见该文件头注。窗口按钮不归这两面:
macOS 红绿灯照旧。

## 跑(headless 服务器需 xvfb;有 GUI 的桌面直接跑)

```sh
npx tsc -p packages/electron/tsconfig.json
node packages/electron/scripts/copy-dist.mjs   # 壳的瘦身面拷入本目录 dist/(pair.json + frontend.tgz;backend/install tar 留在产物源,无随包清单——部署单元,旧编号 `§2.6`;重铸后必重拷)
node examples/backend/src/host.mjs &           # 部署者:起边缘并写注册文件(唯一启动者)
node packages/electron/scripts/seed-fleet.mjs examples/backends.json --user-data-dir="$PWD/.electron-demo"
                                               # 部署者:把机群**播种**进这个 profile 一次
xvfb-run -a npx electron packages/electron --no-sandbox --user-data-dir="$PWD/.electron-demo"
# 前提:产物对 + plugins 全量(同 web README 的 build 命令)
# 不带 --user-data-dir = 用真实 userData(~/.config/<productName> 等),
# 播种同理去掉该参数:`npm --prefix packages/electron run seed -- ../../examples/backends.json`
```

## 打包(交付 Windows + macOS)

```sh
npm --prefix packages/electron run package:mac   # mac arm64 + x64,各一个 dmg
npm --prefix packages/electron run package:win   # win x64,一个 NSIS 安装包
```

- **矩阵**(owner 裁定 2026-12-18):mac = **arm64 与 x64 分开出两份**(不做 universal
  二进制:体积翻倍换不到东西),win = **只出 x64**。Windows 包在 Windows runner 或装了
  Wine 的机器上出;mac 包在 mac 上出。
- **不签名**(签名推迟到后面):macOS 首次启动是「未识别开发者」——右键 → 打开;Windows
  是 SmartScreen——更多信息 → 仍要运行。**自动更新随签名一起推迟**(未签名的自更新没有
  可签的东西)。这两条属交付说明,不属代码。
- **产物名带 buildId**:`theia-remote-electron-0.0.1+b-61fd1ff19e97-mac-arm64.dmg`(版本取
  `packages/electron/package.json`,buildId 取 pair)。app 与
  **一份** pairing 硬绑(随包 `pair.json` + `frontend.tgz`),所以重铸 = 新 app = **必须重发**。
- **打包布局**:pairing 进 `Contents/Resources/dist`(**只读**);装配把它解包到
  `<userData>/cache/frontend-<buildId>/`,旧的 `frontend-*` 在成功装配后清掉(≈36 MB/份)。
  「包内不可写」这条约束就是「来源 vs 目标分离」的由来,也是以后 pairing 演进到「来源
  优先级链」的现成缝(校验点不变:sha256 + schemaVersion)。
- **前置校验**(`scripts/package.mjs` 自己查,不靠人记):`dist/pair.json` 在、schemaVersion
  = 3、`frontend.tgz` 的 sha256 与清单一致;不对就拒绝打包(先 `make pack` + `copy-dist`)。
- **实测**(2026-12-18,`b-3082dcc764f3` 的 arm64 dmg):包内 app 起得来、装配读
  `Resources/dist`、解包进 cache、brand 对上真边缘、97 个插件加载、页面 `machine-a` 渲染;
  REST 面(下载/上传)同时验证(见下一条)。**2026-12-19 订正**:产品版本定为 **0.0.1**
  ,产物版本号进 bundle ⇒ buildId 随之 `b-3082dcc764f3` → `b-61fd1ff19e97`
  ——同一条实测在新 id 上复跑(三探针 7/33/60 全绿,两份 dmg 重打)。

## 发布(Release 资产)

`release.yml` 的 `host` job 出这三份(mac runner 出两份 dmg,Windows runner 出一份 nsis),
`publish` job 是**唯一**挂资产的 job:

| 资产 | 说明 |
| --- | --- |
| `theia-remote-electron-<ver>+<buildId>-mac-arm64.dmg` | Apple Silicon |
| `theia-remote-electron-<ver>+<buildId>-mac-x64.dmg` | Intel |
| `theia-remote-electron-<ver>+<buildId>-win-x64.exe` | Windows NSIS 安装包 |
| `pair.json` / `frontend.tgz` | **产物对**(merged:五平台 backends) |
| `backend-<platform>-<arch>.tar.gz` ×5 | 每平台 backend 半边 |
| `theia-remote-server-<ver>-<platform>-<arch>.tar.gz` ×5 | 安装 tar(边缘:launcher + backend + plugins) |
| `SHA256SUMS.txt` | 全部资产的 sha256 收据(下载后自己核) |

- **包内 pairing = Release 的 merged pair**:前端包与平台无关,而宿主是"某一份 pairing 的
  消费者"——烧单平台 pair 会让 mac 包只认 mac backend。绑定校验归 `scripts/package.mjs`
  (sha256 + schemaVersion + buildId,先于打包),CI 里只打印对账。
- **首次启动**(未签名):macOS 右键 → 打开(之后系统记住);Windows SmartScreen → 更多
  信息 → 仍要运行。
- **安装前提**:先有部署者起好的边缘(`theia-remote-server`),再在宿主里填 `host:port` +
  token(或由部署者播种 `userData/backends.json`)。宿主**不 spawn、不带 node、不认**
  `examples/backends.json`。
- **回滚**(发布期出问题的两条路):
  1. **workflow 红**:修好 workflow → 删掉 tag(`git push --delete origin vX.Y.Z` + 删远端
     tag)→ 同一 commit 重打 tag。版本号未变 ⇒ 产物名/buildId 不变,资产可覆盖。
  2. **Release 资产不对**:把 Release 改成 **pre-release**(或删除)→ 修 → 重新 `workflow_dispatch`
     到该 tag(`draft: true` 先验,对账通过再转正式)。已下载的用户侧影响 = 安装包与 pairing
     硬绑,所以**任何重铸都必须重发**(产物名里的 buildId 就是判据)。

## 装配输入(两个 env + 两个测试装置)

| env | 作用 |
| --- | --- |
| `THEIA_REMOTE_EDGE=<prefix>` | 初始目标(缺省 = 注册文件第一条;未知前缀 = 显式拒绝启动,不静默落到别的机器) |
| `THEIA_REMOTE_AUTO_SWITCH=<prefix>` | **测试装置**:首个页面加载后切一次(菜单项点不到;侧栏其实可被 CDP 点击,留作两条路)。量产宿主不读——与 gpui 的 `THEIA_GPUI_AUTO_SWITCH` 同一惯例 |

清单形如 `{ "version": 1, "machines": [ { name, host, port, pathname?, token, workspace? } ] }`
(`name` 为正名,`prefix` 是兼容别名,两者同给且不等 = 响亮拒绝该条)。**`host` 是承重
字段**——一个目标就是一个远端地址(这条字段 web 的 mapping 用了,electron 与 gpui 曾
把它硬编码成 `127.0.0.1`,等于「remote」从未被验过)。

### 机器清单的归属(一个来源,一份文件)

**本 app 只有一个配置面:`userData/backends.json`**(owner 裁定 2026-12-18)。
`THEIA_REMOTE_BACKENDS_FILE` 覆盖**已退役**——交付的宿主不读它不拥有的文件
(AGENTS 裁定 3:`examples/backends.json` 是 demo 的拓扑声明)。取代它的不是一个新
来源,而是**部署者的一次播种**:把要连的机群写进那个文件一次(脚本
`scripts/seed-fleet.mjs`,或自己的安装步骤),**之后这个文件归 app**。

| 文件 | 角色 | 谁写 |
| --- | --- | --- |
| `examples/backends.json`(仓里) | demo 拓扑声明(参照壳 web/gpui 经 env 读;**本 app 只把它当播种源**,运行时不读) | 部署者(git;`make pack` 前置零 diff) |
| `userData/backends.json` | **唯一配置面 = 运行时权威**:表单窗的 add/edit/remove 与手改热加载都在这里;**缺文件 = 首运行空态,boot 不代写** | 部署者播种一次(`--force` 才覆盖)+ 本 app(仅用户动作,原子写:`.bak` + `tmp+rename` + 顶层 `version`) |

读取语义:**缺文件 = 首运行空态** → onboarding(boot 永不代写——文件只在第一次用户
写动作时出现);**文件在但解析不了 = 拒绝启动**(路径 + 原因;半保存的编辑器缓冲不
会被当成"没有机器")。**机器清单 100% 用户所有**:首运行播种与「Reset to defaults」
都已移除(2026-12-16)——开箱即空、无随包默认清单;机器来自用户的表单窗,或部署者的
播种(一次,之后归 app)。**app 配置里的 `token` 是客户端视图**:每台边缘的凭证仍是其 `server.yaml` 的
`auth.token`(§9 一机一凭证),app 这份只是它在本机的抄送;抄错了边缘照样 401(WS
握手被拒),不构成新的凭证面。删除用户配置 → 下次启动回到空态 onboarding(不代写);
`machines: []` → 列表窗空态(同一界面)。**表单是列表窗的
子窗**(460×400,可缩放,浮于列表窗上、随列表窗关;flex 纵向布局:字段区弹性中段**可滚**、
按钮恒锚底部;行内 ✎、列表底部的 +、空态面的 Add Server、Servers 菜单的
New Server…/Edit… 都开它):name(任意字符,唯一即可——label 不是 handle)/
`host:port`(合一字段,页面内拆分)/ pathname / token 四字段 + `Test` 按钮(劝告式
对账 brand,不证明 token)+ `Add`/`Save`,编辑态另有 `Remove this server`;写拒绝
(空名/名字/地址撞车)内联显示、文件不动;成功后表单窗自关,空态添加后 **Theia 窗
(1440×900)打开**。**复制/粘贴**:macOS 的剪贴板加速键 = 应用菜单里的 Edit roles
条目——页面菜单在场时由 Theia 的 Edit 承载(角色映射),空态/切换间隙由宿主的 Edit
兜底项承载(页面半到场即让位,永不双 Edit)。移除当前会话的机器 = 只删「书签」
(边缘是外部的,连接保持,下一次切换生效——与手改文件删除当前条目同语义);**移除
最后一台(表单 Remove 或手改清空)= Theia 窗关闭、列表窗回空态**(与首运行同一
界面;列表窗若是关着的就强制开——空态界面必须可达,darwin 全关不退出也不许隐身)。手改文件 → 200ms 防抖热加载,中途写坏 JSON = 保留上次有效列表 + 点名。
**gpui 变体未跟**这层归属(仍只读清单)——两种桌面壳的对照因此更显性。

## 边缘消费者义务(§9 / §1a)

- **token 注入**:壳持**每个目标各自**的凭证(注册文件里那条),注入
  `Authorization: Bearer …` 到两个平面(HTTP 反代 + WS 头重放)——边缘
  consume-and-strip 的镜像。`token: ""` = 该边缘 auth off。
- **brand 对账**:`GET /brand` 比对本壳 pair.json 的 `backends[].buildId`。
  **boot 不匹配 = 拒绝启动**(零窗口零 socket);**切换不匹配 = 拒绝切换并留在
  当前会话**(不半切换)。不可达/未盖章 = 检查不可能 → 警告放行(边缘死活是部署侧的事)。

## 看什么

| 现象 | 说明 |
| --- | --- |
| **侧栏/菜单切换 → 换机器** | 列表高亮立刻跟着变(无白帧、无导航);Theia 视口重建并连到新机器的工作区;日志 `switch machine-a → machine-b …`;旧边缘仍在跑(壳不杀远端) |
| **外观由宿主声明** | 宿主(theia/window.ts)在每个 `dom-ready` 注入 `__theiaHostCapabilities.appearance`(`CAPABILITIES_JS`,本 demo 声明 `editor.fontSize=15`;产物另注册两个 theia 没有的 UI 键 `workbench.fontAliasing` / `workbench.fontFamily`(VS Code 同名,用户可在自己的 settings.json 里设——本宿主**不**声明它们 = 平台默认观感)):作为 **Session scope 偏好**(内存、不写盘)应用,已开的编辑器随 monaco 的偏好代理刷新;换机器 = 新 document = 重新声明,无需额外管线。运行期改外观 = `webContents.executeJavaScript` 重跑同一片段(`updateAppearance`)。校验与拒绝语义见协议 §10 |
| **右键 = 原生菜单** | 右击资源树/编辑器/标签栏 → 宿主用 Electron 的 `Menu.popup` 弹 **OS 原生菜单**(产物侧 `host-context-menu-renderer` 看到 `ctxmenu:'v1'` 后接管整条渲染路径,页内 HTML 菜单不再出现)。选中回执按**索引路径**回页内执行——命令仍在页面里跑,宿主只负责画和报。日志 `[ctxmenu] m1 — N item(s) at x,y`;另有一行 `[ctxmenu] #<windowId> origin=<x>,<y>` —— 菜单原点解析到了哪个窗(多窗下这是"原点归发送者"的可观测证据) |
| **菜单栏 = 宿主的** | 产物看到 `menubar:'v1'` 后**不再渲染页内菜单栏**(`.lm-MenuBar` 恒 0),改把菜单模型按**命令 id** 推给宿主(`menubar {v,rev,items}`,与 ctxmenu 同一条 IPC);宿主合成 `[appMenu, Session, …页面菜单]` 装进系统菜单栏,选中回执 `window.__theiaMenuBarSelect(id)` 在页内执行。快捷键只做**显示**(`registerAccelerator:false`)——键位归产物的 keybinding 服务,双注册会双触发。切换机器时旧 document 已死、说不了再见,故由宿主**在 switch 前主动清空**(`[menubar] cleared (switch)`),新页面重建后重推;导航/renderer 崩溃同样清空 |
| **DevTools = 每个窗都有** | ⌥⌘I(macOS)/ Ctrl+Shift+I / F12,或页面自己的 `View` 菜单里的 `Toggle Developer Tools`(宿主把这一项注入页面菜单,加速器走平台菜单层);恒以 **detached** 窗口打开——本壳的窗用固定 `setBounds` 布局,停靠式面板会跟它打架。日志 `[devtools] opened (detached)`。产物侧**不**提供这条:页面拿不到 `electronTheiaCore` 桥,devtools 属窗口能力、不属文档能力 |
| **页面想开窗 → 宿主裁决** | 产物侧的 `window.open` 只有四个调用点,宿主在钩子上只看得到 URL(`{external:true}` 不过 wire,协议 §6a)。本壳的裁决:外链(http/https/mailto,跨源)→ **交给 OS 浏览器**(日志 `[external] open in system browser — …`),不在此开窗;同源新窗 → **拒绝**(`[external] denied a same-origin new window — …`,一机一窗);`/secondary-window.html` → **放行**(§6 的副窗);空白窗起手的 open(xterm 终端链接:`window.open()` 后再导航子窗)→ **接管**:子窗先隐藏,首次导航据此裁决,随即销毁(3s 看门狗兜底,日志 `[external] blank window — adopted…` / `closing the adopted blank window`)。页内 `will-navigate` 逃逸到外域同样按外链处理。CI 用 `THEIA_REMOTE_NO_OPEN_EXTERNAL=1` 关掉真开浏览器 |
| **下载 / 上传 = 真走 REST** | 下载(`GET /files/`)与上传(`POST /file-upload`)在本壳里是同一个坑的两面:产物后端的 `HttpConnectionValidator` 要一个 `theia-connection-token` cookie,而本壳的 http 应答在**网络栈之前**(`protocol.handle`),`Set-Cookie` 进不了 session 的 cookie 存储(实测 `Network.getAllCookies` → `[]`),渲染器也从不发它 ⇒ 每条 REST 路由恒 403。修法 = 壳自己当浏览器的那个角色:`vhost.ts` 里一个**按机器分的 cookie jar**(吸收上游 `set-cookie`,下次请求带上;403 若教会了新 cookie 就**重放一次**)。G2.25/G2.26 把这条钉死 |
| **窗口 reload → 同一边缘/backend** | 不切换的 reload 不动目标(桌面语义);重连后继续编辑同一 workspace |
| **换到异 pair 机器 → 拒绝** | 日志 `REFUSED switch … staying on machine-a`;菜单回弹;不半切换 |
| **关 app → 零孤儿** | SIGTERM/组信号 → main 的 dispose;边缘由部署者管,不受影响 |
| **装配篡改 → 启动即拒** | 改 pair.json/篡改 frontend.tgz → main 入口同步拒绝,零窗口零监听(pre-listen;瘦身后唯一 integrity 面 = frontend 半,backend 半不属壳消费面) |

## 已知简化(照实写,别当实现缺陷发现)

- **TLS**:本壳对 `host:port` 说**明文** HTTP/WS 并注入 Bearer。loopback 上没问题;
  **远端目标须走你自己的 TLS 终结器或 VPN**。注册文件里声明非 http scheme 的条目会被
  **响亮跳过**(`skipped target(s): … scheme "https" …`),不静默降级——`tls.connect`
  好写,但证书策略(自签/固定指纹)是半成品陷阱,留作后续。
- **终端链接(两跳)会短暂存在一个隐藏子窗**:xterm 的 OSC 链接先 `window.open()` 空参、
  再导航子窗,宿主只能放行后接管(`did-create-window` → `hide()` → 首次导航裁决 → `destroy()`),
  页面上看不到,但进程里确实有 3 秒上限的临时窗口;子窗从不导航则看门狗销毁。
- **同源新窗一律拒绝**:产物 `windows:'single'` 已把非外链请求降级成原地 reload/换 workspace,
  剩下真发 `window.open` 的同源请求都是「同一台机器再开一个工作台窗」——两窗共享同源
  `localStorage`,布局会互相踩。要「同源新窗」得走宿主 IPC,不是 `window.open`。
- **切换不接管远端生命周期**:旧边缘/旧会话继续存在(connect-never-spawn 的直接后果);
  清理是部署侧的事。
- **侧栏是「另一个 webContents」而不是原生控件**:Electron 没有 GPUI 那种自绘 chrome 的
  API,所以 gpui 的原生侧栏在这里是「本地 HTML + IPC + WebContentsView」的等价物
  (不用 `<webview>` 标签:官方已劝退)。行为对齐,像素不是同一套工具画的。
- **原生菜单不可 CDP 驱动**:原生会话菜单(应用菜单栏)和**原生右键菜单**都是 OS
  级绘制,CDP 截不到、也点不到。所以:切换走**侧栏行**(DOM,CDP 可直接点,与真实
  用户同一条路:点行 → IPC → 切换),`THEIA_REMOTE_AUTO_SWITCH` 留作手动/脚本演示的
  第二条路(量产宿主不读);右键菜单则由探针**断言线上的那一半**(右击树行 → main
  日志收到 `ctxmenu <id> … item(s)` → 页内 `.lm-Menu` 从未出现),菜单长得对不对只能
  人眼看。

## 包给了什么 / 壳写了什么

| 来自 `packages/access`(产物内) | 本 demo 壳自有 |
| --- | --- |
| `__from__` 携带(frontendPreload 的 ConnectionSource rebind) | electron main 进程/窗口生命周期 + 服务器列表窗(`session.html` + preload IPC)+ 原生 Servers 菜单(Open Server List + `Switch To ▸` + New Server + Edit;`Switch To ▸` 里**当前那台是灰的**——radio 圆点标位置,`enabled:false` 表示“你不是在选它” |
| 判据位空置(后端 unbind stock 验证器,§9/P-019) | 目标列表解析(`targets.ts`)+ 按目标注入 + 每次切换 brand 对账 |
| 原生右键菜单的**页侧**(`host-context-menu-renderer`:能力检测 + 菜单树序列化 + 索引路径回执) | 原生右键菜单的**宿主侧**(`theia-preload.js` 的 `window.ipc` + main 的 `popContextMenu`:Electron `Menu.popup` 渲染/选中回执/关闭)+ 会话 origin 的 http 拦截应答(静态直答 + 资产面反代)+ per-instance config dir |

形态定位(协议 P-012/P-012a/B-5,现行为 P-020):结构 = **网关形态的 Electron 变体**
——会话 origin = 每机 `<uid>.localhost`,由 session 级 `protocol.handle('http')` 拦截
应答(静态直答 + 资产面反代 + webview vhost 保 Host),亲和策略 = 串行单会话。**壳不
起任何 TCP 监听**(`localhost:7777` 中继时代的固定端口已退役):origin 靠 hostname
区分,靠拦截而非端口。刻意不用 `app://`/`file://`(自定义 protocol 无端口:推导锁 /
REST 三重摩擦,宿主 origin 选型边界见协议 B-5;Tauri/Wails/GPUI+wry 系同理——名字
带 `localhost` 才是 secure context)。

形态验证:`tests/probe-electron-demo.mjs`(**60 gate**)——as-run 即 §9 合规拓扑:探针扮演
部署者(逐机解包产物源的安装 tar、写 token 与一台故意错 buildId 的边缘、起 launcher
边缘、发布 manifest、退避重启),本宿主是**纯边缘消费者**——G2 功能面(26,含布局断言 G2.1a 与 REST 两面 G2.25/G2.26)+ G3 生命
周期(连不 spawn:app 死后边缘仍在)+ G4 瘦身面(dist = pair.json + frontend.tgz;backend/install tar 归部署者的产物源面,无随包清单)+ G5 字段层(pathname 端到端过剥
前缀代理 / 校验面 / 三键唯一)+ G6 onboarding + 服务器表单窗(列表窗空态 / 独立表单窗的
Add 转换 / 内联拒绝 / 空态关窗 / Test 三态 / 行内 ✎ 编辑 + Remove)+ G7 配置归属(播种面 /
拒绝面 / 首运行空态不代写 / 手改热加载 / 用户文件校验 / 打包面)
+ E1-E7 边缘消费面(Bearer 承重 / boot brand 拒绝 / 切换新会话 / 切换 brand 拒绝 /
服务器列表属宿主 chrome;E6/E7 = 多窗 `open` 动词与列表第二入口)。
