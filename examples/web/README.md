# web demo — 网关形态:纯路由 frontend server + 独立边缘(每台一 edge)

协议 §2 的网关形态(进程拓扑,2026-12-09 定稿;旧编号 `§6a-2`,见协议编号说明):「1 frontend server
+ n 边缘」是**进程拓扑**——不是一个壳进程内部的结构。P-018 §9 裁定 1 之后,
「n」的单位是**边缘**(launcher):每台机器的 backend 是它那个边缘的私有子进程。

```text
边缘(×5,独立进程,先起,与 frontend 无亲子关系):
    node examples/backend/src/host.mjs             # 权威边缘启动器(3001–3005,每台一个边缘)
    # 它 spawn 的是 packages/launcher 的 bin/theia-remote-server(边缘),
    # 由边缘自己 bind 端口、自己 spawn 私有 backend 到内部 UDS(§9 裁定 1)

frontend server(×1,后起,纯路由):
    node examples/web/lib/host.js 7779
```

- **frontend server 是纯路由层**:装配(v3 dist:校 tar 哈希 → 解包)+ 静态
  (B-1,ETag/304 再校验缓存——重载只再校验、重铸不可能吃旧字节;三宿主同规则)
  + 按 `src/mapping.ts`(声明式前缀→边缘地址)转发(WS 字节透
  明中继 + 资产面反代)。**不管边缘生死**——spawn 时机(eager 批量/逐
  个)、readonly 共享、预热、失败重启全部是**部署侧的事**,不进本进程。
- **边缘独立启动**:`examples/backend`(权威边缘启动器 `src/host.mjs`,起
  machine-a…e :3001-3005,每台一个 launcher 边缘);每个边缘有自己的端口/
  凭证/workspace/config dir。各机的数据各自持久隔离(见
  `examples/backend/README.md`):默认
  `examples/backend/.unpacked/<prefix>/{config,workspace}`
  (`THEIA_REMOTE_DATA_DIR` 可改),重启保留。
- **mapping 只有一种形态**(P-018 §9 裁定 1,2026-12-14):**每条路由都是边
  缘**。旧的 `backend` 形态(壳直拨裸 TCP backend)随裁定退役——那种形态没有
  合法部署位。边缘条目在纯路由机制之上多担两件**消费者义务**:
  - **token 注入**:launcher 边缘开鉴权时,壳在两个平面(HTTP 资产反代 +
    WS 头重放)注入 `Authorization: Bearer …`——relay.ts 里唯一一处声明式
    篡改,是边缘 consume-and-strip 的镜像。token **按前缀各一把**,来自
    **demo 清单** `examples/backends.json`(§9 裁定 2:一个边缘 = 一个会话 =
    一把凭证;部署者与两个参照壳(本形态与 gpui)读的是**同一个**文件,
    `THEIA_REMOTE_BACKENDS_FILE` 可覆盖路径——交付的 electron 宿主不读它
    (它只有 `userData/backends.json` 一个配置面,由部署者播种一次)),绝不进 argv。
  - **brand 对账**(boot,listen 前):`GET /brand`(launcher 的唯一 pre-auth
    端点)比对壳自己的 pair.json `backends[].buildId`(§1a 锁 buildId 的
    运行时强制)。**不匹配 = 拒绝该前缀**(两平面 502 + 明确报错——错机/
    陈旧/混编装配从静默 RPC 异状变显式错误);**不可达/未盖章/旧 dist 无
    盖 = 检查不可能 → 警告放行**(down 的边缘是部署侧的事——路由不
    管边缘生死;brand 是配对信号不是鉴权)。
- **装配消费壳的瘦身面**(`dist/` = pair.json + frontend.tgz,`scripts/
  copy-dist.mjs` 从产物源拷来——部署单元(旧编号 `§2.6`):壳是自包含可部署
  物,无 monorepo 布局知识)。§9 裁定 1 下壳永不跑 backend,故**不消费 backend
  半**:backend tar / install tar 留在产物源(`packages/theia/dist`),那是部署
  者的面。装配校验 = schemaVersion + frontend tar sha256(拒绝语义
  manifest/integrity);`backends[]` 只软读品牌参照(缺宿主条目 = 对账不可能
  → 警告放行,非拒绝)。v1 目录聚合哈希算法退役;platform / backend-tar 两个
  拒绝面随其测试的消费面退役(2026-12-16)。
- 未注册前缀 = 404/400(**动态前缀创建随 lazy 形态退役**——纯路由没有
  「到达即建会话」)。

## 跑

```sh
npx tsc -p examples/web/tsconfig.json
node examples/web/scripts/copy-dist.mjs         # 或 cd examples/web && npm run copy-dist
node examples/backend/src/host.mjs &       # 起清单里的边缘(先起;读 examples/backends.json)
node examples/web/lib/host.js 7779              # 起纯路由(boot 读同一份清单 + 逐边缘 brand 对账)
# → http://localhost:7779/            (索引页 = mapping 自描述)
# → http://localhost:7779/machine-a/   (会话 A — workspace 由该边缘启动决定)
# → http://localhost:7779/machine-b/   (会话 B)
```

**注意**:用 `localhost` 域名访问(webview 的 vhost 子域只在 localhost 名
下可解析——协议 B-5/P-012c);**顺序**:backend 先起(路由不 spawn;edge
条目同理——launcher 先起,brand 对账在路由 boot 期一次性执行)。

## 看什么

| 现象 | 说明 |
|---|---|
| **两个 tab、两个独立 backend** | A/B 各连自己的 mapping backend(3001/3002);壳日志 `ws open … → 127.0.0.1:3001/3002` |
| **reload 不换 backend** | 会话亲和键 = path 前缀(路由表不变 → 同一 backend;backend 进程根本不归壳管) |
| 两个 tab 编辑各自文件 | A 的编辑只落 A 的 workspace(backend 启动 workspace 各自隔离) |
| **markdown 预览(webview)** | 打开 README.md → Ctrl+Shift+V → 预览渲染(vhost 子域 + 资产面反代) |
| WS 连接不设任何鉴权 env | 鉴权只在边缘(§9):artifact 侧 origin 闸已退役(2026-12-11)、B 路产物内闸已撤回(2026-12-14,P-019)→ artifact 的判据位恒空置;中继仍 verbatim 转发 Host/Origin(B-5 头语义纪律不变) |
| **每台机器都走 launcher 边缘** | 壳日志 `brand ok /machine-a/ — edge buildId … = pair`;`ws open … (launcher edge)`;关掉 server.yaml 鉴权再裸连边缘会 401,而经壳的请求照常(= 注入在工作) |
| **错配的边缘被拒** | 指向另一 pair 的 launcher(或假边缘)→ boot 期 `REFUSED /machine-a/` + 前缀 502(显式错误,非静默异状) |
| **每个前缀都是完整会话** | 凭证只存在于路由与边缘之间(`Authorization: Bearer`);页面永远拿不到它——没有 `#credential=` 链接,没有 `authToken` query。壳日志 `ws open /machine-x/socket.io/?…&__from__=…` 里只有路由信号 |

## 机制 vs 业务

壳里每一行业务都是可换占位——**路由表**(mapping.ts:demo 静态 TS;生产换
配置源/DB/注册 API)、**backend 启动方式**(`examples/backend` 只是 deployer
的便捷件)、**launcher token 的 env 来源**都是业务;装配校验 + 静态通道 +
前缀转发 + 消费者义务(token 注入/brand 对账的语义)是机制参照面。
