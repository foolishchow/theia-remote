# Makefile — theia-remote build/test orchestration.
#
# 编排层,不是构建实现层:每个 recipe 都是薄薄一行,委托给既有的 npm scripts /
# node 脚本(构建逻辑仍住在各 package 的 package.json + scripts/*.mjs 里)。
# make 只提供:依赖 DAG(把「copy-dist 必在 pack-dist 后、demo tsc 必在 copy-dist
# 后」这类纪律固化,不再靠记)+ CI 入口。
#
# 跨平台:GitHub Actions 三平台都带 make;recipe 只用 npm --prefix / node,
# 不写 bash-ism(for/`;`/`[ ]`),win 上也能跑。构建器本身跨平台的职责仍在
# npm scripts + .mjs(pack-dist 特意不用系统 tar 就是这条)。
#
# 常用:
#   make build          # 全链 = build-theia + frontend + backend + launcher + pack
#   make demos          # 全部 demo:copy-dist + 各自 tsc/cargo
#   make all            # build + demos
#   make test           # 探针(需先 make build demos)
#   make clean

SHELL := /bin/sh

.PHONY: all build build-theia build-frontend build-backend build-launcher pack pack-frontend pack-backend preflight \
        plugins demos demo-web demo-electron demo-gpui check-electron-layers identity check-contract check-inventory \
        check-package check-reship check-published check-snapshot-build \
        test test-web test-electron test-backend install clean help

# ----------------------------------------------------------------------------
# 默认目标
# ----------------------------------------------------------------------------
help:
	@echo "targets:"
	@echo "  make install      环境:npm ci + native ABI 断言 + builtin plugins 下载"
	@echo "  make plugins      增量重下 builtin plugins(plugins/ 缺失/加条目时)"
	@echo "  make build        全链 = build-theia + frontend + backend + launcher + pack"
	@echo "  make demos        全部 demo:copy-dist + 各自编译(web/electron/gpui)"
	@echo "  make all          build + demos"
	@echo "  make test         探针(web + backend-contract;electron 需桌面环境,单独跑)"
	@echo "  make check-published  公开面对账:这棵树 ↔ GitHub main 快照 ↔ tag"
	@echo "  make check-snapshot-build  快照字节一致:导出后重建 ui.tgz sha256 对账"
	@echo "  make clean        清产物(lib/dist/src-gen/bin/.unpack/target)"
	@echo ""
	@echo "单步:"
	@echo "  make build-theia / build-frontend / build-backend / build-launcher"
	@echo "  make pack-frontend / pack-backend / pack   # pack 拆半 + 清单"
	@echo "  make demo-web / demo-electron / demo-gpui"
	@echo "  make test-web / test-electron / test-backend"

all: build demos

# ----------------------------------------------------------------------------
# 环境层(B+):依赖安装 + native 模块 ABI 断言 + builtin plugins 供给。rebuild:
# browser 归 install 侧、不进 build 链 —— 它只还原「electron 方向 swap」(本仓库
# 永不发生:theia 应用是 browser target,electron 壳是纯中继、theia 代码不进
# electron),治不了 node 切换(那是 npm ci 的事)。在这里 = theia 模板对齐 + 断言
# (1.5s no-op)。plugins 同理是环境供给(下载产物,gitignored,消费面 = 安装 tar
# + 探针直用;网络步,不进 build 链)。node 大版本切换后重跑
# make install。
# ----------------------------------------------------------------------------
install:
	npm ci
	node scripts/check-allow-scripts.mjs
	npm --prefix packages/theia run rebuild
	npm --prefix packages/theia run download:plugins

plugins:
	npm --prefix packages/theia run download:plugins

# ----------------------------------------------------------------------------
# 产物链 = 五个语义单元(每单元一目标;recipe 薄委托 npm scripts / node 脚本,
# 构建逻辑仍在 packages/theia 的 package.json + scripts/*.mjs):
#   build-theia   Theia 脚手架(theia generate → theia copy;generate 产 src-gen/
#                 + gen-esbuild.*.mjs —— 手改 gen-esbuild 会被覆盖,定制一律住
#                 esbuild.mjs)
#   frontend      前端半 bundle(esbuild.mjs --half browser;定制:alias/keepNames/
#                 socket.io ws-only 后处理)
#   backend       后端半 bundle(esbuild.mjs --half node)
#   launcher      launcher 单文件 bundle(packages/launcher)
#   pack          dist 交付物拆半装配(纯装配,B+:只消费 lib/ 与既有产物,不
#                 触发任何 bundle):pack-frontend(ui.tgz)+ pack-backend
#                 (安装 tar = 本平台的交付物;消费 lib/backend + lib/webview +
#                 lib/prebuilds + plugins/ + launcher bin)+ manifest.json 清单
#                 (三键来自源码,聚合面故独立一步)。半模式
#                 tar 与全量逐字节相同。注:lib/webview 由 browser 半产出
#                 (gen-esbuild.browser 的 copy)却入安装 tar —— pack-backend 隐含
#                 build-frontend 跑过,缺失时 pack-dist 守卫报错指路。
# build = 构建链聚合(脚手架 + 两半 + launcher + pack),等价原「theia build +
# launcher + pack-dist」(theia build ≡ generate + copy + node esbuild.mjs,
# 拆分只暴露中间步);原链首的 rebuild:browser 移 install 侧(B+,环境层)。
# 顺序依赖前置列表自左向右(串行 make);无 .WAIT 原语,勿用 -j。
# 半目标(frontend/backend)是纯 bundle 步,不重跑脚手架 —— 脚手架归 build-theia;
# 增量组合示例:make build-launcher pack(仅 launcher 变更时)、
# make build-frontend pack-frontend(仅前端半变更时)。
# 改 packages/access/src(构建输入)必经全链(make build)重铸。
# ----------------------------------------------------------------------------
build-theia:
	npm --prefix packages/theia run build:theia

build-frontend:
	npm --prefix packages/theia run build:frontend

build-backend:
	npm --prefix packages/theia run build:backend

build-launcher:
	npm --prefix packages/launcher run build

pack-frontend:
	node packages/theia/scripts/pack-dist.mjs --half frontend

# B3:plugins 是声明清单(package.json theiaPlugins)的物化,pack-backend 消费它
# → 自动供给(在场 = 幂等校验 ~0.2s,缺失才触网)。「npm ci → make build」一条龙直通。
pack-backend: plugins
	node packages/theia/scripts/pack-dist.mjs --half backend

pack: pack-frontend pack-backend
	node packages/theia/scripts/pack-dist.mjs --manifest
	@echo "  ↑ code 由源码派生,不随重铸改变:产物变了而 code 没变 = 同一份实现换了一组字节"
	@echo "    (只允许宿主安装包不同)。若你改了产物源码,code 必须已经变过 —— 见 make identity。"

# build 入口预检:node_modules 缺失时人话报错(theia generate 的裸 ENOENT 不可读)。
# 刻意不查:plugins(pack-backend 自动供给)、浏览器(探针自含解析,谁消费谁守卫)。
preflight:
	node scripts/preflight.mjs

build: preflight build-theia build-frontend build-backend build-launcher pack

# ----------------------------------------------------------------------------
# demos(§2.6 部署单元:各壳自含装配器,copy-dist 把 dist 搬到自己旁边)
# 依赖 build:copy-dist 拷的是 packages/theia/dist,陈旧 dist = 装配身份对不上。
# ----------------------------------------------------------------------------
demo-web: build
	npm --prefix examples/web run copy-dist
	npm --prefix examples/web run build

# electron 的 copy-dist 只搬产物(dist = manifest.json + ui.tgz)。不播种任何
# 机群:首运行 = 空清单 = onboarding 界面(播种已于 2026-12-16 移除,userData 的
# backends.json 只由用户动作/手写产生)。
#
# check-electron-layers 先跑:两平面分层自检(见其注释),一条边都不许绕过组装根。
demo-electron: build check-electron-layers
	npm --prefix host/electron run copy-dist
	npm --prefix host/electron run build

# gpui-webview = Rust crate(宿主正交第三形态);需 cargo 工具链。
# Linux CI 需 libwebkit2gtk-4.1-dev(见 examples/gpui-webview/README.md)。
# 独立 opt-in(不在 demos 默认集):web/electron 是纯 Node,而 gpui 要 Rust 工具链,
# 没装 cargo 的环境 make demos 不该连带失败。CI 按 runner 有无 Rust 分开调。
demo-gpui: build
	node examples/gpui-webview/scripts/copy-dist.mjs
	cargo build --manifest-path examples/gpui-webview/Cargo.toml

demos: demo-web demo-electron

# ----------------------------------------------------------------------------
# 一致性探针(独立复现,零 import 实现件)
# 依赖 demos:探针消费各 demo 的 lib/ + dist/。
# web 探针 = puppeteer-core + 本地 Chrome(零下载;env THEIA_REMOTE_TEST_BROWSER /
# PUPPETEER_EXECUTABLE_PATH 可覆盖;GHA runner 预装 Chrome)。electron 探针仅 CDP
# connect(electron 本体即浏览器),同样零下载。npm ci 不再下浏览器(core 化)。
# ----------------------------------------------------------------------------
test-web: demos
	node tests/probe-web-demo.mjs

# ----------------------------------------------------------------------------
# electron 壳的两平面分层自检(owner call 2026-12-17:模块按「为谁服务」归档)
#   servers/  = 宿主 chrome(机群数据 + 列表窗 + 增改删窗 + 菜单栏)
#   theia/    = 产物页面的会话面(装配 / vhost 服务面 / 字节中继 / 品牌 / 面板)
#   shared/   = 两者都消费的名词与机制(机器模型 / 三窗 scaffold / 日志行)
# 跨平面的调用一律在 main.ts(组装根)用回调接线 —— 任一平面 import 另一平面,
# 就是一条绕过组装根的边,分层已经破了。两句必须为空,故两句都在这里断言。
# ----------------------------------------------------------------------------
check-electron-layers:
	@n=$$(grep -rn "from '\.\./theia/" host/electron/src/main/servers/ || true); \
	 m=$$(grep -rn "from '\.\./servers/" host/electron/src/main/theia/ || true); \
	 if [ -n "$$n" ]; then echo "✗ servers/ 不得 import theia/(跨平面边必须走 main.ts 的回调):"; echo "$$n"; exit 1; fi; \
	 if [ -n "$$m" ]; then echo "✗ theia/ 不得 import servers/:"; echo "$$m"; exit 1; fi; \
	 echo "[layers] ok — servers ↮ theia,跨平面边全在 main.ts"

test-backend:
	node tests/probe-backend-contract.mjs

test-electron: demos
	node tests/probe-electron-demo.mjs

test: check-repo test-web test-backend

# ----------------------------------------------------------------------------
# 发布面自检(零构建,秒级):公开快照的洁净度 + 发布流水线的形状
#   check-snapshot — 公开面里不得出现内部标识符(命中即红;CI 的 repo-checks 跑它)
#   check-release  — workflow 图/单一写者/资产面对账(scripts/check-release-graph.mjs)
# ----------------------------------------------------------------------------
check-snapshot:
	node scripts/make-snapshot.mjs --check

# 公开面对账(G3):这棵树发布了没有 —— 内部树 code ↔ GitHub main 快照 code ↔ tag。
# 需要网络(只读 git,不查 token);不一致 = 公开面是另一棵树,先重导再推。
check-published:
	node scripts/check-published.mjs

# 快照字节一致(G2):导出快照 → 在干净目录里 make build → ui.tgz sha256 对账。
# 分钟级(一次完整构建),所以不进 check-repo;发布前跑。需内部产物已 make build。
check-snapshot-build:
	node scripts/check-snapshot-build.mjs

check-release:
	node scripts/check-release-graph.mjs

# 身份三键:从源码派生,不需要构建。--check-clean 拒绝脏树(R-4.3)。
# 打印的三行 + identityVersion = tag、资产名、/brand、cache 键用的同一组值。
identity:
	node scripts/identity.mjs --check-clean

# 契约面双向门:面外不得有裸契约名;artifact 读到的名字必须在声明面里
check-contract:
	node scripts/check-contract.mjs

# 身份自检(R-5.4):契约面改一行 ⇒ code 移动,别的键不动
check-identity:
	node scripts/identity.mjs --self-check

# 宿主出包预检(不打包):清单 + 三键 + tar sha256。
# 这几条是"身份可能错"的部分,必须能单独跑 —— 等打一次安装包才验,就等于不验。
check-package:
	node host/electron/scripts/package.mjs --check

# 同 code 重发的字节对账(R-3.6 两档):manifest.json / ui.tgz / 纯 JS 平台逐字节,
# darwin / win32 除 native/ 外逐文件。用法:PREV=/a NEXT=/b make check-reship
check-reship:
	node scripts/compare-delivery.mjs --prev "$(PREV)" --next "$(NEXT)"

# 退役名的清单:清单 ↔ 树 双向对账(清单里多一行、树里多一处,都红)
check-inventory:
	node scripts/check-inventory.mjs

# 安装器契约(23 条):本地镜像喂 install.sh,两条正向 + 每族一个负向。
# 需要 dist(manifest.json + 本平台 tar);没有就跳过并说明 —— 不假装跑过。
check-install:
	sh -n install.sh
	node scripts/check-install.mjs

check-repo: check-snapshot check-release check-contract check-identity check-inventory check-delivery check-merge check-build-clean check-allow-scripts

# 重发门自检(零构建,秒级):同 code 重发必须能过 —— 门曾经永远过不了。
check-delivery:
	node scripts/check-compare-delivery.mjs

# release 终装配(--merge)的本地实跑:那条路径只有 CI 走,2026-12-31 一次改名在这里死过一次。
check-merge:
	node scripts/check-pack-merge.mjs

# 每一半自己清自己的输出(build-clean-step):残骸必须消失,脚手架写的 index.html 必须活着。
check-build-clean:
	node scripts/check-build-clean.mjs

# allowScripts 是版本键控的:键陈旧 ⇒ 那个包的 install script 静默跳过。
check-allow-scripts:
	node scripts/check-allow-scripts.mjs

# 导出公开快照(单 commit,不 push):make snapshot OUT=/tmp/snap
snapshot:
	node scripts/make-snapshot.mjs --out "$(or $(OUT),.snapshot)" --git

# ----------------------------------------------------------------------------
# 清理(产物,全 gitignored)
# ----------------------------------------------------------------------------
clean:
	rm -rf packages/theia/lib packages/theia/dist packages/theia/src-gen
	rm -rf packages/launcher/bin
	rm -rf examples/web/lib examples/web/dist
	rm -rf host/electron/lib host/electron/dist
	rm -rf examples/gpui-webview/dist
