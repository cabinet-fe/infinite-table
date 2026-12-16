# 参与开发

本仓库是 TypeScript monorepo，包管理与脚本统一走 Bun，格式化、lint、类型检查与测试统一收敛在仓库根的 `vite-plus` 配置。

## 环境要求

使用根 `package.json` 的 `packageManager` 指定的 Bun 版本。执行 `bun install` 安装工作区依赖，`bun.lock` 锁定具体版本。库构建、消费验证和浏览器冒烟脚本还需要 Node.js，发版 CI 使用 Node.js 24 和 npm 11。

```bash
git clone https://github.com/cabinet-fe/infinite-table.git
cd infinite-table
bun install
```

::: tip
测试与 playground 通过内部包的 `dev` 条件加载 TypeScript 源码，安装依赖后即可运行。
:::

## 目录结构

```text
infinitable/
├── packages/
│   ├── render/          # 自研 canvas 渲染引擎：场景树、四层 canvas、失效、事件、canvas 池
│   ├── protocol/        # 引擎装配、网格能力和插件的类型契约
│   ├── grid/            # 共享网格内核：滚动、布局、选区、主题与插件管理
│   ├── table/           # 表格引擎：ListTable、交互、编辑、主题、媒体、插件注册路径
│   ├── formulas/        # 公式引擎：地址、tokenizer、Pratt parser、求值、内置函数、依赖图
│   ├── plugins/         # 图表解析器、打印与水印插件
│   ├── pivot/           # 透视表引擎：PivotGrid 装配协议接入的领域引擎
│   ├── sheet/           # 电子表格核心：Sheet/Workbook、命令、IO、SheetGrid 适配
│   └── infinitable/     # 唯一 npm 发布包：主入口、./sheet、./sheet/io、./pivot
├── apps/
│   ├── print-form-designer/  # 打印表单设计器
│   └── smart-table/          # 多维数据台（DataDesk）
├── playground/          # 应用：示例总览、架构与 API 边界、量化基准、冒烟自检
├── website/             # VitePress 文档站点
├── scripts/             # 依赖检查、导出检查、增量测试、发版脚本
├── docs/                # 内部架构、模块设计与调研
├── agent-docs/          # 面向 agent 的 API 文档
└── .agents/             # agent 入口、文档、技能
```

内部包的依赖方向见[架构总览](/guide/architecture#九个包的职责与依赖)。

## 常用命令

在仓库根目录执行下列命令。应用、示例和文档站各自提供开发服务器。

| 命令                                                               | 作用                                                                                    |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `bun run build`                                                    | `tsc -b` 产出类型，再对 `packages/*` 逐个 `vp build` 打包 dist                          |
| `bun run test`                                                     | `vp test run`，跑全部单测与量化基准回归（吃 workspace 源码）                            |
| `bun run test:changed`                                             | 按 git 改动映射受影响包，只跑相关测试                                                   |
| `bun run check`                                                    | `vp check`：oxfmt + oxlint + tsgolint 类型检查三合一                                    |
| `bun run lint`                                                     | `vp lint` + `bun run check:deps`                                                        |
| `bun run fmt` / `bun run fmt:check`                                | 格式化写入 / 只检查                                                                     |
| `bun run check:deps`                                               | 校验 `packages/grid` 与 `packages/table` 对 `@visactor/*` 零依赖                        |
| `bun run check:exports`                                            | 先构建再执行，验证各包产物、类型声明、四个发布入口及跨入口共享的引擎实例                |
| `bun run changeset`                                                | changesets CLI（发版流程中不推荐交互式使用，见下文）                                    |
| `bun run release`                                                  | 发版准备：检查 → changeset version + install → test/build/check:exports → commit → push |
| `cd playground && bun run dev`                                     | 启动 playground（React + Vite MPA）                                                     |
| `cd apps/print-form-designer && bun run dev`                       | 启动打印表单设计器的前后端                                                              |
| `cd apps/smart-table && bun run dev`                               | 启动多维数据台的前后端                                                                  |
| `bun run docs:dev` / `bun run docs:build` / `bun run docs:preview` | 开发、构建和预览 VitePress 文档站                                                       |

::: tip 收尾口径
日常任务交付前执行 `bun run lint` 和 `bun run test:changed`。`bun run release` 在本地执行全量测试，发版 CI 排除性能基准。
:::

## 测试规范

- 单测放在包内 `packages/<pkg>/tests/`，与 `src/` 平级，子目录结构镜像源码；测试专用辅助（fake/stub）放 `tests/testing/`。禁止把测试与源码混放。
- 文件命名 `*.test.ts`。
- 默认测试环境是 `node`（根配置统一声明）。需要 DOM 的文件在文件头加：

```ts
// @vitest-environment happy-dom
```

happy-dom 比 jsdom 快；禁止改回全量 DOM 默认。

- 测试解析一律走 `exports` 的 `dev` 条件，吃 workspace 源码，不吃可能陈旧的 `dist` 产物。
- `fileParallelism: false`：量化基准需要独占 CPU，不要另行引入并行负载。
- `bun run test:changed` 先按 `packages/<pkg>/`、`apps/<app>/` 和 `playground/` 选择测试范围，再跳过其余 Markdown、`.agents/`、`agent-docs/` 和 `docs/` 改动。根级配置或锁文件等改动触发全量测试。
- 渲染相关行为除单测外，用浏览器冒烟验证：

```bash
node playground/scripts/smoke.mjs
```

该脚本构建 + preview 并在页内断言，依赖全局 playwright-cli。

## 包导出规范

- 各包从 `src/index.ts` 显式具名导出公共 API，禁止用 `export *` 转售依赖包。内部包提供 `types`、`dev` 和 `import` 条件。`@infinitable/sheet/io` 的开发入口是 `src/io.ts`。
- 发布包 `infinitable` 提供 `types` 和 `import` 条件。主入口、`./sheet`、`./sheet/io` 和 `./pivot` 分别对应 `src/index.ts`、`src/sheet.ts`、`src/sheet-io.ts` 和 `src/pivot.ts`。详见[发布入口](/api/#发布入口)。
- 增删导出时同步更新 `packages/infinitable/tests/public-surface.test.ts` 中对应入口的快照。执行 `bun run build` 后运行 `bun run check:exports`，验证 JS 和类型产物可由外部项目直接使用。
- 通用工具优先取 `@cat-kit/core`；表格域专用工具出现时再议落地位置。

## 性能回归门禁

量化基准并入统一测试入口，没有独立 bench 命令：

- 用例：`playground/src/bench/headless.test.ts`。
- 浏览器入口：`playground/bench.html`。
- 运行：任何一次 `bun run test` / `bun run test:changed` 命中 playground 时都会执行。
- 未达标即测试失败，性能回归不允许进 `main`。
- 阈值是按 M 系列 macOS 基线设定的绝对值，属本机门禁：`bun run release` 发版前全量执行；发版 CI 的测试步骤排除 `playground/src/bench`（共享 runner 慢 3~5 倍，绝对吞吐阈值必挂）。
- 报告与 JSON 基线落档 `playground/results/`，保留最近 30 份。

当前阈值（`playground/src/bench/thresholds.ts`）：

| 指标                                  | 阈值            |
| ------------------------------------- | --------------- |
| TTFF P50（固定尺寸）                  | `≤ 80ms`        |
| 稳态滚动帧率                          | `≥ 55fps`       |
| 滚动/交互期间 body 层 `full` 失效次数 | `0`             |
| 每帧 body 失效面积 / 视口面积         | `≤ 1`           |
| sheet 切换全量重建均值                | `≤ 10ms`        |
| sheet 逐格写吞吐                      | `≥ 190 ops/ms`  |
| sheet 大块粘贴 500 格                 | `≤ 5ms`         |
| sheet 冻结切换均值                    | `≤ 0.2ms`       |
| sheet 大批量初始化写合计吞吐          | `≥ 2500 ops/ms` |

性能相关改动先看[渲染管线与失效模型](/guide/rendering-pipeline)与[性能与虚拟滚动](/guide/performance)，避免引入整层重绘或按数据量线性增长的路径。

## 发版流程

发版规范为 changesets + CI，发布分支 **main**，唯一发布物是 `infinitable`。

流程要点：

1. 确认工作区干净、在 `main`、`git pull --rebase` 不落后。
2. 准备 changeset：在 `.changeset/` 写 `<slug>.md`：

   ```markdown
   ---
   'infinitable': patch
   ---

   fix: 修复 xxx
   ```

   不要跑交互式 `bun run changeset`。

3. 执行 `bun run release`：依次完成前置检查（含可发布包与版本占用查询）、changeset version、`bun install`、全量 `bun run test` / `build` / `check:exports`、commit、push。支持 `--dry-run` 演练（跑完检查后回滚工作区）与 `--force` 跳过分支检查。
4. push 触碰 `packages/*/CHANGELOG.md` 后自动触发 `.github/workflows/release.yml`：
   - `bun install --frozen-lockfile` → `bun run test`（排除性能基准）→ `bun run build` → `bun run check:exports`；
   - 剥离发布清单的 workspace devDependencies；
   - 经 npm trusted publishing（OIDC、provenance）发布；
   - 成功后推送 `infinitable@X.Y.Z` tag 并建同名 GitHub Release（正文取 CHANGELOG 对应版本段）。

禁止事项：

- 本地 `npm publish`。
- 推 `v*` tag 触发发版（旧流程已作废）。
- 流式 watch CI；轮询 run 状态到结束即可，发布是否成功以 `npm view infinitable@X.Y.Z version` 为准。

## 代码风格

- 格式化与 lint 统一由根 `vite.config.ts` 的 vite-plus 配置驱动：`oxfmt` + `oxlint` + `tsgolint`。
- oxfmt：单引号、无分号、`printWidth: 100`；忽略 `docs/**`、`agent-docs/**`、`.agents/**`、`AGENTS.md`。
- oxlint：启用 typescript / unicorn / oxc / vitest 插件，`correctness` 为 error；`typeAware` 与 `typeCheck` 开启，`vp check` 即静态检查统一入口，`tsc -b` 只在 build 链产出 d.ts。
- TypeScript：`strict`、`noUncheckedIndexedAccess`、`verbatimModuleSyntax`、`noEmit`。
- 命名：包名 `@infinitable/<name>`，目录 `packages/<name>`；文件 kebab-case；类型/类 PascalCase；变量/函数 camelCase。
- 注释与文档用中文。
- 禁止引入任何 `@visactor/vrender*` / `@visactor/vutils` 等旧引擎依赖；`packages/grid` 与 `packages/table` 对 `@visactor/*` 零依赖由 `check:deps` 双向校验。

提交前至少确认：

```bash
bun run lint
bun run test:changed
```

## 相关

- [快速开始](/guide/getting-started)：从外部使用者视角接入 `infinitable`。
- [架构总览](/guide/architecture)：分层、失效模型与包边界。
- [ListTable API](/api/list-table)：改引擎或写示例时对照公共面。
