# backend demo — 每台「机器」一个边缘(launcher edge):权威启动器 + 持久化数据目录

协议 §9 裁定 1(P-018):**backend 必须由边缘启动**。本目录的 `src/host.mjs` 因此不再是
「backend 启动器」,而是**边缘启动器**——它 spawn 的是 `packages/launcher` 的
`bin/theia-remote-server`,由该边缘自己 bind TCP 端口、自己 spawn 私有 backend 到内部
UDS(`--socket-path`)。**不存在裸 TCP backend 的合法形态**,壳也就没有第二条路:
三个形态(web / `packages/electron` / `examples/gpui-webview`)的 upstream 恒为边缘,壳只连接、**从不 spawn**。

```text
node examples/backend/src/host.mjs                 # 五个边缘(3001–3005,gpui 轮转切换面)
# 或:npm start
```

## 源码结构(src/)

启动器拆成三个职责,读「怎么启动」顺着 `host.mjs` 主线即可:

| 文件 | 职责 |
| --- | --- |
| `src/host.mjs` | **启动编排主线**:解析安装集 → 逐机物化足迹 + 写边缘配置 + spawn 边缘 → 发布注册文件 → 信号转发。想理解「怎么启动」从这里读起。 |
| `src/util.mjs` | **可复用底层动作**:读 pair.json / 解析安装集 / 逐机解包安装 tar 到 `.unpacked/<id>/install/`(marker 按 tar sha 刷新)/ **播种 demo workspace**(`seedDemoWorkspace`:`<dataRoot>/<id>/workspace` 空时才拷仓内种子;随后 `ensureRepo` 保证它是个 git 仓库——没有 `.git` 就 `git init` + 一次提交,幂等。**SCM 面全靠这一步**:git 扩展的 15 条 `scm/title` 条目全部 gate 在 `scmProvider == git`,不是仓库 ⇒ Source Control 的 `···` 是空菜单)/ 写边缘 server.yaml(token + prefix = id)。**不碰 `config/`**——settings 归 launcher。 |
| `src/config.mjs` | **路径 + 数据布局**(不再有拓扑常量):`manifestFile()`(清单路径,`THEIA_REMOTE_BACKENDS_FILE` 可覆盖)、`FALLBACK_WORKSPACE`(= 仓内 `../workspace-seed`,清单条目省略 `workspace` 时用它)、`unpackedRoot()`/`dataRoot()`(足迹根 / 数据根,数据可 env 覆盖)、`distRoot()`。**拓扑在 `examples/backends.json`**,WHERE 存状态在这里。 |

## 自包含(P-013 关闭)

边缘从**安装 tar**(`packages/theia/dist/theia-remote-server-<ver>-<platform>.tar.gz`)
启动,**不依赖构建机的 `packages/theia`**:

- tar 内是完整安装根:`bin/theia-remote-server`(边缘)+ `lib/backend/main.js`(它 spawn
  的 backend)+ `config/server.yaml`(brand 印章 + `THEIA_APP_PROJECT_PATH`/
  `THEIA_DEFAULT_PLUGINS` 两个运行时 env)+ `plugins/`(全量 97 个 builtin)+ `pair.json`。
  backend 的 Node 代码全 bundle(零 `Cannot find module`),插件从 tar 内加载。
- tar 解到**每机一份**的可见目录 `examples/backend/.unpacked/<id>/install/`(`<id>` = 地址派生键 `slug(host)-port[-slug(pathname)]`——改名不搬 home,换地址 = 新目录)(内容 =
  tar 逐字展开;`install.tar.sha256` marker 记 tar 的 sha——重铸 tar 自动整树重解,同 tar
  复用不重解)。拷走 `.unpacked/<id>/` 一个目录就是一台机器。

> 与旧形态的差别:以前解的是 `backend-<platform>.tar.gz`(裸 backend),现在解安装 tar。
> 前者在 §9 下已无合法部署形态(它只能绑 TCP,只能被壳直拨)。

- **解包后、spawn 前校验 `launcher.sha256`**(协议 §1a 第五步 = **spawn 方**校验):
  安装根自带的 `pair.json` 给出 `launcher.entry` + `launcher.sha256`,本脚本对
  `bin/theia-remote-server` 的字节重算并比对,**不符 = 拒绝 spawn**(退出码非零、
  响亮报错、零进程)——一个被替换的边缘二进制不会因为「tar 的 marker 没变」而蒙混过关
  (marker 只认 tar 字节,不认落盘后的 `bin/`)。这条义务**属于部署者而不属于壳**:
  §9 裁定 1 下壳从不 spawn,校验点只能落在真正 spawn 的那一环。参照实现
  `src/util.mjs` 的 `verifyLauncherIntegrity`;`THEIA_REMOTE_DIST` 可把部署源指向
  另一个 dist(探针正是用它构造「被篡改的安装 tar」来证这条)。

- **日志分三处,按说话者分**:边缘(launcher)自己的行打在它自己的 stdout(部署者按行标
  `[edge:<name>]`,name = 清单里的机器标签);backend 的行一个都不上控制台,全落
  `<dataDir>/<id>/logs/`(`server.yaml` 的 `backend.logFile`,默认就是这个目录):
  `backend.log` = Theia 的 ILogger sink(launcher 透传 `--log-file`),`backend.console.log`
  = 子进程裸 stdout/stderr(生成的 entry 的进度行、第三方告警)。两个文件每次启动轮转
  (上一份留 `<名>.<iso 时间>.old`),重启不丢上一次的运行记录。默认 dataDir = `.unpacked/`,
  即日志在 `examples/backend/.unpacked/<id>/logs/`。

## 边缘配置与注册文件(§9 裁定 2:一个边缘 = 一个用户会话)

- **边缘配置** `.unpacked/<id>/server.yaml` = 安装 tar 自带的那份 `config/server.yaml`
  的副本,只改两个值:`auth.token`(本机的边缘凭证)与 `defaults.prefix`(本机在共享
  data-dir 下的 home 名)。**brand 印章(version/platform/buildId)原样保留**——消费壳
  拿它对自己 pair.json 的 `buildId` 对账。配置写在 `install/` **之外**,安装根保持 pristine。
- **凭证载体**:token 只走配置文件(不走 argv——`ps` 会泄漏;不走 env——本启动器不读)。
- **demo 清单 = `examples/backends.json`**:**一个文件讲完这个
  demo 怎么玩**——哪些机器、在哪个地址、用哪把 token、从哪个目录播种 workspace。
  条目 = `{prefix, host, port, token, workspace?}`;`prefix` 是机器名(= 壳的路由键 /
  菜单名 / 数据目录名),`host` 是**承重字段**(一个目标就是一个远端地址,桌面壳据此连
  远端机器,不是硬编码 loopback),`token` 就是边缘凭证(demo 里明文可见——看得到才
  讲得清「一个边缘 = 一个会话 = 一把凭证」)。
- **谁读它**:部署者(`src/host.mjs`,按它逐机起边缘)+ 两个参照壳(`examples/web` 的
  `src/mapping.ts`、`examples/gpui-webview` 的中继按端口查表)经 `THEIA_REMOTE_BACKENDS_FILE`
  读它(探针也用它跑自己的一次性拓扑)。**交付的桌面宿主 `packages/electron` 不读它**
  (owner 裁定 2026-12-18):它只有 `userData/backends.json` 一个配置面,部署者把这份
  清单**播种**进去一次(`packages/electron/scripts/seed-fleet.mjs`),之后那份文件归 app。
  **没人写回它**——它是人的声明,不是运行时状态;改 token 再重启 = 轮换,加一条 = 多一台机器。

## 持久化数据目录(demo 足迹)

demo 的**全部运行时足迹**集中在仓库内一个可见目录 `examples/backend/.unpacked/`,
每边缘(「机器」)一个子目录,代码 + 数据并排(拓扑本身不在这里——它是
`examples/backends.json`;`THEIA_REMOTE_UNPACKED_ROOT` / `THEIA_REMOTE_DATA_DIR`
可把足迹挪走,探针就是这么做的):

```text
examples/backend/.unpacked/
├── machine-a/
│   ├── install/       ← 安装 tar 解包根(bin/ 边缘 · lib/backend/ · lib/webview/ ·
│   │                    plugins/ · config/server.yaml · pair.json)
│   ├── install.tar.sha256 ← 当前解包对应 tar 的 sha(重铸 tar → 自动整树重解)
│   ├── server.yaml    ← 本机的边缘配置(token + prefix;install/ 之外)
│   ├── config/        ← THEIA_CONFIG_DIR:settings.json / workspace-storage /
│   │                    recent-workspaces / 插件状态 / logs —— 重启保留
│   └── workspace/     ← launch workspace(用户文件)—— 首次播种,之后持久
├── machine-b/…
├── machine-c/…        ← 额外带 artifact 内闸(见下)
├── machine-d/…
└── machine-e/…
```

- **config 持久**:稳定无 pid 的路径,Theia 的状态(settings / workspace-storage / 插件
  状态 / 日志)跨重启保留。**`config/` 只有一个写者 = launcher**
  (`packages/launcher/src/home.ts`);部署者一行都不碰——它以前写过一份 3 键孪生,与
  launcher 的 5 键默认值漂移、又在 spawn 之前先跑,于是每个 demo home 都是旧种子
  (2026-12-17 实测)。`settings.json` 是机器默认值(信任后盾 + `workspace.preserveWindow`
  原地切换——stock 的 window.open 切换在浏览器被拦弹窗时**静默无效**,在 wry webview 构造性
  无效,均无任何提示;preserveWindow 让 Open/Open Recent 走 hash+reload 同页切换,即 VS Code
  默认行为)。写策略 = **write-once**:文件不存在时写 `SETTINGS_DEFAULT`(trust 预决 + `preserveWindow` + 主题 + 标题模板),存在就永不碰;改默认值
  不回溯存量 home,重置 = 删该 `settings.json`(或整个机器目录)。
- **workspace 持久**:只在**首次(目录为空时)**从**仓内种子**
  `examples/backend/workspace-seed/` 拷贝,之后**永不覆盖** → 用户在 IDE 里的改动跨重启
  保留。清单条目写 `workspace` 可指向别的播种源;省略 = 用这个仓内种子。
- **重置语义**:`rm -rf examples/backend/.unpacked` 一条命令全量重置(install + config +
  用户工作区 + 注册文件)。持久化的定义 = **跨重启持久**;足迹随 checkout 丢弃(gitignored,
  fresh clone = fresh demo)。
- **自定义数据位置**:`THEIA_REMOTE_DATA_DIR=/some/path node examples/backend/src/host.mjs`
  (数据半 config/workspace 迁走;install/ 解包仍在 example 本地)。

## 固定 demo 拓扑

`machine-a :3001` … `machine-e :3005`(五台;**拓扑的唯一声明 = 仓根 `examples/backends.json`**,
`THEIA_REMOTE_BACKENDS_FILE` 可换路径;本目录只是它的消费者,不 import 任何拓扑常量)。
gpui 宿主的侧栏/auto-switch 在五台间轮转;web 网关的 `src/mapping.ts` 消费注册文件里的
全部前缀(对齐靠**注册文件**,壳不 import 本目录)。每个边缘独立端口 / 凭证 /
workspace / config dir。

- **每个边缘各带一把 token**(§9 裁定 2):没有全局 secret,壳按前缀注入各自那把。
- **没有 artifact 内闸,也不该有**(P-019):artifact 只让出判据位,判据全部在边缘。
  曾经把 `machine-c` 武装成「产物内闸」的兼容位已随 §9 余量 ③ 一并移除——那个形态在
  「凭证只在壳侧平面」下没有合法部署形态,留着只会被抄走。
- **设 `THEIA_WEBVIEW_EXTERNAL_ENDPOINT={{hostname}}`**(Theia 一等 serveSameOrigin 同源
  webview 模式):webview iframe 落在页面同源(裸 `localhost`,任何系统代理的默认豁免内),
  后端 vhost 正则变 match-any-Host(gpui 的 reqwest 中继重设 Host 不再阻塞 webview)。
  `host.mjs` 把这一项写进边缘 env 的默认值(可用同名 env 覆盖);产物前端已关掉随之而来的
  host-pattern 弹窗(`theia.frontend.config.warnOnPotentiallyInsecureHostPattern:false`,只关
  弹窗——后端那条 WARN 日志照旧,同源 webview 的 origin 共享风险也没变)。
  操作者显式设同名 env 可换回 vhost 等其他 pattern(实验用);探针自起边缘不带此 env,
  默认 vhost 形态的契约面不受影响。
- **日志**:每行边缘输出(含它 spawn 的 backend 输出)由 pipeChildLog 盖 pipe 时刻墙钟戳
  (`[HH:MM:SS.mmm]`),可与 relay 宿主的 `wall=` 锚点对齐。注意 backend 的 argv 面现在
  归边缘所有(§9 裁定 1),旧的 `THEIA_BACKEND_LOG_LEVEL=debug` 直传 `--log-level` 的旋钮
  已随形态退役。

## 运行前提

- `packages/theia` 已 build(`make build`,或至少 `make pack`),`dist/` 里有
  pair.json + frontend.tgz + backend-<platform>.tar.gz + 安装 tar。
- gpui 形态另需 `examples/gpui-webview` 的 dist。

SIGINT/SIGTERM 转发给各边缘;每个边缘带走自己的 backend 子进程(壳是独立进程,不受影响)。
**注意**:边缘不随启动器退出而自动退出(启动器不是 supervisor)——Ctrl+C 会转发,但若启动器
被 SIGKILL,留下的边缘需要手工清理(`pgrep -af 'bin/theia-remote-serve[r]'`)。
