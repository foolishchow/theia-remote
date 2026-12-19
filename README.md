# theia-remote

**Theia 前后端分离部署能力**:一次构建产出**产物对**——纯静态 frontend bundle + 独立 backend 进程——经由 transport protocol 被任意合法宿主承载。实现协议即可承载,不绑某个壳(「多态」之名由此)。

- **协议**:[docs/theia-remote-transport-protocol.md](docs/theia-remote-transport-protocol.md)(自足文档:装配契约、判据位恒空置、webview vhost、宿主合法形态、边缘会话契约)。
- **许可 / 仓库**:MIT([LICENSE](LICENSE))· 公开仓 [github.com/foolishchow/theia-remote](https://github.com/foolishchow/theia-remote)。
- **版本**:首个公开版 **v0.0.1**——产物对(装配集 + 安装 tar)+ **未签名**的桌面宿主安装包(macOS arm64/x64 dmg、Windows x64 nsis)。
- **产物对自描述(pair-dist v3)**:每次构建产出 `packages/theia/dist/` 交付集——`pair.json`(schemaVersion 3)+ `frontend.tgz` + `backend-<platform>-<arch>.tar.gz`,另加一件**安装 tar**(`theia-remote-server-<ver>-<platform>-<arch>.tar.gz` = `lib/backend` + `lib/webview` + `bin/` launcher 边缘 + `config/server.yaml` + `plugins/`)。装配契约(buildId / tar sha256 / `launcher` argv 模板 / envRequired)以 pair.json 为唯一权威;壳装载时校验 tar 哈希 → 解包 → listen 前完成装配(部署单元:examples 各自 copy-dist,壳自含装配器)。

## 目录结构

```
packages/
  access/            theia-remote-access:传输机制件(判据不属本包,§9)——前端
                     ConnectionSource 载 __from__ + 后端让出判据位(unbind stock
                     三个 WS 验证器,不 bind)+ 五个宿主声明适配面(§10:ctxmenu /
                     menubar / windows / appearance / windowDrag)+ 两个产物布局面
                     (Explorer 的 Outline 分区 + 顶栏居中标题,无条件、非声明式)
  launcher/          theia-remote 启动器:commander CLI + yaml 配置,产出单文件 server 可执行
                     (TCP 边缘 + Bearer 鉴权 + spawn 私有 backend 到内部 UDS)
  electron/          **桌面宿主 = 交付产物**(Windows/macOS 安装包;JS/Electron;纯 relay,
                     连接不 spawn):随包携带一份 pairing(pair.json + frontend.tgz)= 壳
                     服务的静态面;不在 buildId 面内(§1 产物对宿主无关)
  theia/             构建装置 + 产物对(受众:生产产物的人;README 有重铸纪律)
    lib/(gitignored) 产物对两半(frontend/ + backend/)
    dist/(gitignored) 交付集(pair.json 锁 buildId + frontend.tgz + backend tar + 安装 tar)
examples/
  backends.json      demo 清单 = 唯一拓扑声明(冻结;`name` = 标签、`host:port+pathname`
                     = 地址 = 身份、部署者目录键 = `id = slug(host)-port[-slug(pathname)]`
                     规则生成;`prefix` = legacy 写法,读作 `entry.name ?? entry.prefix`)
  backend/           权威边缘启动器(host.mjs):按清单逐机解包安装 tar → 写边缘
                     server.yaml → spawn launcher 边缘 → 监管重启(§9 裁定 1)
  web/               生产参照宿主:网关形态(前缀亲和 / __from__ 路由 / 资产面反代)
  gpui-webview/      桌面变体宿主:单会话 + 原生侧栏(Rust/GPUI+wry;宿主正交第三形态)
tests/               一致性探针(独立复现,零 import,100 gate)
  probe-backend-contract.mjs   backend 契约直测(空闸见证 + webview vhost + REST 面 + 交付 tar 布局),7 gate
  probe-web-demo.mjs           网关形态 33 gate(__from__ 携带/拒绝面 + 前缀亲和 + 装配瘦身面 + frontend 篡改拒绝 + 部署者 launcher 校验 + launcher 边缘消费面 + backend 日志文件 + 宿主外观声明)
  probe-electron-demo.mjs      桌面宿主 60 gate(布局断言 G2.1a + SCM 发现 G2.27 / TS 诊断 G2.28 + 新窗与外链裁决 E8-E10 + RPC 平面 IPC 双工 G2.24 + 窗口拖动面 + REST 两面 G2.25/G2.26(下载真发 200 / 上传落盘)+ 功能面 + offline/reconnect + download + secondary window + 原生右键菜单 + 原生菜单栏 + 装配瘦身面 + frontend 篡改拒绝 + 边缘消费面 E1-E7(多窗 E6/E7 在内)+ 外观声明 + 字段层 G5 + 配置归属 G7 + onboarding/机器表单窗 G6)
```

## 从 0 到运行

```sh
make install && make build     # 环境层(npm ci + plugins 下载)+ 全链(make 入口,见 Makefile)
```

(等价 `make install && make build`;插件下载源为 open-vsx。)

- **看能力**:[examples/web/README.md](examples/web/README.md)(同源网关:URL 前缀即会话,双 tab 双 workspace)· [packages/electron/README.md](packages/electron/README.md)(桌面宿主 = 交付产物:reload 不换 backend)· [examples/gpui-webview/README.md](examples/gpui-webview/README.md)(Rust/GPUI 桌面:宿主正交第三形态)。
- **用能力**:抄 `examples/`——[web/README.md](examples/web/README.md)(服务形态)· [gpui-webview/README.md](examples/gpui-webview/README.md)(桌面形态 Rust/GPUI);抄 examples,不 import 库。桌面形态 JS/Electron 已升格为交付产物(承诺面不同),见 [packages/electron/README.md](packages/electron/README.md)。

## 一致性测试(100 gate,绿线)

```sh
node tests/probe-backend-contract.mjs   # 7  backend 契约直测(空闸见证 + webview vhost + REST 面 + 交付 tar 布局;探针自起 backend)
node tests/probe-web-demo.mjs           # 33 网关形态(生产参照;含装配瘦身面 + frontend 篡改拒绝 + 部署者 launcher 校验 + __from__ 携带/拒绝面 + 前缀亲和 + 边缘消费面 + backend 日志 + 外观声明)
node tests/probe-electron-demo.mjs     # 60 electron host(CDP;布局断言 G2.1a + 功能面 + offline/reconnect + download + secondary window + 装配瘦身面 + frontend 篡改拒绝 + 边缘消费面 E1-E7(多窗 E6/E7 在内)+ 外观声明 + 字段层 G5 + 配置归属 G7 + onboarding/机器表单窗 G6 + SCM 发现 G2.27 + TS 诊断 G2.28 + RPC 平面 IPC 双工 G2.24(7777 监听退役))
```

tsc 两步:`examples/web` → `packages/electron`。探针序列注意:杀壳后等
`pgrep -af 'lib/backend/main[.]js'` 与 `pgrep -af 'bin/theia-remote-serve[r]'`
双双清零再跑下一探针(旧 backend / 残留边缘污染进程对账 gate;模式要路径无关——安装形态的副本在 `/tmp/gw-edge-*` 下)。
**探针与 demo 实例不可同时跑**:两者共用 3001-3005,先停 `examples/backend/src/host.mjs` 或 `lsof -nP -iTCP:3001-3005` 确认为空。
工作 fixture:探针开头幂等自建 `/tmp/separate-ws-<prefix>`(README + src/hello.ts 含 needle);
demo 的播种源是仓内 `examples/backend/workspace-seed/`(只在目标 workspace 目录为空时拷贝一次,
清单条目的 `workspace` 字段可覆盖)。

## 发布

发布 = **打 tag**(`vX.Y.Z`,必须与 `package.json` 版本一致)触发 `.github/workflows/release.yml`:

```
version-gate → build(五平台矩阵,每平台装机烟测) → assemble(合并成唯一 pair.json)
                                                 → host(mac arm64/x64 + win x64 安装包)
                                                 → publish(唯一挂资产的 job)
```

资产 = 产物对(`pair.json` + `frontend.tgz`)+ 五平台 backend/安装 tar + **未签名**的桌面宿主
安装包(mac 两份 dmg / win 一份 nsis)+ `SHA256SUMS.txt`。安装包与**一份** pairing 硬绑
(名字里带 buildId)⇒ 重铸 = 新 app = 必须重发。首启行为(未签名)与回滚路径见
[packages/electron/README.md](packages/electron/README.md#发布release-资产)。

公开仓的内容 = `scripts/make-snapshot.mjs` 从活树导出的**单 commit 快照**;`make check-repo`
在本地、`repo-checks` 在 CI 上各跑一遍"公开面零内部标识符 + 发布图形状"的机器校验。

## 许可

本仓库源码以 **MIT** 许可发布(见 [LICENSE](LICENSE))。Release 交付物(frontend tar / backend tar / 安装 tar)内含 **Eclipse Theia** 及其自带插件的编译物与资产,按其原始许可(EPL-2.0 等)分发;Theia 项目见 <https://theia-ide.io>。
