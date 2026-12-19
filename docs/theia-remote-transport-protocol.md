# theia-remote transport protocol —— 前后端分离的通信契约

**版本**:v0.1 · **日期**:2026-12-08。**修订史(技术口径)**:P-009——§0 措辞 / §2 壳形态二分 + §2a seam / §4 中继套件 / §7 稳定性补行;P-010(+a/b/c 补丁)——§2-B3 传递形式收窄 + §8 鉴权设计定稿(B 路 token);P-011——产物对自描述(§1a:pair.json schema + 装配校验强制点 + 锁 buildId)+ backend argv 契约全形 + §7 接口更名(零消费者窗口);P-012(+a/b/c/d 补丁)——同源网关形态入协议为第三合法壳形态(B-5;宿主 origin 选型边界、webview 地址构造为 vhost 子域机制、产物对宿主无关注记);P-013——网关 web 变体数据面实证(前缀亲和/尾斜杠 301 保留 query/双前缀双 backend 双 workspace/reload 同 backend/webview 通道(vhost + 资产面反代));P-014——prelude 机制重定:WS 路由信号 `__from__` 入契约为产物机制义务(B-2 重写,信号≠凭证、无信号=违约、处置归壳),host 改写机制与注入形态(`?backend=`/sessionStorage/探测 marker)整体退役(形态集收缩:注入/中继/网关 → 中继/网关),webview 第七功能面候选晋升(三形态实证收口);P-015——A 路 origin 闸族整体退役(§3-C2 重写为空置过渡:WS 升级闸零校验贡献 = 全放行;allowlist env + 同源缺省 + 无 Origin 放行一并移除;接口 `THEIA_REMOTE_IDE_HOSTS` 与启动器 `--origin` 选项随退;B 路(§8)在空位补 token 校验);P-016——backend CLI 全形补 `--socket-path` 内部监听 flag(UDS/命名管道,置位时优先于 port/hostname;载体 = `patches/@theia/core+1.76.0.patch`(2026-12-18 订正:文件名随 Theia 钉版走,现为 `patches/@theia/core+1.78.0.patch` —— 1.77 与 1.78 上两处 hunk 的目标区都未变,逻辑原样移植、只有文件名与 context 行重生成),Theia 版本线无 socketPath,patch-package postinstall 应用、产物构建内联;消费方唯一 = installable 启动器内部 spawn,壳装配面与 pair.json launch 模板不变;随铸复验 backend 契约 7 gate + 网关形态 20 gate);P-017——B 路三段收官:判据层验证器槽位 + static 首族(backend env `THEIA_REMOTE_AUTH` 武装,缺省空闸不变(向后兼容);双侧 sha-256 定长 + timingSafeEqual,拒绝 = 固定 400 无 oracle)+ 递送层(hash `#credential=` 首读入 sessionStorage 后 replaceState 清洗——清洗先于 Theia 的 workspace hash 消费;query `?credential=` 回落位,不重写)+ 携带层(WS upgrade query `authToken`,产物 ConnectionSource 在 `__from__` 旁追加,不透明字节);B-3 升格 normative、§3-C2 重写为槽位语义;闸面实证 = backend 契约 10 gate(+cell D:裸 400 / 正 101 / 错 400)+ 网关形态 27 gate(+G10:无凭证页永不 attach / `#credential=` 链接完整会话);**P-021——新窗与外链的归属入协议(2026-12-17,owner 裁定三件)**:§6a 新增(normative)——页面发起的 `{external:true}` 与**任何** `window.open` 归宿主裁决,不得落渲染器默认行为;三条最低要求 = 同源禁新窗(一机一窗,`windows:'single'` 只覆盖非外链降级)/ §6 副窗必须放行(同源 pathname 白名单)/ 空白窗两跳形态两种合规形状(放行后接管首次导航,或拒绝并在 known simplification 写明);`features` 字符串标为未来通道(需产物改动 + 重铸)。落地面 = `packages/electron` 的 `setWindowOpenHandler` + `did-create-window` 接管 + `will-navigate` 兜底 + `windows:'single'` 声明(零产物改动,buildId 不变)+ 探针 E8-E10(52→55)。P-020——桌面宿主会话 origin 改判(2026-12-17,Mile A+B 收口)**:Electron 桌面壳的会话 origin = 每机 vhost `http://<uid>.localhost/`,由 **session 级 http 拦截**(`protocol.handle`)应答(静态面直答 + 资产面反代,凭证照旧主进程注入),`localhost:7777` 固定端口 TCP 监听**退役**(壳不再起任何 TCP origin);RPC 腿走 §10 IPC 管道(Mile A)。P-012a 的「虚拟 origin 摩擦」清单据此**改判**:其第一条(WS upgrade 不经 scheme handler)被 §10 管道结构性解除——RPC 腿不再要求 origin 有网络可达性;其第三条(REST/webview 落静态映射 404)不适用——session 级拦截承接全部 http 出站(与 Tauri/Wails 静态-only 主机映射不同);`localhost` 名字仍然 load-bearing(P-012c:webview vhost `*.webview.<uid>.localhost` 解析 + secure context)。清单改动:每机 `uid` = origin 句柄(add 时盖章冻结、edit 不碰,读侧缺省 `idOf(address)` 确定性兜底、写侧用户动作归一化补存;WS 拨号 URL 的 hostname 即 `<uid>.localhost` = 通道自描述,`current` 单例指针自传输面退役);webview 三段 hostname 不变(stock 前端拼装)。P-018——边缘会话契约入协议(§9 新增,**全形态硬约束**):①backend 必须由边缘(installable 启动器)启动——只监听内部监听位、不绑 TCP,不存在裸 TCP backend 的合法形态;②一个边缘 = 一个用户会话(单凭证单主体)/凭证只在壳侧平面(武装状态下浏览器永不直连边缘,产物前端恒持零凭证)/多用户 = 多边缘(壳即登录边界)/判据归属壳侧平面(§8 判据族落点随之收窄)/壳装配 upstream 恒为边缘;§1a 升 schemaVersion 3——新增顶层 `launcher` 块(entry/sha256/runtime/launch/envRequired)为壳的唯一装配输入、`backends[].launch` 退役(backend argv 面降为 launcher 内部面)、「清单跟着交付物走」(`dist/pair.json` 描述配对本体;install tar 副本 = `pair` + `launcher`,随包自描述)、语义参数表增 `dataDir`;四项迁移余量(装配契约——含 buildId 派生面裁为三件 = `lib/` 两半 + launcher `bin/`、三形态宿主、`machine-c` + artifact 内判据位、探针面)于 §9 末明示。

**P-019(2026-12-14,owner 裁定)——artifact 内判据位撤回**:§9 裁定 2「凭证只在壳侧平面」的推论,处置 §9 余量 ③ = **退役**(接口级撤回,非重构)。理由不止「与边缘重复」,而是**包的身份**:`packages/access` 是**传输机制件**(前端携带 `__from__`、后端让出判据位),判据不属本包;P-017 在此包内新建的 static 验证器族 + 前端递送/携带两层 = 一个判据件寄生在机制件里,其代价是结构性的——递送层是 preload 模块顶层副作用,而生成器的 `preload()` 是单个 try/catch:一个**可选**武装层抛错即可让 `container.load()` 不执行、**静默打死强制的 `__from__` 机制**。机制件的可靠性不得依赖判据件。落地:①`packages/access` 只余「unbind stock 三个 WS 验证器(origin / browser-connection-token / plugin-api)= 拓扑使能,不 bind 任何判据」+「`ConnectionSource` 只追加 `__from__`」;②接口级撤回:env `THEIA_REMOTE_AUTH`、query `authToken`、`#credential=`/`?credential=` 递送位、storage key `theia-remote-credential` 全部退役(§7 接口列移除);③§3-C2 判据位 = 恒空置(空置即契约,回归 = 探针红);④§8 全节降为**历史设计**(判据族落点 = 边缘);⑤`machine-c` 的**判据武装配置**(env `THEIA_REMOTE_AUTH`)从全部 demo/探针移除——机器名本身随后作为普通机器保留在 demo 清单(`examples/backends.json` 五台同形 a–e),Electron 探针仍用 `machine-c` 做**故意错 buildId** 的拒绝面靶子;⑥探针面收口:backend 契约探针 = **产物级直测**(as-run 显式声明非合规形态,10→7 gate),网关探针 27→25。

> **编号说明(两份旧编号)**:`§6a-2`(进程拓扑)与 `§2.6`(部署单元)是**折叠前协议**的编号,本仓已无对应节。现行落点:`§6a-2` → §2 壳形态二分 + §9 裁定 1(1 frontend server + n 边缘);`§2.6` → §1a「清单跟着交付物走」+ §2 B-1(壳是自包含可部署物)。代码注释与各 example README 仍沿用旧编号作为**历史引用**,不改写。
> **计数口径**:修订史与 §9 迁移余量里的 gate 数是**该条落地的时点值**;现役计数见下条与 §4 绿线段(单一权威 = `tests/` 三个探针的实测汇总行)。

> **文档与实现同仓**:本文档所引路径均指本仓当前结构——guard 机制件 = `packages/access/`,产物对构建 = `packages/theia/`,启动器 = `packages/launcher/`,宿主参照 = `examples/`(backend 启动器 + web / electron / gpui-webview 三形态壳),一致性探针 = `tests/`(72 gate)。文中历史叙述里的旧路径为历史叙述,不改写。

> 本文档是**规范(normative)契约**;除 §8(P-019 撤回为历史设计,见节首)、§9 迁移余量(见节末)与 §10(**非 normative**,宿主外观声明)外,全部内容经本仓一致性探针实证(100 gate:backend 契约直测 7 + 网关形态 33 + Electron 桌面形态 60;backend 契约探针的 as-run 是**裸 backend** = §9 裁定 1 下不存在的形态,其 gate 为**产物级证据**,非拓扑合规证据——见该探针头注;第三方照 `tests/` 各探针头注与本仓 README 可复现)。

## 0. 模型定位

- **backend = vscode remote server 角色**:host 上的 IDE runtime(fs/PTY/LSP/workspace 权威方,版本配对发端),对「客户端是谁」零先验(**现状**:A 路 origin 闸族已整体退役(P-015);artifact 内判据位已整体撤回(P-019):判据归边缘(§9),artifact 只让出判据位、不装任何判据(P-017 的 static 族与递送/携带两层随之退役);backend 对客户端身份零先验在两态下均成立,判据密度由部署者配置决定(**P-018**:§9 全形态硬约束把「零先验」升为结构性事实——判据恒在壳侧平面,artifact 武装面待裁,见 §9 余量 ③)。术语锚:**A 路 = 无凭证形态**(历史形态:origin allowlist 放行,已随闸退役);**B 路 = token 鉴权形态**(§8 设计定稿、static 首族曾落地(P-017)→ **P-019 整体撤回**,§8 降为历史设计;命名源自内部在产先例(不点名)));
- **frontend client = 三层**:`产物`(bundle,地址无关)→ `runtime`(浏览器/Electron renderer,自己拨 WS)→ `壳`(任何实现本协议 §2 的宿主);
- **术语体系(P-014,交付态/业务态分界)**:**frontend = frontend assets + frontend server;backend = backend artifact + backend service**——assets/artifact = **交付态**(协议管的物:bundle/静态件、backend 可执行半);server/service = **业务态**(跑起来的进程;协议不管其形态,只保证契约面不变)。「产物对」= 交付态的配对交付物;examples(仓内 demo)= server+service 合体的业务态参照实现;packages = access(传输闸:前端信号/凭证携带机制件 + 后端 origin 闸)/ theia(产物对构建,含 guard 机制内件)/ launcher(独立 server 启动器);
- **边缘(edge,P-018)**:全形态的 TCP 面与凭证持有者——backend 恒由边缘启动,且「一个边缘 = 一个用户会话」(§9)。协议对它的约束止于契约面(通路唯一、凭证归属、多用户拓扑),其内部业务形态不受管(§0 术语体系:server/service = 业务态)。
- **扇出,非链**:client 持两条独立连接(资产 HTTP,来自任意静态渠道;RPC 单 WS——注入形态直连 backend,中继形态拨向壳、由壳逐字节中继到 backend),**无 server→server RPC 一跳**(壳→backend 的中继是传输层字节搬运,壳不是 RPC 对端);**壳定位连接**——注入形态不搬运流量,中继形态搬运字节但零解释(§2-B4 / §2a)。

- **范围外(非目标)**:TLS/证书管理(部署层;唯一 scheme 兼容性事实入协议:**https 页面 → backend 须 wss**,浏览器混合内容策略,违反 = 连接物理失败)、多租户路由/会话/backend 池管理(壳业务,§2a 已界定)、静态渠道分发策略(CDN/缓存配置)、vsx/插件市场(§5 契约外);

## 1. 产物对契约

| 产物 | 内容 | 契约 |
| --- | --- | --- |
| frontend bundle | `lib/frontend/` 静态目录 | **纯静态**:文件间全部相对路径互引;**零内嵌**后端地址/凭证;可由任意静态渠道分发(Electron `loadFile` 零 server / `express.static` / CDN) |
| backend payload | `lib/backend/` 独立进程 | **只监听内部监听位**(`--socket-path`,P-016;消费方唯一 = 边缘)——不绑任何 TCP 端口,裸 TCP 直听不是合法形态(§9 裁定 1)。CLI 全形保留为 launcher 的内部面(`<workspace>` 位置参 + `--port`/`--hostname` flags,`--port` 默认 3000;§1a argv 契约;壳不感知)。**鉴权 env = 无**(P-019:artifact 内判据位退役,身份判据恒在边缘;token 值永非产物内容)。**P-018 已落地(2026-12-14)**:§9 硬约束已生效——该 TCP 直听面整体退役,`--socket-path` 是唯一监听形态;三形态宿主与两个合规探针的 as-run 都是边缘(证据 = Electron E1-E5 + 网关 G9,余量 ② 收口见 §9) |

**产物对宿主无关(P-012d)**:同一 buildId 的产物对被全部宿主形态消费——web 壳(系统 node 进程)/ Electron(electron app)/ Tauri-Wails 系(原生壳)——壳层差异(渲染器来源、backend runtime 供给、分发单元)不回写产物对;宿主 origin 选型边界见 B-5。backend 恒 Node(头部裁定)在宿主层的供给形态:**web 壳 = 系统 node spawn**;**Electron = `ELECTRON_RUN_AS_NODE=1`**(electron 二进制自任 node,内嵌 node major 与 `pair.runtime` 匹配即过装配校验;本仓 packages/electron 实证);**Tauri/Wails 系壳无 node runtime,须 node sidecar**(独立 node 二进制或 Node SEA 单可执行——轻壳的体积优势被 backend runtime 部分吃回)。**第三方单可执行打包(bun compile 等)不在配对定义内**:产出物非 node 运行时,与 `runtime.node` 校验语义冲突(§1a)。

**运行时依赖缺口(P-013 实证发现,§1a 演进议题)**:产物对的自描述(integrity 只锁 `lib/` 两半)未涵盖两个运行时依赖——①builtin 插件目录(壳须设 `THEIA_DEFAULT_PLUGINS`/`--plugins` 指示部署,否则 builtin 插件不部署:三形态均如此,功能面前六项不暴露,webview 首撞);②产物根 `product.json`(builtin `vscode.extension-editing` 模块顶层同步读,缺失 = 激活炸)。演进方向:**现状(P-018 后,两半分开看)**——部署缺口**已关**:安装 tar 随包携带 `plugins/` 与 `product.json`,`config/server.yaml` 带 `env:` 段(边缘 spawn 时注入,壳不必自备);**仍未裁定**的是让 pair.json 的 integrity 覆盖它们(当前只锁 `lib/` 两半)。另:全量 builtin(89 个)部署 × 页面 reload 存在 Theia 侧前端卡死(实证 workaround = 选择性部署,已在 demo 壳记注)。

**版本配对(强约束)**:frontend 与 backend 产物**同构建配对**(Theia 内部 RPC 无跨版本契约);分发单元 = 配对整体,不得跨版本混接(B 路验证器族演进下的兼容定义已裁定为锁 buildId 重铸整体,见 §1a)。

### 1a. 产物对自描述(pair.json;P-011;P-018 升 schemaVersion 3:launcher 装配面)

**格式 = 接口,打包 = 实现**:pair.json 的 schema 是协议接口(本节);生成与校验的参照实现是构建/装配实现(生成器挂 build 链尾,build 成功必生成;装配校验在壳装载处)——参照实现都在本仓(生成器 `packages/theia/scripts/pack-dist.mjs`;装载校验 = 各壳自含装配器(`examples/web/src/theia-frontend.ts`、`packages/electron/src/theia-frontend.ts`);一致性探针 = `tests/probe-web-demo.mjs` G2.4a-b + `tests/probe-electron-demo.mjs` G4——瘦身面 gate(dist 只含 pair.json + frontend.tgz)+ frontend tar integrity 拒绝面;platform / backend-tar 两个拒绝面随其测试的消费面退役,2026-12-16)。

**交付单元 = v3 交付集**:`pair.json + frontend.tgz + backend-<platform>-<arch>.tar.gz`(另有 **install tar** = 边缘形态交付:backend 半 + `lib/webview` + `bin/` launcher + `config/server.yaml` + `plugins/`,§9 裁定 1 的唯一可部署形态)。**消费面二分(2026-12-16,§9 裁定 1 的直接推论)**:壳的 dist = **瘦身面** `pair.json + frontend.tgz`——壳永不跑 backend,故不消费 backend 半;backend tar 与 install tar 属**产物源**(`packages/theia/dist`,发布集全集)的**部署者面**,永不进壳的交付物。**integrity 面 = 交付 tar 的 sha256**(字节级指纹;v1 的目录聚合哈希已退役——目录聚合对 tar 化后的交付无意义)。**backend 半按平台成条**:`backends[]` 每平台一条(单平台 dist 一条;merge 发布形态多条),壳按宿主 os/arch 精确匹配取用。

**装配校验强制点 = 装配时**:壳装载瘦身面时(listen 之前)——schemaVersion → frontend tar sha256;任一不符 = 拒绝装配(退出码非零;拒绝语义可区分:manifest / integrity)。**宿主平台条目 = 软读**(只取品牌参照):`backends[]` 无宿主条目或条目未盖章 = brand 对账不可能(警告 + 继续),非拒绝——壳服务的 frontend 半不依赖平台条目,判据在边缘,brand 对账才是壳的配对信号。backend tar sha256 的校验点 = 构建链自检(pack-dist)与产物级探针;**运行时无壳消费方**(§9 裁定 1:壳不消费 backend 半,部署者的交付件是 install tar——backend 半已解包在内,其完整性由 `launcher.sha256` 面 + 边缘自身约束)。**`launcher.sha256` 不在壳的装配校验里:它的校验方 = spawn 方(部署者)**——§9 裁定 1 下**壳不 spawn**(壳的 upstream 是已在运行的边缘;壳对 `launcher` 块的义务是**消费声明**:读 entry/launch/envRequired 决定自己的 upstream,并按 `backends[].buildId` 做 brand 对账),真正 spawn 边缘的是**部署者**(参照实现 `examples/backend/src/host.mjs`;生产 = systemd / launchd / 编排器)。校验点因此落在**解包后、spawn 前**,不符 = 拒绝 spawn(零进程,退出码非零;P-018 原措辞「壳 spawn 前校验」随本条修正)。交付件缺一或任一半与记录不符(含混接——单产物观测上与 sha256 不符不可区分)即拒。 **P-018 已落地(2026-12-14)**:schemaVersion 3 与 `launcher` 块已被三形态消费——两壳按它把 upstream 指向边缘并做 brand 对账、注入 Bearer(壳不 spawn),部署者按它解包安装 tar 并在 spawn 前校验 `launcher.sha256`;裸 TCP backend 直拨形态零消费者(§9 裁定 1)。证据 = Electron E1-E5 / 网关 G9 + G2.4d(部署者拒绝被篡改的 `bin/`,零进程)。

**清单跟着交付物走(P-018,裁定)**:两种交付各携带一份 pair.json,壳只读它**实际收到**的那份——

- `dist/pair.json`(随 v3 交付集)描述配对本体:`pair` + `frontend` + `backends[]`;
- install tar(`<installRoot>/`)内的副本 = `pair` + **`launcher`**——只声明本包**实际携带**的面:frontend 资源不在本包内(install 形态只发 backend 半,前端资源走 v3 交付集的 `frontend.tgz`),故不写 `frontend` 三元组;backend 半已解包在包内(`lib/`),其入口与监听面由 `launcher` 块声明,故不成条进 `backends[]`(没有可哈希的交付 tar)。

install 副本的 `pair.buildId` = **本平台的品牌印记**(与包内 `config/server.yaml` 的 brand 印记同值,单平台 dist 下亦 === `dist/pair.json.pair.buildId`);merged 发布形态下 `dist/pair.json.pair.buildId` 是跨平台聚合 id(发布级身份,永非逐机身份),两者**不比较**——brand 对账恒对本平台印记。**`launcher` 块可选,在场即语义**:在场 = 该交付可按**边缘形态**装配;缺场 = 该交付只描述配对本体、无可装配的边缘面(§9 余量 ②④ 迁移期如此,壳只能直拨裸 TCP backend = 不合规)。**禁止手工分叉**:pair.json 不是可编辑配置;`config/server.yaml` 才是运行时配置(launcher 的 `--config` 面)。二者只共享派生源,不共享文件,也不互相校验。

**schemaVersion 3(不兼容升级;P-018)**:相对 v2 = ①新增顶层**可选** `launcher` 块;②**`backends[].launch` 退役**——backend 的 argv 面归 launcher 内部(§9 裁定 1:壳不 spawn backend),清单不再声明它。P-013 的两个运行时 env(`THEIA_APP_PROJECT_PATH` / `THEIA_DEFAULT_PLUGINS`)随之退出清单:安装形态由 `config/server.yaml` 的 `env:` 块供给(launcher 读它);直拨裸 backend 的非合规遗留消费方(探针 / `examples/backend`)自行从解包根推导,算式同源(`local-dir:./plugins/<name>,…`)。

**锁 buildId(裁定)**:backend 任何演进 = 重铸配对整体,frontend 同构建重发(接口版本免发 frontend 方案弃);buildId 内容派生(三件聚合:`lib/` 两半 + launcher `bin/` bundle)、幂等——同内容 = 同 buildId,内容变更 = 必然新 buildId;产物可互换,配对记录不可互换。运行时强制面(2026-12-13):installable 启动器的 pre-auth `GET /brand`(印记 = pack 时 `config/server.yaml` 盖的 buildId,与清单同源同值)让消费壳在接线会话前对账本条款——错机/混编/陈旧装配从静默 RPC 异状变显式拒绝;brand = 配对信号,非鉴权(敌意后端可自称任何 brand)。**派生面(裁定 2026-12-14,§9 余量 ① 子项收口)**:buildId = **三件**内容派生——`lib/` 两半 + launcher `bin/` bundle(computeBuildId 取三者聚合)。launcher 是边缘的装配面本身(spawn 方 = 部署者,§9 裁定 1 下壳不 spawn):不入面则只换 launcher 的重铸**不改 buildId**,而一个**一致地陈旧**的 dist(清单 / 交付 tar / launcher 全旧)能静默通过全部装配校验——brand 对账只捕「不一致」,捕不到「一致地陈旧」;入面后 launcher 字节变 ⇒ buildId 必跳,brand 对账重新有效。重铸口径随之统一为:**三件(`lib/` 两半 + `bin/`)任一演进 = 重铸配对整体**(原「backend 任何演进 = 重铸整体」是其子集)。

**argv 契约(P-018 重定:装配面归 launcher)**:壳的装配输入 = `launcher` 块(entry / sha256 / runtime / launch / envRequired)。语义参数名 = `workspace` / `host` / `port` / `dataDir`(P-018 新增 `dataDir`:一机多边缘 = 多数据目录,§9「多用户 = 多边缘」的落点),壳供值字典做模板替换——**壳不硬编码任何 flag 名/参数结构**(装配契约知识唯一来源 = pair.json 的 `launcher.launch`)。launcher 的参数面(`--workspace <dir>` / `--port` / `--hostname` / `--data-dir` / `--config`)是**选项形**,不是位置参。

backend 的 argv 面(`<workspace>` 位置参 + `--port`/`--hostname` flags;P-016 可选 `--socket-path`)降为 **launcher 内部面**:壳不 spawn backend、不使用、不感知(§9 裁定 1)。`--socket-path`(内部监听 = Unix domain socket / Windows 命名管道)是该形态下的**唯一监听形态**;`--port`/`--hostname` 保留为 artifact 的裸听面——§1 已标为「迁移中」,P-018 后无合法部署形态。

```json
{
  "schemaVersion": 3,
  "pair": { "buildId": "b-3a4ca32c0124", "version": "0.0.1" },
  "frontend": {
    "tar": "frontend.tgz",
    "sha256": "sha256:…",
    "entry": "frontend/index.html"
  },
  "launcher": {
    "entry": "bin/theia-remote-server",
    "sha256": "sha256:…",
    "runtime": { "node": "22" },
    "launch": {
      "argv": [],
      "flags": {
        "--workspace": "<workspace>",
        "--port": "<port>",
        "--hostname": "<host>",
        "--data-dir": "<dataDir>"
      },
      "defaults": { "--port": 3000, "--hostname": "127.0.0.1" }
    },
    "envRequired": []
  },
  "backends": [
    {
      "platform": "linux",
      "arch": "x64",
      "buildId": "b-3a4ca32c0124",
      "tar": "backend-linux-x64.tar.gz",
      "sha256": "sha256:…",
      "entry": "lib/backend/main.js",
      "runtime": { "node": "22" },
      "envRequired": []
    }
  ]
}
```

字段语义:`pair.buildId`(同构建指纹,内容派生幂等)/ `pair.version`(人/工具显示)/ `frontend.tgz + sha256 + entry`(前端半交付 tar、字节指纹、入口页——入口路径自 tar 根,壳不推导)/ **`launcher.entry`**(spawn 方(部署者)的入口;install tar 内固定 `bin/theia-remote-server`,但路径仍由清单给——消费方不硬编码布局)/ **`launcher.sha256`**(launcher 单文件 bundle 的字节指纹:**spawn 方**(部署者,§9 下壳不 spawn)在解包后、spawn 前校验,缺它则 `bin/` 可被替换而无感知)/ **`launcher.runtime.node`**(与 `backends[].runtime.node` **必然同值**:launcher 不捆 Node(§1 宿主供给形态),子进程用同一个 node;两块都要带,因为部署者可能只按 launcher 块装配边缘而不关心 frontend 半是谁,而 node 门只做一次)/ **`launcher.launch`**(argv 模板 + flags 可选参数声明 + defaults;语义参数名 `workspace`/`host`/`port`/`dataDir`——部署者的唯一装配输入;壳不 spawn,§9 裁定 1)/ **`launcher.envRequired`**(键;值 = 实例参数,壳供给)/ `backends[].platform + arch`(单值精确匹配;多平台 = 每平台一铸一条)/ `backends[].buildId`(**per-platform 品牌印记**;单平台 dist 下 === `pair.buildId`,merge 形态下逐字携带,壳的品牌对账恒对本字段)/ `backends[].tar + sha256`(backend 半交付 tar 与字节指纹;运行时消费方 = 无——壳不消费 backend 半,部署者消费 install tar,校验点在构建链与产物级探针)/ `backends[].entry`(spawn 入口,消费方 = launcher)/ `backends[].runtime.node` / `backends[].envRequired`。**v3 退役**:`backends[].launch`(backend 的 argv 面 + `env` 面)——launcher 内部面,清单不声明。sha256 算法固定为交付 tar 的 SHA-256(清单写 `sha256:<hex>`);除此之外的聚合/清单算法属实现自由(schema 只钉「每交付一件、一件一指纹」语义与可再现性)。

## 2. bootstrap 契约(壳 → client 组装)

**P-018**:两形态的 upstream 在 §9 硬约束下恒为**边缘**(壳不直拨裸 TCP backend);「中继/网关」区分的是壳对**前端**的承接方式(单条 WS vs 全流量 + 资产面反代),不改变 upstream 形状。

壳有**两种协议合法形态**(P-014:注入形态随 host 改写机制退役——其实现载体「prelude 改写出站目标」无普适性,engine path 由页面推导不可控、REST 族无改写点;零消费者窗口期内一次切换,不留 engine-path 前缀兜底),产物对与 client bundle 在各形态间**零改动**(实测 = 全套 90 gate,产物对 P-014 重铸 `b-c0797602b033` 双形态全绿):

- **中继形态(relay)**:壳坐在同源 origin 上承接到达(静态渠道 B-1 内置为壳自身),数据面经壳逐字节中继到 backend(实现协议 = §2a seam)。**地址注入不发生**——client 的 stock 同源推导本就指向壳;携带机制件不改写出站目标,只在每条 WS 上携带 `__from__` 信号(B-2;中继形态签名 = 单条同源 WS + WS query 携带 `__from__`,信号在该形态无消费者——消费是壳业务自由);
- **网关形态(gateway)**:壳 = 唯一同源入口,承接前端**一切出站流量**——静态渠道(B-1 内置)+ RPC 数据面 WS 逐字节中继(同中继形态,§2a seam)+ 资产面 HTTP 反代(REST / webview 端点,经 path 前缀路由,见 B-5)。**path 前缀 = 会话亲和键**(同前缀请求 → 同一 backend;亲和/回收策略 = 壳业务,§2a);页面 query(如 workspace)= 壳在页面加载时捕获的会话参数(argv 供值,「前端 URL 全量上送」的落点;语义承载 = 壳业务)。**地址注入不发生**(同中继形态)。**WS 路由信号 = `__from__`(B-2,契约信号)**——网关形态的 WS 会话路由消费该信号(engine path 前缀到达不再消费:P-014 退役寄生机制,信号源唯一化);HTTP 资产面(静态/REST/webview 反代)仍按请求 path 前缀路由(页面推导天然携带)。双变体均已实证:**Electron 单会话变体**(`packages/electron`,60 gate,六项功能面 + webview + download + 副窗 + 装配拒绝 + 边缘消费面 E1-E5 + 宿主外观声明 G2.20-G2.23 + RPC 平面 IPC 双工 G2.24 + 字段层 G5 / 配置归属 G7 / onboarding G6;会话 origin = 每机 `<uid>.localhost` vhost(session 拦截,P-020;WS 腿走 §10 IPC 管道,TCP 监听退役));**web 前缀多会话变体**(`examples/web`,33 gate——双前缀双 backend 双 workspace、reload 同 backend(亲和键 = 前缀非连接)、尾斜杠 301 保留 query、strip 转发、**闸位空置下 WS 直通(原 C-2 缺省 same-origin 放行已随 A 路闸族退役,P-015)**、webview 通道(vhost + 资产面反代,第七功能面)、launcher 边缘消费面(G9:boot brand 对账 + token 注入两平面)——**P-019**:原 B 路凭证面(G10)随 artifact 判据位撤回)。

| ID | 契约 | 说明 |
| --- | --- | --- |
| B-1 | 产物分发:任意静态渠道 | 渠道只是字节分发,分发完即退场;不要求渠道有代理/路由能力(中继/网关形态:B-1 = 壳内置静态渠道,文件命中由壳直答、不过 seam) |
| B-2 | **WS 路由信号携带(产物机制义务,P-014)**:每个 WS upgrade 的 query 携带 `__from__=<页面完整 URL>`(产物机制件,主窗/副窗双 bundle 入口均注入;编码 = URLSearchParams 自动 percent-encode,壳侧解码后与页面 URL **逐字一致**) | **信号语义三界定**:①`__from__` = **路由信号,不是凭证**(可自报任意 URL——可伪造输入;安全边界 = backend 闸(B 路真鉴权;A 路闸族已退役、过渡空闸见 §3-C2),协议不得将其用作信任判据);②**WS 目标零干预**(stock 同源推导原样——本条不改变出站目标,与退役的 host 改写机制的本质区别);③**无 `__from__` 的 WS = 产物违约**(机制义务未履行;壳的处置 = 业务自由:拒绝/回落/记录)。消费 = 壳业务(网关形态的路由是第一个消费者;中继/直连形态不消费亦合法)。**P-014 退役件**(host 改写机制整体):`?backend=` 地址注入、sessionStorage 持久化、探测 marker `window.__separateIdeRewrite`——接口名从 §7 接口列移除 |
| B-3 | 凭证注入与携带(**P-019 已撤回**:B 路三层在 §9 下无合法形态可挂,本行降为历史设计——现行 = 凭证只在壳侧平面,产物前端恒持零凭证,见 §9「凭证只在壳侧平面」) | 传递形式分**递送**(壳→页面)与**携带**(页面→backend WS)两层,两层均已落地(P-017):递送落地形态 = 页面 hash `#credential=`(产物 preload eval 抽取 → sessionStorage → replaceState 清洗——清洗先于 Theia 的 workspace hash 消费;query `?credential=` 为回落位,保持不重写);携带落地形态 = WS upgrade query `authToken`(产物 ConnectionSource 在 `__from__` 旁追加);判据层见 §3-C2。携带通道候选收窄:头 = 排除(browser client 的 `new WebSocket()` 构造函数无 headers 参数,自定义握手头物理不存在)、fragment = 排除(浏览器剥离不上行);IPC 归类为递送层通道,非携带层。携带层真候选 = WS upgrade query(在产先例 `authToken`,内部在产系统不点名)/ socket.io CONNECT auth payload / cookie(同源即中继/网关形态限定;跨源无 Set-Cookie 流程,天然不可用)。递送/判据层通道族与完整验证器族架构见 §3-C2/§8;`#refresh=` / `#minter=` 注入位与 re-mint 闭环 = §8 未落地条目。**P-018**:§9 全形态硬约束下本行的两层无合法形态可挂(壳能转即能持),处置见 §9 余量 ③ |
| B-4 | 宿主边界:**零解释数据面** | 注入形态:组装完成(地址+凭证注入)即退场,数据面零参与。中继/网关形态:壳合法出现在 RPC 路径上(数据面 WS 经壳逐字节中继),但必须满足 §2a 三条款——逐字节透传、头字段原样、放行与终界判据归 backend/client。壳拆帧、改写、按自有策略终结会话、成为 RPC 对端 = 违反本协议(反代链形态)。**反代合法域划界(P-012,网关形态)**:HTTP 反代仅限资产面(REST / webview 端点 / 静态);RPC 数据面(WS)恒零解释;path strip 与转发 = 路由实现职责,鉴权头(Origin/Cookie/Sec-WebSocket-*)原样语义不变(见 B-5) |
| B-5 | 同源网关契约(**网关形态的机制**;P-012..P-013;双变体已实证:Electron 60 gate / web 前缀多会话 33 gate(现行计数;P-020:Electron 变体的 origin = 每机 `<uid>.localhost` 拦截 vhost)) | 壳在同一 origin 上承接前端全部出站流量。**前缀继承事实(源码级核验,P-012b 修正范围)**:HTML 资源相对引用、worker 相对构造(相对 location.href / document.baseURI)、bundle 零硬编码绝对路径、REST/WS 的 `Endpoint` 推导(继承页面 pathname,含 engine path——`createSocketIoPath` = 页面 pathname + `socket.io`,自补尾斜杠,见 C-1)——前缀继承 = 产物零改动的前提;**webview 例外(vhost 子域机制,非同源推导)**:webview iframe 地址 = `{{uuid}}.webview.{{页面host:port}}` + 页面 pathname 前缀(env `THEIA_WEBVIEW_EXTERNAL_ENDPOINT` 可覆盖 pattern)——**仅 localhost 域名访问成立**(Chromium/FF 对 `*.localhost` 通配解析到 loopback、连到壳,壳按 path 前缀路由依然成立);**一切 IP 字面量访问(127.0.0.1 直访 / LAN IP)下 vhost 域名(`*.webview.<ip>`)均不可解析 = webview 通道结构性坏**(P-012c:IP 直访与 LAN 同罪——web 原型须以 localhost 域名访问,或 env `THEIA_WEBVIEW_EXTERNAL_ENDPOINT` 覆盖 pattern 为宿主可达域;WebKit 系渲染器(Safari/WKWebView/WebKitGTK)对 `*.localhost` 通配解析支持不全,叠加见 §7 渲染器矩阵);**尾斜杠规范化强制**(无尾斜杠时浏览器相对解析 base 落根、静态资源绕过前缀——壳必须 301 `/machine-a` → `/machine-a/`,**重定向保留 query**(P-013 实证:301 location 逐字断言):workspace 等会话参数在 query 内,丢 = 会话参数丢失;WS engine path 不受影响——`createSocketIoPath` 自补尾斜杠);**WS strip 语义(P-014:信号权威)**:RPC 面 WS 的前缀提取以 `__from__` 解析的页面 pathname 为权威源(B-2),剥离后中继到 backend 标准 path(engine path 到达值不再消费——寄生机制退役;demo 参照实现 `examples/web`:无信号/无前缀/畸形信号 = 固定 400 拒绝面,探针 G7 逐字携带 + G8 拒绝各一 gate);**Host 头保持到达值**(壳不得改写——中继头语义纪律;原 C-2 缺省同源放行依据已随 A 路闸族退役(P-015);P-019 后判据在边缘(§9),host 绑定若落地也属边缘侧族,不改本条);**本地存储安全前提**(同 origin 多前缀共存):产物仅 UI 偏好(locale/主题)入 localStorage、无会话数据(已核验),webview 资源缓存(Cache API)按完整 URL 键 = 前缀天然隔离(Cache API 需 secure context——localhost 满足,**LAN http 部署不可用**,WebviewResourceCache 降级行为待实证);**宿主 origin 选型边界(P-012a)**:宿主正解 = 壳进程起 loopback http origin(随机端口;单用户桌面下零暴露争议)——宿主技术(Electron / Tauri / Wails / GPUI+wry 系)与协议正交,仅决定渲染器与 IPC 递送通道;宿主原生「虚拟 origin」家族(Electron `app://`/`file://`、Tauri/Wails 虚拟主机映射(`http://tauri.localhost` 类,http scheme 无端口无 TCP)、wry 系自定义 scheme)与三形态均摩擦——同源推导目标物理不存在(虚拟 origin 无 TCP 且 WS upgrade 不经 scheme handler/主机映射)、闸位空置期无判据可拒(原 C-2 无端口 Origin 恒拒判据已随 A 路闸族退役,P-015;B 路 token host 绑定对虚拟 origin 的适配面随 P-019 撤回(判据归边缘,§9))、REST/webview 推导请求落静态映射 404——**不设协议例外,不推荐**。**P-020 改判注记**:该摩擦清单以「WS 腿须网络可达」为前提;Electron 壳在 §10 IPC 管道(Mile A)+ session 级 http 拦截(Mile B)下已用每机 `<uid>.localhost` vhost 落地实证——RPC 腿走管道(无 upgrade 可路由)、拦截承接全部 http 出站(非静态-only 映射),清单三条只剩历史对 Tauri 系静态映射的适用面;`localhost` 名字仍为 webview vhost 解析所必需(P-012c) |

### 2a. 中继形态实现协议:Coordinator seam

中继形态的宿主按本 seam 组装(参照实现:本仓 `examples/web` 的 WS 面——网关壳的逐字节中继腿;`packages/electron` 的 WS 腿自 Mile A 起走 §10 IPC 管道,三条行为条款由其 ipc-transport 逐字继承,原 TCP 中继面随 P-020 退役):

```ts
interface Coordinator<Ingress> {
    coordinate(ingress: Ingress): void | Promise<void>;
}
```

- **Ingress = 业务定义的到达形状**(参照实现:`HttpIngress` = HTTP request | WS upgrade 判别联合);到达怎么解析、backend 怎么获取(lookup/spawn/dial)都是**业务选择**,seam 不感知;
- **三条行为条款**(seam 的全部行为契约,逐条可观测):
  1. **接通义务**:`coordinate()` 无拒绝返回时,数据通路已存在(WS upgrade = 请求字节已在去 backend 的路上;backend 的 101/400 是 backend 的应答、继续在同路上流,不构成接通条件);
  2. **透传义务**:接通之后的帧逐字节双向转发,头字段原样(Origin/Cookie/Sec-WebSocket-*;Host 保持到达值)——**backend 的闸(§3-C2)因此仍在 backend 上原样行使**(中继不重造连接、不改写 Origin);
  3. **会话归属**:拒绝 = coordinator 自己终止到达(destroy socket),不回询 caller;
- **非 seam 成员**(宿主胶水):静态渠道(B-1,文件命中不过 seam)、ingress 构造、进程生命周期(dispose);client bundle 对 seam **零感知**——中继形态下携带机制件休眠即证。

## 3. 连接契约(client ↔ backend)

**C-1 传输形态**:单条 WebSocket;socket.io v4(EIO=4);引擎路径按页面 pathname 推导(根部署 = `/socket.io`;**子路径/前缀部署 = 页面 pathname + `/socket.io`**(源码级核验 P-012b:`createSocketIoPath` 自补尾斜杠,file:// 特判固定 `/socket.io`)——网关形态:壳 strip 前缀后转发,backend 侧仍按根部署服务),命名空间 `/services`;**websocket-only**——客户端默认 transports 改写为 `["websocket"]`(post-build 改写,零后端配置),或后端 socket.io server 配 cors(二选一;不改则跨源首连永远停在 polling 被 CORS 拒)。**页面到入口这一腿可以换成宿主字节管道**(§10 IPC 传输声明,2026-12-16):管道对字节透明——握手 URL(EIO 参数 / `__from__`)逐字透传、宿主只注入凭证头,backend/边缘看到的连接与 TCP 形态一致;契约在两端 observables 上不变。

**C-2 握手放行(P-019 重写:判据位恒空置,空置即契约)**:artifact 侧的判据位先后承载过两族,现**两族皆退役**——A 路 origin 闸族(env `THEIA_REMOTE_IDE_HOSTS` allowlist + 未设时强制同源缺省 + 无 Origin 放行)于 P-015 退役;B 路 static 验证器族(P-017,env `THEIA_REMOTE_AUTH` + query `authToken`)于 P-019 退役。**现行为 = 槽恒空置**:产物只 unbind `WsRequestValidatorContribution` 上 stock 的三个贡献(`WsOriginValidator` / `BrowserConnectionTokenBackendContribution`「cookie lock ①」/ `PluginApiContribution`),一个也不 bind;`unbind` 不是鉴权,是**拓扑使能**(分离前端形态下前两者必然误伤)。

**空置不是漏洞,是拓扑的推论**(§9 裁定 1):backend 由边缘 spawn、只监听内部监听位(`--socket-path`),不绑任何 TCP 端口——**没有第二条路**。凡到达它的请求都已由边缘以该会话的单一凭证(`Authorization: Bearer`)验过;纵深防御需要第二条路,此处不存在第二条路,故 artifact 侧再装判据 = 纯重复(且是跟着每次重铸走的维护负债)。被拒的 WS 升级 = **400**(engine.io `abortUpgrade` 固定写法)——这一条现在只在边缘上成立(launcher 的 Bearer 闸,WS 升级同样受检)。

**可观测**:backend 契约探针 V1(跨源 Origin)/V2(无 Origin)见证空置——任何校验器意外回归(加载序滑位、误加回绑、上游 bump 在我们之后重绑)= 400 = 探针 FAIL。这两 gate 因此不是「闸位测试」而是**空置的回归告警**。**非目标明示**:artifact 不承诺任何身份判据;未部署边缘的裸 backend 没有合法形态,协议不为它提供闸。

**C-3 生命周期**:frontendId **每页铸造一次**(页面生命周期复用,非每连接);断线 → 页面落 `.theia-mod-offline`;后端重启后重连序列 = `RECONNECT`(被拒,`frontendConnectionTimeout=0` 即断线清上下文)→ **同 id 全新 `INITIAL_CONNECT`** → offline 清除,新连接功能照常;判定「全新连接」的判据 = refused + 同 id 二连(非 id 不同)。

**C-4 复用**:全部 RPC 多路复用在这一条 WS 上(每连接独立子容器;workspace/fs 后端单例共享);多前端并发 = 多页各拨各的 WS,原生支持。

## 4. 契约功能面(v0 = 绿线六项)

boot(资产静态源 + WS 跨源握手)/ open-folder / 文件树 / 编辑+保存(写盘读回)/ 终端(echo 回显)/ 全工作区搜索 + webview 面(P-014 晋升:三形态实证收口——网关 web 变体/中继边界/Electron 单会话,见 B-5/§5)。**一致性测试(100 gate)= 本仓 `tests/`**(backend 契约直测 7(空闸见证 + webview vhost + REST 面 + 交付 tar 布局;as-run = 裸 backend,非合规形态 → 产物级证据)+ 网关 demo 33 + Electron 宿主 60;第三方照 `tests/` 各探针头注与本仓 README 可复现)。中继形态签名门 = 同源单 WS + `__from__` 携带(B-2;握手 Origin = 壳为可观测签名,闸位空置期间非判据)。

## 5. 契约外(跨源破损面,v0 明确不承诺)

下述面跨源破损、按修复成本分级逐项 file:line 记档,修复后经 backend 契约探针(`tests/probe-backend-contract.mjs` 的空闸见证/矩阵面)扩入契约面:

- **REST 族**:`/files` 下载、`/file-upload`、plugin 图标、vsx-registry——同源推导 + CORS + REST token 三层;**修复路径 = 壳形态部署(中继/网关)**,已实证(P-013:同源推导指向壳 + 壳资产面反代,跨源前提整体消失;P-014 矩阵实证:REST miss 经 seam **到达 backend**——403 = backend 自身 CORS 语义(M6 no-ACAO 后果),与注入形态「静态源 404 根本未达」本质不同:可达性已修,余下为 backend CORS 策略)。注:P-013 前「prelude `Endpoint` 原型改写」修点措辞随 host 改写机制(P-014)整体退役——prelude 不再改写出站目标,修点 = 部署形态而非产物;
- **webview**:vhost 剥端口 × `Endpoint` 不补端口,单一 env 取值结构性不存在——**修复路径 = env 覆盖(`THEIA_WEBVIEW_EXTERNAL_ENDPOINT`)+ 网关形态反代**(P-013 已实证:web 变体 vhost + 资产面反代下 markdown 预览全通;「prelude 补端口」修点措辞随 host 改写机制退役——同 REST 族);**网关形态 = 第二修复路径,已实证**(P-013:iframe src / 资源缓存随前缀继承 + 同源反代,markdown 预览经 vhost iframe + fake.html 内容帧渲染,web 前缀多会话 20 gate + Electron 单会话变体 25 gate——origin 须 localhost 名:127.0.0.1 字面量下 vhost 不可解析,与 P-012c 同源);**中继形态(per-connection)下结构性死,已实证**(P-013 后续:vhost 请求打到壳但**不携带任何可路由的会话标识**——per-session 面只有 WS 连接本身,资产 miss 无属主 → 壳 404,iframe 收到 404 body 逐字断言,web demo 22 gate);
- B 路鉴权的**余量已随 P-019 整体撤回**(§8 全节降为历史设计;§9 裁定 2 下 B 路三层无合法形态——边缘只认请求头,而浏览器设不了头,壳恒在中间且壳能转即能持)。判据族的落点 = **边缘**(§9「判据归属」):JWKS / introspection / host 绑定等,在边缘侧与 launcher 的 `auth.token` 单一凭证面之间取舍;多机 token 铸造/轮转策略 = 部署侧待定(§9 余量 ② 的注册文件形态是 demo 级参照)。

## 6. 副窗语义

stock 副窗 = **script-less DOM 宿主**(`secondary-window.html` 无 `<script>`,零处加载其 bundle):零 JS 请求、零自身 WS,widget DOM 由主前端持有、流量走主窗连接。防御性:若下游真把 secondary bundle 当独立前端加载,双 entry 注入已就位——副窗页面的 WS 照带 `__from__`(B-2 机制义务,与主窗同构;stock 副窗 script-less 零自身 WS,携带面为覆盖未来的机制完备)(此时副窗作为普通 client 适用本协议全文)。

### 6a. 新窗与外链的归属(normative;P-021)

产物侧的 `window.open` 有且仅有四个调用点(外链 / 空白窗 / 副窗),而宿主在钩子上**只看得到 URL**——`{ external: true }` 是产物内部标志,永不过 wire。故本条按 URL 措辞。

**归属**:页面发起的 `{ external: true }` 与**任何** `window.open` 都是**宿主的司法辖区**——宿主必须给出裁决(交给 OS 浏览器 / 拒绝 / 原地),**不得落到渲染器的默认行为**。产物侧不承诺拦截,也不该承诺:它把外链交给宿主(参照实现 `packages/access/src/browser/host/host-window-service.ts` 头注明写 "external links are the HOST's jurisdiction"),这是唯一通道。

**三条最低要求**:

1. **同源禁新窗(一机一窗)**:宿主不得让页面发起的 open 产生**同源工作台窗**;`{ external: true }` 指向同源 URL 时亦然——两个同源 document 共享 `localStorage`,工作台布局 last-write-wins。产物侧的 `windows: 'single'` 声明只覆盖**非外链**请求的降级(原地 reload / 原地换 workspace),不构成宿主的豁免。
2. **§6 副窗必须放行**:`secondary-window.html` 是**同源 `window.open`**,且是 §6 设计内唯一合法的同源新窗——装了 open 裁决钩子的宿主若不按 pathname 放行它,§6 的副窗当场死(本仓 Electron 壳在 W5 落地前"恰好活着",只是因为当时**没有**裁决钩子)。
3. **空白窗起手的 open(两跳)**:`window.open()` 空参、随后由页面导航该子窗的形态(xterm 终端链接即此:`OscLinkProvider` → `confirm()` → `window.open()` → `location.href`),在钩子上 URL 恒为 `about:blank`,真 URL 只在子窗的首次导航里。两种合规形状:①**放行后接管**该子窗的首次导航(据此裁决,并销毁子窗,不得留下无主空白窗);②**拒绝**,并在该壳的 known simplification 里写明后果(终端链接不可用)。二者皆合规,不得静默落默认行为。

**通道(非 normative,未来项)**:若要让"这是外链"从猜变为契约,唯一可行载体 = `window.open` 的 `features` 字符串(`setWindowOpenHandler(details)` 读得到,URL 之外仅此一字段)。代价 = 产物改动 + 重铸 buildId,现在不做。**两跳形态的产物侧根治**(rebind xterm 的 link handler,使其走 opener/`{external:true}`)同样属产物改动,留作未来项。

> 实证(Electron 壳,2026-12-17):E8 外链交 OS 浏览器(不在此开窗)/ E9 同源新窗拒绝 / E10 空白窗接管后裁决并销毁;`/secondary-window.html` 放行由既有的副窗 gate 见证。三个壳的落地差异(gpui 的 wry 默认 deny = 两跳形态只能走形状②)见各壳 README 的 known simplification。

## 7. 接口稳定性分级

**P-011 接口更名(零消费者窗口)**:v0.1 尚无第三方消费者,接口名一次定名——启动 env 定名 `THEIA_REMOTE_IDE_HOSTS`(经本仓 guard(`packages/access`)自研 origin validator,§3-C2 四条语义逐字不变);后随 P-014 host 改写机制退役的接口(地址注入参数、storage key、探测 marker)不再列于接口面。历史名保留于历史叙述。

| 级别 | 项 |
| --- | --- |
| **接口(承诺不变)** | **`__from__` 信号语义(B-2,P-014:携带为产物机制义务、逐字 = 页面 URL、信号≠凭证、WS 目标零干预)**;WS 形态(socket.io v4 / websocket-only / 单 WS);frontendId 语义;版本配对与锁 buildId(§1a);pair.json schemaVersion 3(§1a;P-018:launcher 装配面 + 清单跟着交付物走);功能面(绿线六项 + webview 面);壳形态二分(中继/网关;网关双变体已实证 P-013/P-014:Electron 50 + web 33 gate)与 B-4 宿主零解释边界(B-5 反代划界 + 宿主 origin 选型);中继形态签名(同源单 WS + `__from__` 携带;P-019 后凭证维不在产物侧——凭证在边缘,§9)。**P-019 退役接口**(artifact 内判据位整体撤回,§9 裁定 2 的推论):env `THEIA_REMOTE_AUTH`、WS upgrade query `authToken`、页面 hash `#credential=` / query `?credential=`、sessionStorage key `theia-remote-credential`——自接口列移除,且**不得以任何名字回归**:判据不属产物,产物前端恒持零凭证。边缘侧接口(`server.yaml` 的 `auth.token`、`Authorization: Bearer`)属 launcher 的装配/配置面,不在本列。**P-014 退役接口**(host 改写机制整体,随注入形态):`?backend=` 参数名、`separateIdeBackendUrl` storage key、探测 marker `window.__separateIdeRewrite`——自接口列移除;历史名保留于历史叙述(P-011 段)与已归档 Action。**P-015 退役接口**(A 路 origin 闸族整体):env `THEIA_REMOTE_IDE_HOSTS`、启动器 `--origin` 选项——自接口列移除;历史名保留于历史叙述(P-011 段)。**P-018 边缘会话契约(§9,全形态硬约束)**:backend 必须由边缘启动(只监听内部监听位,不绑 TCP)、一个边缘 = 一个用户会话(单凭证单主体)、凭证只在壳侧平面、backend 唯一通路 = 边缘、多用户 = 多边缘、壳装配 upstream 恒为边缘;本条对宿主与部署构成稳定承诺,迁移余量见 §9 末 |
| **实现(可替换)** | 信号/凭证携带机制件(实现载体自由:esbuild post-build 注入 / DI 注入;历史 prelude 实现已随形态退役);后端判据位的空置接线(`packages/access`:`unbind` stock 三个 WS 验证器,不 bind 任何判据);静态源选型(http-server 仅实验装置);探针脚本本身;seam 接口形状与参照宿主(`packages/electron` 纯 relay;acquire 策略/静态渠道选型/ingress 形状 = 业务选择);pair.json 生成/校验算法细节(integrity 聚合算法、buildId 派生细节;§1a 只钉 schema 与语义);生产形态的壳(非协议一部分) |

## 8. B 路升级注记 —— **历史设计(非 normative,P-019 撤回)**

> **本节整节降为历史叙述,不再构成任何承诺**。P-010 的鉴权设计定稿(B 路三层:递送/携带/判据)、P-017 的落地首层对(static 族 + hash 递送位 + query 携带位)均于 P-019 撤回:§9 裁定 2 把判据收归壳侧平面(边缘),而本节三层的**每一层**都依赖「产物能持凭证」——递送层要壳把凭证交给页面、携带层要页面把凭证带上 WS、判据层要在 artifact 里判。三者与「凭证只在壳侧平面 / 产物前端恒持零凭证」直接冲突,且 §9 裁定 1 已使 artifact 只剩一条经边缘的通路,判据再装一遍即纯重复。
>
> **保留本节的理由**:其结构分析(三层通道的物理可行性、携带通道排除表、头长度约束、自举悖论条款、re-mint 闭环的频度论证)是**边缘侧判据族**的设计参考——边缘持有凭证、认请求头、可在 HTTP 与 WS 两个平面行使判据,这些论证仍然成立,只是主体从 artifact 换成边缘。任何**恢复**本节为 normative 的提案,须先推翻 §9 裁定 1 或裁定 2,而不是在此节内调整。

token(HMAC + exp + host 绑定)取代 Origin allowlist → 后端对客户端 origin 零先验;token 过期重取:Electron 正解 = re-mint 走 IPC 向 center 要新 token(纯客户端持 token,静态渠道永不接触凭证)。分版本配对契约不变。

**架构原则(机制在产物,策略在产物外)**:产物出厂只含下述机制原语;token 值、判据选择、铸造权威、TTL、租户差异全部是运行时数据/配置/产物外行为——策略演进不发新产物(参照 TLS:浏览器带验证机制,CA/证书策略全在外部)。

- **三层通道,协议只钉「位置名字」**(已随 P-017 首层并入 §7 稳定接口家族):
  - 递送层(壳→页面):hash `#credential=`(凭证首选——零上行、零日志、静态渠道零感知;**hash 位已落地 P-017**:preload eval 抽取 → sessionStorage → replaceState 清洗,清洗先于 Theia workspace hash 消费)/ query / sessionStorage(B-2 同构:首读+持久化+副窗可读)/ IPC(Electron / Tauri invoke / Wails bindings / wry 系壳的原生消息通道——P-012a:宿主原生通道均为本层等价变体);storage 永远由页面首读 URL 后自写(壳是服务端,任何形态都写不了页面 storage)——递送必经 URL 或 IPC,storage 仅是页面侧持久化(§2-B2 同模式);
  - 携带层(页面→WS):WS upgrade query(**query 位已落地 P-017**:产物 ConnectionSource 追加,与 `__from__` 正交并存,per-dial 重读 storage)/ socket.io CONNECT auth payload / cookie(中继同源限定);物理排除 = 自定义头 + fragment(见 B-3);
  - 判据层(backend):**验证器槽 + 验证器族**,出厂全编译、配置激活其一——allowlist(A 路,P-015 随闸退役不再出厂)/ HMAC(**static 退化首成员已落地 P-017**:共享静态密钥、无 exp 无 host 绑定;env `THEIA_REMOTE_AUTH` 单选激活,缺省空闸)/ 公钥(JWKS)/ introspection URL(在线校验;企业壳接自家 IdP = 同一产物纯配置差异,多租户多宿主零产物差异);激活 = **单选**,切换 = 重新配置,无并存组合(过渡 = 停旧启新,非 allowlist+token 组合判据;P-015 后现过渡态 = 空闸);
- **携带原语 = 不透明字节**:携带机制件对凭证的全部语义 = 读约定位置 → 附上约定通道 → 被拒时重取重连;不解析、不验证、不持语义。**破产边界**(唯一必须发新 frontend 的情形)= 鉴权要求 client 参与语义(挑战-签名/多步握手);browser bearer 现实(JWT/OIDC)下为安全假设。
- **注入三件套**(凭证族,组装期注入;P-010a 补 refresh 递送位,闭环缺环;**P-014 地址件退役**:原四件套的 `?backend=` 地址注入随 host 改写机制退役——地址维由 stock 同源推导 + `__from__` 信号(B-2)承担,B 路沿用无需地址注入件):`#credential=<access>`(**已落地 P-017**)+ `#refresh=<refresh>`(未落地;access/refresh 皆首读→storage 持久化)+ `#minter=<url>`(铸造端点);中继形态:minter 同源回落(minter 指壳自身),credential/refresh 不注入即空闸直通(P-015 后过渡态;原「A 路 stock 放行」已随闸退役);refresh 可选——短会话部署可只递 access 不递 refresh(过期即走重组装,免前端持长效凭证)。位置注:凭证/铸造端点选 hash(零上行零日志;地址件的 query 位置论随其退役)。
- **re-mint 闭环**:被拒/过期 → 携带机制件 POST minter(refresh 凭证换新 access)→ 重连;**自举悖论条款:凭证获取通道不得依赖被凭证保护的通道——re-mint 禁止做成 WS RPC**(重连被拒时无活连接,恰是最需要 re-mint 的时刻;死锁)。
- **形态能力矩阵**(minter 把闭环对端从「壳在场性」解耦为注入取值;此「三场景」(中继/Electron/网关)≠ §2 壳形态二分——三场景 = 同一携带机制件三个取值来源,非三变体,跨场景统一产物契约无损;**P-014 场景更新**:原「纯 web 静态注入」场景随注入形态退役——第三场景由网关形态承接,壳服务面即 minter 端点,与「壳持 minter 不构成 RPC 对端」的既有论证同构,待 B 路实施定稿):中继 = minter 同源回落 ✅;Electron = IPC bridge(首段正解)✅;网关 = 壳服务面 minter 端点(同源回落的一般化)✅——静态渠道任意性(§1/B-1)使静态域不可预知,实践 = allow `*`,可接受性论证:minter 凭证为显式携带(refresh 在请求体),非 ambient authority(cookie),CSRF 面不成立(WS 不受 CORS 检查故 v0 未碰此面)。minter 端点 = 壳↔页面的服务面(壳作为 web 服务的本分,与登录页同级),不在 client↔backend 数据面,非 B-4 管辖——壳持 minter 不构成「成为 RPC 对端」违约。产物对铸造方零先验(§0 backend 对客户端零先验的镜像)。
- **产物零身份语义**:id/会话/租户/身份体系全在壳侧(用户面 URL + identify 业务面——§2a lookup/spawn/dial 同域);产物只持「可拨连接点 + 不透明凭证」。用户面(宿主路由/id 体系/登录)完全自由;公共参数名是互操作性本质,不可私有化。**频度论证**:token 分钟级过期 → 值携带原语(minter 循环);backend 地址实例级低频变化 → 重组装(reload,壳重新 identify+注入)覆盖,不设 resolver 原语。
- **标注**:refresh 凭证前端持有(hash/sessionStorage)有 XSS 面(企业内网/中心化可接受,公网暴露须评估);携带走 query 的部署须短 TTL(access log 暴露),日志敏感部署选中继+cookie 或 CONNECT payload。B 路生效时中继形态签名按两维判定(P-014 更新):**地址维由 WS URL 直接观测**(同源单 WS——marker `window.__separateIdeRewrite` 已随 host 改写机制退役,不再存在「置值/判空」语义;地址正确性的证据 = WS 拨向壳域这一行为本身);携带维由探针直接观测 WS query(`authToken`;与 `__from__` 信号并存观测,两者语义正交:信号 = 路由,凭证 = 信任)。携带通道可行性注意:query(在产先例已证)之外,socket.io CONNECT auth payload 的携带机制件改写是连接调用参数级改写(深于 transports 默认配置字符串替换一级),实证时须先验证改写点存在。携带通道长度约束:WS upgrade query 在握手头内,受代理/服务器头大小限制(常见 4-8KB)——长 token(JWT 带 claims)部署应选 CONNECT auth payload(应用层载荷,无头长度限制)。
- **待裁定**:验证器族演进(backend 迭代、frontend 恒定)× §1「同构建配对」的兼容定义——**配对维度已裁定锁 buildId(2026-12-07,§1a:backend 任何演进 = 重铸配对整体,frontend 同构建重发;锁接口版本免发 frontend 方案弃)**;仍待裁定的残余:验证器族演进是否需要 frontend 参与语义(若需要即触发 §8「破产边界」发新 frontend,若不需要则锁 buildId 下 backend 单侧重铸即可)。

## 9. 边缘会话契约(全形态硬约束;P-018 裁定,迁移余量见节末)

部署拓扑由两条裁定收口,适用于**全部宿主形态**(web 网关 / Electron / 第三形态宿主 / 一致性探针 as-run 一视同仁):

1. **backend 必须由边缘启动**——backend 进程恒为 installable 启动器(`packages/launcher`)的子进程,只监听内部监听位(`--socket-path`,§1a;UDS / 命名管道,pid 作用域于系统临时目录),不绑任何 TCP 端口。**不存在裸 TCP backend 的合法形态**。
2. **一个边缘 = 一个用户会话**——边缘是该会话的唯一凭证持有者与唯一入口,backend 是它的私有实现。

两条合起来 = **通往 backend 的通路唯一 = 边缘**。纵深防御需要第二条路,此处没有第二条路;故 backend 侧不承担身份判据职责(不是「冗余但保险」,是纯重复)。本条先于其实现落地入协议,因为它是 §8 判据族与 §3-C2 判据位的定位前提。

- **会话边界**:一个边缘实例服务且仅服务一个主体。凡通过该边缘的请求(HTTP 与 WS 同权),一律是该主体的请求;其背后的 backend(一个数据目录、一个工作区)也只属于这一个会话。边缘持单一凭证(`server.yaml` 的 `auth.token`),无凭证列表——撤换个别主体 = 全量轮转。
- **通路唯一**:由裁定 1+2 推出——backend 不绑 TCP 且只由本会话的边缘 spawn,故不存在绕过边缘的第二条路(§1a 内部监听位是唯一监听形态)。
- **凭证只在壳侧平面**:边缘的鉴权面只认 `Authorization: Bearer`;浏览器 `new WebSocket()` 物理上无法设置请求头(§2-B3),故**武装状态下浏览器永不直连边缘**——客户端与边缘之间恒有一个能设头的壳(relay / 网关 / 桌面主进程)。凭证由该壳持有并向边缘注入;壳把浏览器侧携带的凭证「代转」成头不构成合法形态(壳能转即能持)。**推论**:§8 的递送层与携带层无合法形态可挂,产物前端恒持零凭证——凭证不进 URL、不进历史、不进日志。
- **多用户 = 多边缘**:壳若服务多个主体,须为每个主体路由到各自的边缘(各自的数据目录与工作区),并由壳自身完成用户登录。**壳持单一凭证服务多主体 = 全体同一主体,不是鉴权**。壳即登录边界(参照形态:code-server 的一实例一用户 + 前置反代登录)。
- **壳装配面**:壳的 upstream 恒为边缘;壳不 spawn backend、不直拨裸 TCP backend(§2 P-018 段)。壳 spawn 的是**边缘**(launcher),装配输入 = pair.json 的 `launcher` 块(§1a schemaVersion 3;`backends[].launch` 已退役为 launcher 内部面)。
- **判据归属**:鉴权判据 = 壳侧平面(边缘)。§8 判据层族(JWKS / introspection 等)的落点是边缘,不是 artifact。

**探针证据分级(契约的一部分)**:网关 / Electron 探针 = **拓扑合规证据**(驱动真壳 + 真边缘);backend 契约探针 = **产物级证据**(裸 backend as-run——§9 裁定 1 下无合法部署形态;诚实标注 = 文件头 ⚠ 段 / 启动横幅 / AGENTS.md 绿线行)。**每个探针头注的 `AS-RUN` 段是其 as-run 拓扑的唯一权威描述**,本文档与 AGENTS.md 只引用、不复述。

**迁移余量(P-018 声明,非本裁定的一部分)**:本条为全形态硬约束,对既有实现构成四处未闭合面——四处均已收口,逐项的裁定与落地记录移入**附录 A**(非 normative),此处只留索引:

| 余量 | 裁定 | 状态 |
| --- | --- | --- |
| ① 装配契约缺口 | 清单跟着交付物走 + `launcher` 块为壳的唯一装配输入 + `backend.launch` 退役 | 已裁(A),落地 §1a |
| ② 三形态宿主 | 宿主改为边缘消费者(每台机器一个边缘) | 已落地 2026-12-14 |
| ③ `machine-c` + artifact 内判据位 | 退役:判据不属产物(P-019) | 已裁,接口级撤回 |
| ④ 探针面 | 重定 as-run;backend 契约探针保留产物级直测 | 已裁(a);Electron 侧已收口 |

> **demo 清单的字段语义(非 normative,随 Action electron-config-line Part A 落地)**:demo 清单(`examples/backends.json`,冻结)的 `name` 是**纯标签**(菜单行/切换句柄/日志 tag;web 派生地用作路由段);`host:port+pathname` 是**地址 = 身份**;部署者侧的目录键由地址**规则生成**(`id = slug(host)-port[-slug(pathname)]`,仅部署者消费,不上 wire)。`prefix` 是该冻结文件里的 legacy 写法,读者以 `entry.name ?? entry.prefix` 兼容。

> **壳侧机器清单的两份文件(非 normative,随同 Action Part B 落地;首运行播种与「Reset to defaults」均已移除 2026-12-16——机器清单 100% 用户所有,无随包默认)**:冻结的 demo 拓扑声明(仓里 `examples/backends.json`,永远只读,部署者与 demo 壳经 env 共读)→ 运行时权威 `userData/backends.json`(缺文件 = 首运行空态 → onboarding,boot 永不代写;仅用户动作写:表单窗的 add/edit/remove 与手改热加载,同一原子写纪律)。壳配置里的 `token` 是**客户端视图**——每台边缘的凭证仍是其 `server.yaml` 的 `auth.token`(上文「边缘持单一凭证」),壳这份只是本机抄送,抄错照样 401,不构成新的凭证面。

## 10. 宿主外观声明(非 normative)

> 本节描述**宿主与产物之间的页面内声明**,不进 wire、不构成传输协议面:它没有请求/响应、没有鉴权、没有生命周期协商。写成章节是因为它是「宿主声明、产物适配」这一族的一员(ctxmenu / windows / menubar 已在前),全族共用同一个通道与同一套纪律。

> **本族的边界**:同通道还承载一个 `title` 声明(宿主按窗口报机器名),但它只被 §10.1 的顶栏面读取,
> 而 §10.1 那两件都是**产物自带、非声明式**的决定 —— 所以 `title` 记在 §10.1,不记在这里,别把它当本族成员来找 adapter。

**通道** = `window.__theiaHostCapabilities`——宿主在每次导航的 document start 注入(与 `ctxmenu='v1'` / `windows='single'` 同处),产物每次调用时重读,永不 latch。未声明的宿主 = stock 行为。本族新增:

```js
// 宿主片段(每次导航 document start 跑一次;运行期重跑同一片段亦合法)
var caps = window.__theiaHostCapabilities = Object.assign(window.__theiaHostCapabilities || {}, {
  appearance: { version: 1, prefs: {
      'workbench.colorTheme': 'hc-theia-light',   // id,不是 label
      'editor.fontSize': 20,
      'editor.fontFamily': 'Menlo, monospace',
      'workbench.fontAliasing': 'antialiased',    // VS Code 同名;产物自注册 schema 并自任消费者(见下)
      'workbench.fontFamily': 'Menlo, monospace'   // VS Code 同名(UI 字体;编辑器仍归 editor.fontFamily)
  }},
  updateAppearance(prefs) {
    var c = window.__theiaHostCapabilities;
    if (c.__handleAppearance) { c.__handleAppearance(prefs); return; }   // 产物已就绪
    c.appearance = c.appearance || { version: 1 };                       // 就绪前的兜底
    c.appearance.prefs = Object.assign(c.appearance.prefs || {}, prefs);
  }
});
caps.updateAppearance(caps.appearance.prefs);
```

两分支编码两个相位:产物把 `__handleAppearance` 装在自己模块的 `initialize` 里(早于宿主任何运行期调用),此后每次重跑片段都是**直写**;只有它装之前的调用走 `appearance.prefs` 兜底,由产物的 `onStart` 读回。因此**同一个片段在任意时刻重跑都正确**——这既是运行期改外观的机制,也是宿主的就绪探针(`typeof __handleAppearance === 'function'`,无需轮询)。产物侧实现 = `packages/access/src/browser/host/host-appearance.ts`。

**语义**(产物承诺的部分):

- **落点 = Session scope**:内存、最窄(压过 settings.json)、**永不写盘**。这是「加载时用这套」而不是「记住这套」——用户的 `settings.json` 不被改写。1.76 自己从不写这个 scope(`--session-preference` 在该版本线未接线),它是 Theia 为这种用途预留、却空着的钩子。**唯二例外 = 两个 UI 键**(theia 1.76 都没有):`workbench.fontAliasing` 与 `workbench.fontFamily`(均 VS Code 同名)。产物为两者**自注册 schema**(PreferenceContribution——设置界面认识它们、补全、不报 unknown;用户可在 settings.json 里自持)并**自任唯一消费者**——`<body>` 上的内联 CSS:前者一条 `-webkit-font-smoothing`(属性继承,整个 workbench 生效;图标字体另有直书规则,不受影响),后者覆盖 theia 自己的 UI 字体变量 **`--theia-ui-font-family`**(theia 把它定义在 body 的平台类 `.mac` 上、UI 各处消费——body 内联覆盖即赢;编辑器仍归 `editor.fontFamily`)。声明仍写 **Session scope、与其它三键同模型**;解析值一旦变化——宿主写入 / 用户在设置界面改它(`evictSessionOverride` 随之让用户的值接管)/ 手改 settings.json——经 `onPreferenceChanged` 即时落 CSS。fontAliasing 的 `'default'`(= schema 默认)与 fontFamily 的空串 = 移除覆盖(平台默认栈);解析值出枚举/带控制字符(手改越界)记错误日志并按默认处理,任意字符串不进 CSS。已知简化:theia 的**副窗**保持 stock UI 字体(平台类自己加,覆盖在主 body 上)。
- **增量**:只改 `prefs` 里列出的键;`null` = 清除该键(回落 settings.json 的值);同值写入被 diff 吃掉 → 幂等、无事件风暴。**无独立 clear API**。主题的**视觉落地**随 Theia stock 的 `setCurrentTheme`:user 值是未注册 id 时为静默 no-op(可见主题保持不变;裁定 B,2026-12-17——launcher 的 demo 外观种子值只在装了该主题插件的部署上可解析,产物不为此加判据)。
- **所有权**:宿主拥有状态,页面是投影。用户在 IDE 里改外观 → 写持久 scope → Theia 的 `evictSessionOverride` 清掉该键的 session 值,会话值随之让位;宿主下次导航重新声明即可。不做双向同步(那需要页面→宿主的回执通道,本节不引入)。
- **校验本地且 loud,永不 fatal**:白名单五键;主题必须**命中已注册 id**(`getTheme()` 对未知 id 静默回落默认主题,label 会「看起来生效、实际没换」);fontSize 为 6..72 整数;两处 fontFamily ≤200 字符且无控制字符(workbench.fontFamily 允许空串 = 回平台默认栈);fontAliasing ∈ `default`/`none`/`antialiased`/`subpixel-antialiased`(VS Code 同值域——CSS 消费者不收任意字符串)。被拒的键记错误日志并跳过,其余键照常生效。前端没有「拒绝启动」这一动作,故外观面不阻断启动。
- **版本**:`version !== 1` → 整块忽略(不清空既有值),给前向兼容留位置。

**两处实测教训**(写在这里是因为它们决定了实现形状,而非实现细节):

1. `preferences.ready` 不能在 `initialize` 里 `await`:它要等 `initializeProviders()` 走完所有 scope,而 User provider 的首次读(`user-storage:/user/settings.json`)依赖 app 已越过 `initialize`——在 `initialize` 里等它 = 等自己,provider 表停在 `[Default, User]`、`isReady` 恒 false、shell 永不 attach。
2. 主题切换**不能只靠偏好变更事件**:`ThemeService` 在自己的 `ready` 续体里读一次 `workbench.colorTheme`,之后才注册 `onPreferencesChanged`。先切主题后落库 = 被那个续体的 `validateActiveTheme()` 判成「配置的主题还是 light」而**回滚**;先落库后切 = 依赖监听器已存在。实测同一份代码一次过、下一次不过。故实现顺序钉死为**先写 store、再 `setCurrentTheme(id, persist: false)`**——同一调用 ThemeService 自己也用,`persist: false` 保证零写盘。

**证据**:网关探针 G11.1-G11.6(声明落地且同文档不重载 / 运行期改主题 / `null` 增量清除 / label 被 loud 拒绝 / 不泄漏给同机第二个 client / 未知版本整块忽略)+ Electron 探针 G2.20(桌面宿主的 `dom-ready` 注入真的落到渲染面)。web 宿主不声明该能力(示范级 known simplification:它的外观由部署者的 `server.yaml`/settings 决定)。

**windowDrag 声明**(同族,2026-12-16):宿主声明 `windowDrag: 'v1'` = 宿主窗**无原生标题栏**(Electron `titleBarStyle: 'hiddenInset'` 一类)。macOS 隐藏标题栏下唯一的拖动机制是页面内容里的 `-webkit-app-region: drag`(Electron `titleBarOverlay` 在 macOS 只暴露 CSS env 变量,不提供拖动),而产物页正是 web 内容。Theia stock 自己也预期这个分工:`bundle.css` 给 `.quick-input-widget` 备了 `no-drag` 退场、却从不自己加 drag——**拖动面归宿主声明,交互件退场归产物**。语义:

- **拖什么**:shell 的 top panel(经类型化 API `app.shell.topPanel` 取,不是 CSS 选择器;menubar 宿主形态下它就是工作台上沿那根空的主题化标题条);若该宿主未声明 menubar,面板内的 DOM 菜单条由子代选择器退场。
- **未声明 = stock**:web / gpui 不声明(该属性在浏览器惰性、wry 根本不实现)——页面零改动。
- **读一次,onStart**:窗的标题栏形态不是运行期状态(与 ctxmenu / menubar 的每次重读不同);宿主变更 = 新文档,声明随每次导航都到。
- **宿主只声明、不注入**:选择器 / 节点知识归产物。宿主侧注入 CSS 曾是过渡形态(零 buildId 成本的快捷道),2026-12-16 收编为能力面时退役——Electron 探针 G2.23 同时断言产物样式在场与宿主样式**不在场**。

实现 = `packages/access/src/browser/host/host-window-drag.ts`。证据 = Electron 探针 G2.23(声明在场 + top panel 计算样式 = drag + 宿主注入退役)+ 网关探针 G11.7(未声明 = stock)。

**IPC 传输声明**(同族,2026-12-16,owner 裁定「theia 的 websocket 改成 electron 的 ipc」):宿主声明 `window.__theiaHostTransport = {version: 1, open, send, close, onData, onClosed}` = 给产物的 socket.io 拨号提供一条**字节双工管道**。与上面各能力不同族谱系的一处硬差异:**载体必须是先于页面脚本的 preload contextBridge**(消费点 = ConnectionSource 的 rebind,首帧即到;`__theiaHostCapabilities` 的 document-start 注入够用是因为消费晚于它)——因此它是与 capabilities **并列的第二个通道**,刻意不合并:一个是声明面,一个是管道面(是否统一留给宿主声明面的后续演进)。

- **open(url)**:url = 完整 socket.io 握手 URL(引擎路径 / 命名空间 / EIO 参数 / `__from__` 页面信号全在 query)。宿主**不解析、不重写 query**,只透传;宿主主进程向边缘发起真 WS 握手,并在头改写处注入 `Authorization: Bearer`——**凭证恒归宿主,渲染侧零凭证**(与 TCP 形态同纪律)。
- **send / close / onData / onClosed**:双向**逐字节**搬运,close 任一侧可发。宿主不解析字节——字节流的语义归 socket.io / EIO 栈,那是产物 stock 代码。
- **未声明 = stock TCP WS**(网关 / web / gpui 形态一律走这条);`version !== 1` → 整块忽略、回落 stock(同家族版本纪律)。
- **wire 零变**:边缘与 backend 看到的连接与 TCP 形态一致;`__from__` 信号照常出现在握手 query(它不是 IPC 平面的身份机制——结构身份 = sender webContents,宿主侧自知——但携带义务不变,两种形态同源)。
- 产物消费点 = `packages/access/src/browser/transport/ipc-connection-source.ts`(engine.io transport 替换:只换最底层「socket」,协议栈零行改动);宿主参照 = electron `theia-preload.js`(声明)+ `src/main/theia/ipc-transport.ts`(字节中继 + 头改写)。
- 证据 = Electron 探针 G2.24(双工通道开/关 + 字节对账 + 产物全程零 TCP ws 升级)+ G2.10 重写(页面自身网络栈零 WS = 零旁路)。

### 10.1 不属于本族的两个布局面(产物自带,无条件)

> 记在这里是为了**不让人来找 capability 键**:下面两件是产物侧的布局决定,与宿主无关,web / electron / gpui 三形态行为一致,未声明 = 也是这个样子(不是「未声明 = stock」)。

- **Explorer 的 Outline 分区**:`@theia/outline-view` 的 stock contribution 要求 `area: 'right'`,于是右栏一直挂着一个没人打开过的文件的 outline。产物把 outline 挂进 Explorer 的 `ViewContainer`(与 stock 的 OPEN EDITORS 同一组合方式:`order: 2 / canHide / initiallyCollapsed`),并让 `outlineView:toggle` 改为**展开该分区**(`ViewContainer.revealWidget`)而非重新 dock。实现 = `packages/access/src/browser/host/explorer-outline.ts`(两个 rebind,目标都是单绑定的具体类)。升级注意:旧布局会把 outline 还原到右栏(一次性,见该文件头注)。
- **顶栏居中标题**:无边框窗口(`titleBarStyle: 'hiddenInset'`)的 top strip 原本只有 logo 占位(菜单已交给宿主原生菜单)。产物补一个居中标题,文本 = `WindowTitleService.title`(`window.title` 模板 = 当前编辑器 + 脏标记 + 根名);中间被占用时(保留 DOM 菜单栏的 stock 形态)改为行内跟随左侧内容。实现 = `packages/access/src/browser/host/title-bar.ts`。窗口按钮不归此面(macOS 红绿灯照旧),拖拽面归 §10 的 `windowDrag`。
  - **机器名怎么进标题(唯一一处读声明的输入)**:宿主按窗口声明 `title: { version: 1, label: 'machine-a' }`(`label` = 纯标签,不带地址),产物用一个**独立模板偏好** `window.titleMachineName` 把标签并进标题,默认 `${title}${separator}${machineName}`(`${title}` = `window.title` 已合成的结果,`${separator}` = `window.titleSeparator`,默认机器名在**后**)。规矩三条:未声明 → 模板整段不跑(标题与 stock 逐字相同);`window.titleMachineName: ''` → 关掉;模板里的未知 `${…}` 原样保留(与 stock `window.title` 同语义)。`machineName` 同时作为真 part 发布,用户可直接写进 `window.title`(此时本阶段检测到已含标签即不再叠加)。不改 `window.title` 的默认值——那个默认在 @theia/core 的 schema 里、由 backend 合并,"最后 set 者赢"= 顺序依赖;自有 key 的 schema 默认值对存量 home 立即生效。


## 附录 A:§9 迁移余量的落地记录(非 normative)

> 本附录是 §9「迁移余量」四处未闭合面的逐项记录,按落地时间排列:每项的裁定、落地面、证据与 gate 面沿革。写在这里是因为 §9 本身是**契约**(读者只需知道裁定与索引),而这些是**变更记录**——它们是 P-018/P-019 的落地史,不构成新的承诺面。

**§9 的四处迁移余量(P-018 声明,非该裁定的一部分)**:逐项裁定与落地记录如下——

- **① 装配契约缺口(已裁:A,落地在 §1a)**:裁定 = 清单跟着交付物走 + `launcher` 块成为壳的唯一装配输入 + `backend.launch` 退役。**残余子项已收口**:buildId 派生面裁为三件(`lib/` 两半 + launcher `bin/`),落地 = `pack-dist` 的 computeBuildId + §1a「锁 buildId」段。
- **② 三形态宿主(已落地,2026-12-14)**:`examples/backend` 现在启动的是**边缘**——逐机解包安装 tar、写边缘 `server.yaml`(token + prefix)、spawn `bin/theia-remote-server`,并把每机凭证发布到注册文件(§9 裁定 2 的 demo 形态);`examples/web` 的 mapping 只剩**一种**路由形态(边缘,旧的 `backend` 直拨形态随裁定退役),boot 时逐边缘 brand 对账;`packages/electron` 与 `examples/gpui-webview` 各担 token 注入 + brand 对账两件消费者义务(前者 boot 不匹配 = 拒绝启动,后者按端口查表换凭证)。**证据**:网关探针 32 gate 全绿,as-run 已改为「每台机器一个边缘」(探针自己扮演部署者);**Electron 侧已收口(2026-12-14)**:探针 32 gate 全绿,as-run 同为「每台机器一个边缘」(探针扮演部署者:逐机解包安装 tar + 写 token 与一台故意错 buildId 的边缘 + 退避重启),宿主的消费者义务由 E1-E5 观测(裸 HTTP 401 / boot brand 拒绝 / 切换新会话 / 切换 brand 拒绝 / sidebar 属宿主 chrome);**gpui 侧仍是待验面**(依赖只在 macOS 目标下声明,未跑探针)。
- **③ `machine-c` + artifact 内判据位(已裁:退役,2026-12-14 → P-019)**:裁定 = **退役**,接口级撤回(非重构)。判据不止「与边缘重复」——它是**包的身份错位**:`packages/access` 是传输机制件,判据不属本包。落地面:①`packages/access` 只剩「unbind stock 三个 WS 验证器(拓扑使能,不 bind)」+「`ConnectionSource` 只追加 `__from__`」,包描述与 AGENTS.md 布局条目写明「判据不属本包」为 north star;②接口级撤回见 §7(P-019 退役接口);③§3-C2 改为「判据位恒空置,空置即契约」;④§8 全节降为历史设计;⑤`machine-c` 的**判据武装配置**(env `THEIA_REMOTE_AUTH`)从 demo 与三个探针移除——机器名本身作为普通机器留在 demo 清单(`examples/backends.json` 五台同形 a–e,6023b8d 统一),Electron 探针仍用 `machine-c` 做故意错 buildId 的拒绝面靶子;⑥**失败域消除**是本次退役的独立收益:递送层曾是 preload 模块的顶层副作用,而生成器 `preload()` 是单个 try/catch——可选武装层抛错即静默打死强制的 `__from__` 机制(详见 P-019 修订史条)。
- **④ 探针面(已裁:(a),2026-12-14)**:网关探针 32 gate 已按裁定重定 as-run(每台机器 = 边缘;G3.1/G5 的进程对账改按本探针自己的边缘目录 + 机器 workspace 匹配,G4.5 用 selective-3 插件面保持观测窗口)——全绿,且是**拓扑合规证据**(它驱动真壳 + 真边缘)。backend 契约探针(7 gate,cell D 随 ③ 一并消失)**裁为 (a) 产物级直测**:它测的是**产物自身**的属性(webview vhost / REST 面 / 交付 tar 布局),而探针是**测量装置**而非部署——装置可以把产物按在任何部署者到不了的状态,只要观测面诚实。诚实 = 三处硬标注(文件头 ⚠ 段 / 启动横幅 / AGENTS.md 绿线行),并显式把「§9 合规证据」指到网关与 Electron 探针。理由:改经边缘会把观测点糊掉(「tar 形态的 backend 从 `lib/webview` 服务 index.html」会退化为「边缘转发了一个 200」,分不清是产物在服务还是边缘在服务)。**Electron 探针不在 (a) 的豁免内**(裁定原文:它的 as-run 曾是外置裸 backend,而宿主已改为边缘消费者——注入 Bearer + boot brand 对账,对着裸 backend 跑则注入空转、brand warn 放行,gate 会全绿而新职责零覆盖 = 假绿;故状态是**待修**,不是待裁)。**已收口(2026-12-14)**:探针按同一部署者形态重铸(as-run = 每台机器一个 launcher 边缘,32 gate 全绿;G2.4d 落地后 33→ 见附录),新职责成为 E1-E5 可观测面;重铸同时逼出一条**产品缺陷**:boot brand 拒绝原先用裸 `process.exit(1)`,而 Electron 的退出是**调度**而非同步——排队的 boot 链仍跑到 bind :7777 + 加载 IDE,「拒绝发生在监听前」是假命题(由 E2 逐字捕获),现改为「拒绝即停代码」(park 在永不 settle 的 promise + macrotask 退出)。

绿线连带:本条自身不改变任何探针观测面(纯契约声明、零实现改动);迁移落地时 gate 面同步增减与重定——现役 = backend 契约 **7** + 网关 **33** + Electron **60**(= 100;网关 25→31 见 §10 的 G11.1-G11.6,→33 见 G2.4d + G9.6;Electron 25→32 见 ④ 的 E1-E5 收口与 §10 的 G2.20,→46 见 P-020 的 vhost 栈重定,→52 见 G5/G7/G6 字段层·配置归属·onboarding 三段收口与 E6/E7 多窗面,→55 见 E8-E10(W5 新窗与外链裁决,§6a),→56 见 G2.1a(侧栏宽度 >100px 的布局断言,2026-12-18:此前三探针只断内容,侧栏塌成 0 只会表现为「树不见了」),→58 见 G2.25/G2.26(REST 两面:下载真发 200 + 上传落盘——G2.15 的「不是 404」曾放过恒 403 的 cookie 坑,打包版实测才暴露),→60 见 G2.27/G2.28(SCM 仓库发现 + TS 诊断:两条此前零 gate 的插件面;**探针插件集 3 → 7**——原 selective-3 里既没有 `vscode.git` 也没有 TS 语言特性,gate 的 subject 没装就不算 gate,首跑两条齐红而 demo(97 插件)是好的);**2026-12-17 订正**:此处原写「7 + 31 + 32 = 70」,是 P-018 落地当时的时点值,已随上述各段落地上调);P-019 使 backend 契约 10→7、网关 27→25。**探针证据分级**:网关 / Electron 探针 = 拓扑合规证据(驱动真壳 + 真边缘);backend 契约探针 = **产物级证据**(裸 backend as-run,§9 裁定 1 下无合法部署形态)。

> 说明:上述各条的 gate 数量是**该条落地时的时点值**;现役计数见文档头「计数口径」行与 §4 绿线段。
