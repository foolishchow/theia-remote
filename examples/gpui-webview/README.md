# gpui-webview demo — 网关形态的 Rust/GPUI 桌面变体(第三壳形态)

协议 §2 网关形态的**宿主正交实证**:同一个「1 frontend server + n backend
service」进程拓扑,这次由 **Rust + GPUI + wry** 宿主承载——证明协议不被任何
宿主技术绑定(P-012a:宿主技术 Electron/Tauri/Wails/**GPUI+wry** 系与协议正交)。

与 `packages/electron` 构成**宿主对照**:两者都是桌面宿主,核心差别是宿主技术
(JS/Electron vs Rust/GPUI)——同一 buildId 的产物对被两者消费,壳层差异零回写
产物对(P-012d 产物对宿主无关)。electron 保持**桌面单会话**形态;本 demo 在纯
relay 宿主之上多一层原生 GPUI **backend 切换侧栏**(串行切换,见下)——网关
拓扑的桌面宿主变体。

```text
边缘(独立进程,先起,与 host 无亲子关系;每台机器一个 launcher 边缘):
    node examples/backend/src/host.mjs             # 权威边缘启动器(3001-3005)

gpui host(×1,后起,Rust relay + GPUI 窗口):
    cargo run -p gpui-webview-host                      # 纯 relay:连接,从不 spawn
```

- **host 是纯 relay 层**:Rust relay 服务 frontend 静态(B-1)+ WS 字节透传
  中继(T-2)+ 资产面反代(B-5),全部转发到外部 backend。**不管 backend 生死**
  ——spawn/重启/预热全是部署侧的事,不进本进程。
- **边缘独立启动**(§9 裁定 1):`examples/backend`(权威启动器 `src/host.mjs`,五台
  machine-a…e,每台一个 launcher 边缘,其 backend 是边缘的私有子进程)。本 demo
  默认连 machine-a(:3001;`THEIA_REMOTE_BACKEND_PORT` 定初值,之后由侧栏运行时
  切换,目标表 = `host.rs` 的 `BACKENDS` 常量);每机数据持久隔离(见 `examples/backend/README.md`):默认
  `examples/backend/.unpacked/<prefix>/{config,workspace}`(`THEIA_REMOTE_DATA_DIR`
  可改)。
- **token 面**(§9 裁定 2):本壳按**端口查表**从边缘启动器的注册文件
  (`examples/backends.json`;env `THEIA_REMOTE_BACKENDS_FILE` 可覆盖)取当前边缘的
  Bearer,注入到两个平面——HTTP 反代用 reqwest header,WS 升级用**原始头部重写**
  (丢浏览器带来的 `authorization`,在结束空行前插入我们那把),与 T-2 的字节透明
  其余部分不冲突。切换侧栏换端口 → 自动换到该机的凭证(表是按端口查的)。
- **backend 切换侧栏**(原生 GPUI,窗口左列):列出 demo 拓扑 machine-a…e,
  点击即切换 relay 目标 + 重载页面。切换语义 = **会话切换(串行独占)**:WS 管道是
  upgrade 时逐连接建到当时目标,已建管道保留旧流,页面重载关掉旧会话;新连接
  (WS upgrade + B-5 HTTP miss)全部跟新目标——B-1/B-5/T-2 机制零改动,换的只是
  backend 地址占位(「connect, never spawn」:切换不碰 backend 生死)。与 web
  形态的前缀亲和(**并发**多 backend)构成同拓扑的两种宿主语义。
- **WS 中继 = 裸 TCP 字节透传**(T-2 的关键):webview 的 upgrade 请求字节原样
  转发 backend,backend 的 101(含选定的 subprotocol/extensions)原样回传,之后
  纯字节 pipe。**不能用高层 WS 库两边终止**——subprotocol 协商会在转发时错乱,
  backend 400(spike 实证;TS 版 web/electron 同为裸字节透传)。
- **装配消费壳的瘦身面**(`dist/` = pair.json + frontend.tgz,`scripts/
  copy-dist.mjs` 从产物源拷来并解包 frontend 到 `dist/.unpacked/frontend/`
  ——marker 按 pair.json 的 tar sha 刷新,重铸 tar 自动重解——部署单元(旧编号
  `§2.6`))。§9 裁定 1 下壳永不跑 backend,故**不消费 backend 半**:backend
  tar / install tar 留在产物源(`packages/theia/dist`),那是部署者的面。完整
  装配校验(byte 级 sha 重算)为后续项。

## 跑

```sh
# 前置:Rust 工具链(cargo);Linux 需 WebKitGTK(libwebkit2gtk-4.1-dev)
node examples/gpui-webview/scripts/copy-dist.mjs    # 产物对 → 本 example dist/
node examples/backend/src/host.mjs &           # 起 backend(先起)
cd examples/gpui-webview && cargo run               # 起 gpui relay host
# → GPUI 窗口打开,webview 加载 http://localhost:7888/ 渲染 Theia
```

**注意**:
- **顺序**:backend 先起(host 纯 relay,不 spawn);Linux 起在 X11/XWayland
  (WebKitGTK 只嵌入 X11 窗口;headless 用 xvfb)。
- 用 `localhost` 名访问(B-5/P-012c:webview 的 vhost 子域只在 localhost 名下可解析)。
- **代理环境**:dev 机系统代理(clash 等)的 bypass 表通常不含 `*.localhost` 多级子域,
  会拦下 vhost iframe 请求(WKWebView 跟随系统代理;wry 0.57 的 `ProxyConfig` 只能换
  代理、不能去掉)。本仓 backend 由 `examples/backend` host.mjs 启动时统一设
  `THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}}`(Theia 同源 webview 模式):iframe 落在
  页面同源(裸 `localhost`,任何代理的默认豁免内),后端 vhost 正则变 match-any-Host,
  relay 重设 Host 也不再阻塞 webview——零系统配置。
- 全 crates.io 发布版依赖(`gpui 0.3.0` / `gpui-kit 0.13.0` / `gpui-webview
  0.13.0` / `wry 0.57.3`)——**无需对 zed git rev**(早期「要对 zed rev」的担忧不成立,
  gpui 已发布到 crates.io)。
- **macOS 方向键闸门**(`src/key_gate.rs`,默认启用):「child WKWebView + 宿主
  content view 实现 NSTextInputClient」的 bug 族(tauri#10194)会令方向键不走页面
  keydown,而是经宿主 inputContext 翻译成 `insertText:`(U+F700–F703 /
  U+001C–001F)回灌页面——Monaco 信任 input 事件,乱码进数据模型(terminal 的
  xterm.js 忽略之,故只有 editor 乱码)。本仓的宿主闸门 = iasci 在 tao 侧验证过的
  workaround 移植:swizzle **实际运行的那个 GPUIView 类**的 `keyDown:`(丢弃回流)
  与 `performKeyEquivalent:`(DECLINE 放行;乱码主通道是后者——gpui 对无 key_char
  的键强制走 `[inputContext handleEvent:]`)。实例驱动安装(从活 WKWebView 沿
  superview 爬真类)因为 gpui-pre-macos 与 gpui-fast-macos 各注册了一个同名
  `GPUIView` 类,按名查找不可靠。对照实验:`THEIA_GPUI_KEY_GATE=0` 关闸;
  `THEIA_GPUI_KEY_GATE_LOG` 打印每个键的闸门决策。

## 看什么

| 现象 | 说明 |
|---|---|
| **GPUI 窗口里渲染完整 Theia** | Rust relay 服务前端 + WS/HTTP 透传 backend;Theia workbench 启动 |
| **右键 = 原生 NSMenu** | workbench 各处右键(树/编辑器/tab 栏/Monaco)弹**原生 macOS 菜单**替代 HTML 菜单:Theia 菜单模型经 wry ipc 串行化(label/enabled/toggled/key/children + 索引路径),宿主 `menu_bridge.rs` 弹 NSMenu,**命令执行留在页面**(选择按索引路径回报,页面沿并行 runnable 树执行——闭包不出页,与 Electron 形态的 template-over-IPC 不同)。检测 per-render 双条件(宿主声明 `__theiaHostCapabilities.ctxmenu='v1'` + `window.ipc` 在),**同一产物**在 web/electron 宿主自动回落 HTML 菜单;`[menu]` 日志行记录每次弹出与选择 |
| **workspace 切换原地发生** | 宿主在 document start 声明 `__theiaHostCapabilities.windows='single'`(host.rs `WINDOW_CAPABILITY_JS`,每次导航重注入):产物内的宿主窗服务(access 的 `host/host-window-service.ts`,rebind `DefaultWindowService`)每次调用时读到声明,把 open 族(Open Workspace from File / Open Recent / File > New Window)全部**原地重渲染**(fragment + reload),根本不尝试 `window.open`(在本宿主 = 构造性拒绝的静默 no-op)。未声明的宿主(web/electron)保持 stock 行为,但产物把 stock 的开窗探测改**可判定**:stock 用 `'noopener'` 开窗并丢弃返回值——该特性使返回值**恒 null**(开了窗也返回 null,实测 headless Chrome 手势缺失下开了真弹窗仍返回 null)——产物去掉 `'noopener'` 拿真实判决(开窗成功即手工 `w.opener = null` 切断,与 noopener 等价),被拒(null:弹窗拦截器/无新窗 handler 的 webview)才 throw → 复活 WorkspaceService 自带的 "browser has blocked the new window" reloadWindow 兜底原地切 |
| **外观由宿主声明** | 宿主在 document start 声明 `__theiaHostCapabilities.appearance`(host.rs `APPEARANCE_CAPABILITY_JS`,每次导航重注入;与 `windows='single'` 同一通道):产物把它当 **Session scope 偏好**(内存、压过 settings.json、永不写盘)应用——本 demo 声明 `editor.fontSize=15` 并声明主题,于是同一份产物在 gpui 宿主里字号由宿主定、在 web 宿主里保持 stock。运行期改外观 = 重跑同一片段(`evaluate_script`,wry 侧 fire-and-forget;就绪探针 = `typeof __handleAppearance === 'function'`)。校验与拒绝语义见协议 §10 |
| **左侧原生 GPUI 侧栏 + webview 并存** | 本 demo 首个 GPUI 渲染的 chrome:GPUI 像素与 OS 合成的 webview 真正共存(composition surface 把 WKWebView 摆到 webview 元素的 flex 余量位置) |
| **点击侧栏切换 backend** | machine-a ↔ … ↔ machine-e 轮转(五台,`examples/backend` config):页面重载,重连落在新 backend(各自独立 workspace/config——文件树和状态可见地不同);relay 机制层零改动 |
| **宿主正交** | 同一产物对被 web(TS/Node)、electron(JS/Electron)、gpui(Rust/GPUI)三种宿主消费,产物零改动 |
| 菜单 / activity bar / 编辑器 | Theia 连上 backend 后完整渲染;无 workspace 参数时默认空 workbench |
| relay 日志 `[http]` / `[relay-ws]` | 每请求一行(hit=static/static304/miss=proxy、耗时、状态、字节)+ WS dial/pipe 字节计数;WS upgrade 经 7888 原样透传 backend(裸字节,subprotocol 由 backend 协商)。static 带 **ETag/304 再校验缓存**(与 web/electron 宿主同规则):`no-cache` = 缓存但每次再校验,重载走条件请求 → 304,~30MB bundle 传输从每次切换中消失;重铸重新解包 → mtime 变 → 旧 ETag 必 miss,**不可能吃旧字节** |
| **切换耗时三面日志** | 同一进程时钟(`t=` 自进程起算,`wall=` 墙钟锚点):宿主 `[switch]`/`[page]`(commit/loaded + 页面里程碑 container→shell→tree + Navigation Timing 报告,trace.rs 的 document-start 观察脚本经 wry ipc 回报)+ relay `[http]`/`[relay-ws]` + backend 侧(启动器 `THEIA_BACKEND_LOG_LEVEL=debug`,Theia FrontendStopwatch 拆出插件启动/布局/揭示动画)。实测切换稳态:click→shell ~0.5s,shell→tree ~1.4s(大头 = 98 内置插件启动 ~1s + 揭示动画 ~0.9s,传输层 <0.1s) |

## 内存曲线测量装置(WebContent 高水位)

WKWebView 的 **WebContent 进程 RSS 只涨不落**是已知形态(JSC 堆与各类 cache 不还
OS = 高水位特性)。「可接受的高水位」还是「真泄漏」由曲线裁决:`scripts/mem-curve.mjs`
一键编排——起 backend(:3001-3005)→ 起本 host 并开 `THEIA_GPUI_AUTO_SWITCH=<秒>`
(自动在 BACKENDS 间**轮转**切换,**与侧栏同一条路径** switch_backend → 页面重载,每次
切换打同一行 `[switch]` 日志)→ 每 5s 采样 host / WebContent / Networking / 各
backend 及其插件进程的 RSS,按切换次数对齐,输出曲线 + 每切换增量。判据:**首切
几次后趋平 = 高水位**(接不接受是产品判断,可用强重置压制);**稳定
MB/切换线性涨 = 真 per-reload 泄漏**(WebKit/wry 层,去上游找)。实测(2026-12):
两台轮转与五台轮转**同平台** ~2.0-2.2GB(首启 ~1.5GB,前几次切换抬到平台,
之后零净增长——五台下后半段斜率甚至为负,WebKit 会主动还内存)——平台高度由单次
reload 的峰值工作集决定,与轮换的 backend 数量无关。

```sh
node examples/gpui-webview/scripts/mem-curve.mjs   # 窗口会在屏幕上弹约 8 分钟
# 旋钮(env):THEIA_GPUI_MEM_SWITCH_SECS(默认 25)/ _ROUNDS(14)/ _SAMPLE_SECS(5)
#           / _BACKENDS(5,须与 examples/backends.json 的条目数对齐)
```

`THEIA_GPUI_AUTO_SWITCH` 本身是 host.rs 的**测试装置 env**(README 此处即全部
产品面声明):量产宿主不读它,测量装置与产品语义无关。

## 机制 vs 业务

壳里每一行业务都是可换占位——**backend 地址**(relay 的共享 port cell,env
`THEIA_REMOTE_BACKEND_PORT` 定初值,侧栏运行时切换)、**监听端口**
(`entry_port`/`http_port`)、**侧栏拓扑表**(host.rs 的 `BACKENDS` 常量)都是业务;
裸 TCP WS 透传 + 静态通道 + 资产面反代是机制参照面(与 TS 版逐字节等价)。

## 已知简化(后续项)

- **原生右键菜单 v1 的覆盖面**(`packages/access` 的 `host/host-context-menu-renderer.ts` +
  本仓 `menu_bridge.rs`):无握手/ack(宿主声明即走;ipc 失联时该次会话会挂——声明脚本与
  ipc 通道同源注入,窗口极小);input/textarea 的系统编辑菜单未覆盖(electron 形态另有
  document listener 方案,后续项);Monaco CodeAction quick-fix(裸 lumino)不走桥;菜单
  keyEquivalent 仅显示、不触发(命令键绑定仍在页面 keybinding 层);版本语义 = 精确匹配
  (宿主声明 'v2' 时旧产物回落 HTML,不猜线格式)。
- **页面发起的新窗口请求:一律被拒,且无声**:wry 的 `new_window_req_handler` 未注册 ⇒ 默认
  deny。后果两件,**都不报错、也不打日志**:①Theia 的副窗(`secondary-window.html`,把终端 /
  编辑器搬到独立窗)静默死掉;②外链(`{external:true}` / http open handler)静默死掉。本宿主
  声明 `windows:'single'`(`host.rs` 的 `WINDOW_CAPABILITY_JS`),所以 File > New Window 这类
  命令在页面侧已降级为原地 reload,不撞这条;撞的是页面自己发起的 `window.open`。electron
  形态对同一面是**默认放行**(裸 `BrowserWindow`:能开,但无宿主 chrome)。协议 §6a 已在
  electron 形态落地(同源拒新窗 / 副窗放行 / 外链走系统浏览器),本形态是**待补的同一义务**。
- **侧栏拓扑硬编码**:host.rs 的 `BACKENDS` 常量须与 `examples/backends.json` 的
  条目对齐(未共享配置源——host.rs 头注把它记为 remaining step:把清单顺序灌进
  `TheiaWindow`);切换为串行独占语义(非 web 形态的前缀亲和并发);
  无 backend 探活指示(machine-a…e 必须已由 `examples/backend` 起好——「connect,
  never spawn」)。

- **Cmd+V 弹 paste 菜单(macOS,未修)**:wry 对 child webview 的
  `performKeyEquivalent:` 恒返 NO(wry 自身对 tauri#9426 的 workaround,
  wry_web_view.rs)→ cmd+key 不进页面,被菜单栏截走 → 菜单 edit action 经
  gpui-webview 转发 `paste:` 到页面 → 无用户手势的程序化粘贴在 Sequoia
  WKWebView 上弹 edit-menu overlay 而非执行粘贴。属 wry 层,宿主侧
  `key_gate.rs` 未处理(闸门只管方向键回流);解法需在 WryWebView 层放行
  cmd 键,与 wry#9426 的取舍纠缠,后续项。
- **B-5 Host 原样**:当前反代用 `reqwest`,会按 URL 重设 Host;B-5 要求 Host
  保持到达值(中继头语义纪律,不随 origin 闸退役而失效)。生产形态需换 hyper
  client 手动控制 header。(对 webview 面已不构成阻塞:backend 同源模式
  `THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}}` 下 vhost 正则 match-any-Host;
  TODO 保留只为 as-arrived 纪律本身——曾为的 B 路 token host 绑定已随 P-019 撤回。)
- **装配校验**:frontend 解包已按 pair.json 的 sha marker 刷新(重铸 tar 不再静默吃
  旧前端);未做 byte 级 sha 重算——后续项(壳面已随 2026-12-16 瘦身收窄为
  pair.json + frontend.tgz,backend 半不属壳消费面)。
- **平台**:macOS(WKWebView)/ Windows(WebView2)/ Linux(WebKitGTK,仅 X11);
  `gpui-webview` 是 experimental crate。
