# 统一发布包（infinitable）

[infinitable](../packages/infinitable/package.json) 是仓库唯一公开的 npm 包。它将九个内部包的公共能力组合为五个 ESM 入口。构建与验证分别由 [构建配置](../packages/infinitable/vite.config.ts) 和 [导出检查](../scripts/check-package-exports.mjs) 定义。

返回 [architecture.md](./architecture.md)

## 在整体架构中的位置

仓库按模块开发，使用者通过同一个 npm 包版本获取列表、电子表格、透视表和甘特能力。

| 包 | 仓内身份 | 发布归宿 |
| --- | --- | --- |
| `@infinitable/render` | 渲染底座 | 打进 dist 共享 engine chunk |
| `@infinitable/grid` | 共享网格内核 | 打进 dist 共享 engine chunk |
| `@infinitable/protocol` | 装配协议（纯类型） | 类型并入 dist/types/protocol，运行时零体积 |
| `@infinitable/table` | ListTable 引擎 | 打进 dist 共享 engine chunk |
| `@infinitable/formulas` | 公式引擎 | 主入口导出，工作簿复用求值能力，独立于共享 engine chunk |
| `@infinitable/plugins` | 图表、打印和水印 | 主入口导出，Chart.js 按需加载 |
| `@infinitable/sheet` | 电子表格核心 | `infinitable/sheet` 提供模型和视图，`infinitable/sheet/io` 提供文件读写 |
| `@infinitable/pivot` | 透视表引擎 | 经 `infinitable/pivot` 子路径整体打包 |
| `@infinitable/gantt` | 独立甘特排期与视图引擎 | 经 `infinitable/gantt` 子路径独立打包，不并入 `engine` chunk |
| `infinitable` | **本包** | 唯一 npm 发布物（MIT，公开） |

内部包均为私有包。playground、应用、文档站和测试通过内部包的 `dev` 条件解析到源码。发布包只提供 `types` 和 `import` 条件，分别解析到构建后的类型声明与 JavaScript 文件。

## 入口与子路径解剖

| 导入路径 | 源码入口 | 类型声明 | JavaScript |
| --- | --- | --- | --- |
| `infinitable` | [src/index.ts](../packages/infinitable/src/index.ts) | `dist/types/index.d.ts` | `dist/infinitable.js` |
| `infinitable/sheet` | [src/sheet.ts](../packages/infinitable/src/sheet.ts) | `dist/types/sheet.d.ts` | `dist/sheet.js` |
| `infinitable/sheet/io` | [src/sheet-io.ts](../packages/infinitable/src/sheet-io.ts) | `dist/types/sheet-io.d.ts` | `dist/sheet-io.js` |
| `infinitable/pivot` | [src/pivot.ts](../packages/infinitable/src/pivot.ts) | `dist/types/pivot.d.ts` | `dist/pivot.js` |
| `infinitable/gantt` | [src/gantt.ts](../packages/infinitable/src/gantt.ts) | `dist/types/gantt.d.ts` | `dist/gantt.js` |

主入口按名称导出 render、grid、protocol、table、formulas 与 plugins 的公共 API。网格坐标用 `CellAddress`，公式 A1 引用用 `CellRef`。装配协议的 `EngineAssembly`、`EnginePlugin`、`GridReadView` 和 `PainterRegistration` 均为类型。完整符号见 [API 导出清单](../agent-docs/apis/exports.md)。

`./gantt` 是独立入口，不并入主入口 bundle：`GanttScheduler`、`GanttGrid`、`GanttRowLayout`、`TaskIndex`、`TimeAxis`、`scheduleWork` 与主题常量等全部具名转出；它不实现 `EngineAssembly`，不依赖 `ListTable`，也不参与共享 `engine` chunk、插件和打印协议。接入见 [甘特引擎](./gantt.md)。

## 打包策略走读

在根目录执行 `bun run build`。`tsc -b` 先生成各包声明，Vite+ 再构建各包。发布包的 `devDependencies` 声明九个内部包，构建时读取它们的 `dist` 产物。

- `manualChunks` 将 render、grid 和 table 放入同一个 `engine` 文件。主入口、`./sheet` 和 `./pivot` 引用相同的类，跨入口的 `instanceof` 判断有效；`./gantt` 不依赖 ListTable，单独产出 `dist/gantt.js`，不并入 `engine` chunk。
- formulas 单独打包。公式和透视聚合使用的 `@cat-kit/core` 是外部 peer 依赖，共享引擎可以独立加载。
- `hucre` 随 `./sheet/io` 加载。只使用工作簿和表格视图时，应用可省去文件解析代码。图表按需动态加载 Chart.js，构建检查见 [assert-chart-chunk.mjs](../packages/plugins/scripts/assert-chart-chunk.mjs)。

npm 发布内容由 `files` 限定为 `dist/*.js` 与 `dist/types` 下的声明，排除 `.tsbuildinfo`。历史体积对比见 [仓库 README](../README.md)。

## 类型装配（scripts/build-types.mjs）

[build-types.mjs](../packages/infinitable/scripts/build-types.mjs) 在发布包的 JS 构建完成后装配类型树。

1. 将各内部包的 `dist/types` 复制到发布包的 `dist/types/<pkg>/` 并移除构建缓存。
2. 把声明中的 `@infinitable/*` 模块标识符改为相对路径。包入口指向 `<pkg>/index.js`，`@infinitable/sheet/io` 指向 `sheet/io.js`。TypeScript 据此解析相邻的 `.d.ts`。
3. 对五个纯具名导出的源码入口应用同一改写，生成上表中的五份入口声明（含 `gantt.d.ts`）。

## 守卫契约

### scripts/check-package-exports.mjs（空项目消费冒烟，根 `bun run check:exports`）

以外部消费者姿态（无 dev 条件 → import → dist；happy-dom 无头 DOM 垫片）逐项校验，CI 发布前必跑：

| # | 守什么 | 怎么守 |
| --- | --- | --- |
| 1 | 产物齐备 | 10 包各校验 `dist/<pkg>.js` + `dist/types/index.d.ts` 存在 |
| 2 | dist 可消费 | 无头 `createRenderHost`（注入假画布/帧调度）+ `new ListTable` → 提交 full 失效 → flush 帧 → `getCellText(0,0)` 取值正确 |
| 3 | plugins 插件工厂 | `createChartPlugin`/`createWatermarkPlugin`/`createPrintPlugin` 均为函数；`createSheetPlugin` 不应存在（sheet 已独立成包） |
| 4 | formulas 求值 | `evaluate('0.1+0.2')` 严格等于 0.3（@cat-kit/core 精确计算）；内置函数 ≥47 个 |
| 5 | 发布包自包含 | `dist/infinitable.js` 源文本无 `@infinitable/` 残留；`dist/types/**/*.d.ts` 无 from/import 裸说明符残留 |
| 6 | `./sheet`、`./sheet/io` | 无头建簿求值，XLSX 导出后再导入，验证返回对象与 `./sheet` 共享 `Workbook` 类 |
| 7 | `./pivot` | 无头交叉聚合，校验总计、小数求和及平均值 |
| 8 | `./gantt` | 校验 `dist/types/gantt.d.ts` 与 `dist/gantt.js` 可导入 `GanttGrid`/`GanttScheduler`/`GanttRowLayout`/`TimeAxis`，且独立 bundle 无 `@infinitable/*` 裸引用（不要求共享 `engine` chunk） |
| 9 | 跨入口类身份 | 校验唯一的 `engine` 文件由主入口、`./sheet` 和 `./pivot` 共享，检查引擎、合并区和错误类型的 `instanceof` 以及 `@cat-kit/core` 的依赖边界 |

### tests/public-surface.test.ts（公开面冻结）

防 API 漏售/私售的快照测试（vitest，`vp test run` 覆盖）：

- 对主入口及 `./sheet`、`./sheet/io`、`./pivot`、`./gantt` 分别用 `Object.keys` 读取值导出，和各自的显式快照核对。
- **类型导出**运行时不可见，用源码解析断言（解析 `export { }` / `export type { }` 块，`as` 取对外名），并以「解析值导出 == 运行时 keys」交叉校验解析器不脱靶。
- 每个入口单独断言源码不含 `export *`（星号转售禁令——防内部实现经星号泄漏成事实 API）。`./gantt` 的测试另断言主入口源码不含 `@infinitable/gantt`，确保甘特导出面与主入口分离。

## 示例集

使用 npm 安装后，按需从以下入口导入。浏览器示例中的 `container` 为页面上的表格容器。

### 1. 安装与最小 ListTable

```bash
npm i infinitable @cat-kit/core
```

```ts
import { ListTable, createRenderHost } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#table')!
const host = createRenderHost({ width: 1280, height: 720, container })

const table = new ListTable({
  width: 1280,
  height: 720,
  host,
  columns: [
    { field: 'name', title: '名称', width: 160 },
    { field: 'score', title: '分数', width: 100 },
  ],
  records: Array.from({ length: 100_000 }, (_, i) => ({ name: `行 ${i}`, score: i })),
})
table.destroy() // 卸载时
```

### 2. 数据三形态与模型直挂

`records` 数组 / `model`（TableModel 直挂，按格 O(1) 读写）/ `rowCount + resolveDisplayValue` 钩子：

```ts
import { ListTable, SheetModel, createRenderHost } from 'infinitable'

const model = new SheetModel([['季度', '营收'], ['Q1', 1200], ['Q2', 1800]])
const table = new ListTable({
  width: 640, height: 320, host: createRenderHost({ width: 640, height: 320, container }),
  columns: [{ title: 'A', width: 120 }, { title: 'B', width: 120 }],
  model, // 开箱可编辑，写值同步通知引擎增量失效
})
model.setCellValue(1, 1, 2000) // 直接改模型，视口内格自动重绘
```

### 3. `infinitable/sheet` 子路径（建模 + 公式 + xlsx 导出）

```ts
import { Workbook } from 'infinitable/sheet'
import { exportWorkbookXlsx } from 'infinitable/sheet/io'

const workbook = new Workbook()
const sheet = workbook.activeSheet
sheet.setCellValue({ row: 0, col: 0 }, 21)
sheet.setCellFormula({ row: 0, col: 1 }, '=A1*2')
sheet.getCellData({ row: 0, col: 1 }) // { v: 42, ... }

const bytes = await exportWorkbookXlsx(workbook)
```

表格组件装配用 `SheetGrid`（经装配协议消费 table 引擎）：

```ts
import { SheetGrid } from 'infinitable/sheet'

const grid = new SheetGrid({ sheet, container, width: 800, height: 480 })
// grid.getTable() 取内部 ListTable 引擎（见示例 8 的 instanceof 契约）
```

### 4. `infinitable/pivot` 子路径

```ts
import { PivotGrid } from 'infinitable/pivot'

const pivot = new PivotGrid({
  container,
  dimensions: [
    { key: 'status', title: '状态', width: 120 },
    { key: 'priority', title: '优先级', width: 100 },
  ],
  measures: [{ key: 'amount', title: '金额和', field: 'amount', agg: 'sum', width: 120 }],
  records: [
    { status: '已完成', priority: '中', amount: 1 },
    { status: '已完成', priority: '低', amount: 2 },
    { status: '待启动', priority: '中', amount: 3 },
    { status: '待启动', priority: '低', amount: 4 },
  ],
})
pivot.getRecordCount()   // 4
pivot.getCellValue(2, 5) // 总计 10
```

### 5. 水印、打印与图表

`ListTable` 通过 `plugins` 或 `use` 挂载水印和打印插件，打印插件可以从 `capabilities.gridRead` 读取表格。`createChartPlugin` 提供 `resolveCellChart` 回调，构造表格时传入。实例与卸载方式见 [装配协议](./engine-assembly-protocol.md)。

### 6. 主题定制

```ts
import { ListTable, extendsTheme, type TableTheme } from 'infinitable'

// 构造期：ThemeOverride 深覆盖默认主题（未给的 token 继承）
const table = new ListTable({
  width: 640,
  height: 320,
  hostOptions: { container },
  columns: [{ field: 'name', title: '名称', width: 160 }],
  records: [{ name: '季度报表' }],
  theme: { header: { background: '#1f2937', color: '#f9fafb' }, rowHeight: 40, linkColor: '#2563eb' },
})

// 运行时：updateTheme 以当前生效主题为 base 累积覆盖，自动重建场景并整层失效
table.updateTheme({ body: { color: '#374151' } })

// 独立派生主题对象（跨实例共享 token 时）
const dark: TableTheme = extendsTheme({ underlayBackgroundColor: '#111827' })
table.getTheme() // 读当前生效主题
```

### 7. SSR / 无头测试环境（bun、vitest）

引擎构造与出图不依赖真实浏览器 DOM：`ListTableOptions.doc` 接受 `CanvasDocSource`（`createElement('canvas')` 最小面）注入替身；无头冒烟的正典形态即 `scripts/check-package-exports.mjs` 的做法——happy-dom 垫 `window`/`document`/`ResizeObserver`，画布 2d 上下文给 null（引擎各消费点容忍），注入式帧调度手动 flush：

```ts
// vitest / bun 无头：不装真实 canvas 也能建表、失效、取值（happy-dom 为根 devDependency）
import { Window } from 'happy-dom'
import { ListTable, createRenderHost } from 'infinitable'

// SheetGrid/PivotGrid 构造才需要 DOM 垫片；纯 ListTable 只需注入式画布与帧调度
const domWindow = new Window({ url: 'http://localhost/' })
globalThis.document = domWindow.document
if (typeof domWindow.ResizeObserver === 'function') globalThis.ResizeObserver = domWindow.ResizeObserver

const scheduled: Array<() => void> = []
const host = createRenderHost({
  width: 400, height: 200,
  createCanvas: () => ({ width: 0, height: 0, getContext: () => null }), // 假画布
  scheduleFrame: (cb) => { scheduled.push(cb); return scheduled.length },
  cancelFrame: () => {},
})
const table = new ListTable({ width: 400, height: 200, host, columns: [{ field: 'name' }], records: [{ name: 'r0' }] })
table.host.submitInvalidation('body', { type: 'full' })
for (const task of scheduled.splice(0)) task() // flush 一帧
table.getCellText(0, 0) // 'r0'
```

SSR（Node 无 `document`）另加 `doc: { createElement: () => stubCanvas }` 注入文档源替身即可构造并出图。

### 8. 跨入口 instanceof 一致性（共享 engine chunk 的存在理由）

下游常从主入口拿 `ListTable` 做类型判断、从子路径拿领域组件——两处必须看到同一个类：

```ts
import { ListTable, MergeOverlapError } from 'infinitable'
import { SheetGrid, Workbook } from 'infinitable/sheet'

const grid = new SheetGrid({ sheet: new Workbook().activeSheet, container, width: 400, height: 300 })
const engine = grid.getTable()
if (!(engine instanceof ListTable)) throw new Error('引擎类来自不同的构建副本')

try {
  engine.setMergeCells([{ startCol: 0, startRow: 0, endCol: 2, endRow: 2 }])
  engine.addMergeCell({ startCol: 1, startRow: 1, endCol: 3, endRow: 3 })
} catch (error) {
  error instanceof MergeOverlapError // true：若引擎副本分裂，这里恒 false
}
```

该契约由构建配置（`manualChunks` 钉 `engine` chunk）+ `check-package-exports.mjs` 第 9 条（结构面 + 运行面）双重守卫。

### 9. 版本升级与 changeset 消费视角

版本流由 changesets 驱动（见下节），下游视角：CHANGELOG 逐版本列出 commit 级变更（如 `0.3.1` 的「feat(print): 横向分页、rowRange/colRange、自定义百分比缩放」）；minor 含新能力、patch 为修复，`0.3.0` 这类公共面收缩（移除从未实现的 API）也会以 minor + 说明明示。升级即常规 semver：

```bash
npm i infinitable@latest        # 跟最新
npm i infinitable@0.3           # 锁 0.3.x
npm view infinitable versions   # 查已发布版本（CI 幂等发布，无空版本）
```

### 10. `infinitable/gantt` 子路径（独立甘特）

```ts
import { GanttGrid, GanttScheduler } from 'infinitable/gantt'

const canvas = document.createElement('canvas')
const ctx = canvas.getContext('2d')!
const scheduler = new GanttScheduler({
  tasks: [{ id: 't1', label: '任务', start: Date.UTC(2026, 0, 5), end: Date.UTC(2026, 0, 6) }],
})
const grid = new GanttGrid({ scheduler, ctx, width: 800, height: 360 })
grid.destroy()
```

`./gantt` 不并入主入口，不消费 `ListTable` 或 `EngineAssembly`；左栏 DOM、行高回传、拖动事件与主题自绘见 [甘特引擎](./gantt.md)。

## 发版流程走读（内部流程视角）

> 本节是仓库内部发版流程（`scripts/release.ts` + `.github/workflows/release.yml`）的文档化走读；规范 A：公开 npm，一切 publish 由 CI 完成，本地只准备并触发。

本地（发版分支 main）：

1. 前置：`git status --porcelain` 干净、在 main、`git pull --rebase` 不落后。
2. 确认待处理 changeset `ls .changeset/*.md`；没有就手写（不跑交互式 CLI）并 commit `chore: add changeset`：

   ```markdown
   ---
   "infinitable": patch
   ---

   fix: 修复 xxx
   ```

3. `bun run release`（= `bun run scripts/release.ts`）五阶段：前置检查（工作区干净、在 main、不落后、可发布包已存在于 npmjs）→ `changeset version` + `bun install` + 版本占用检查 → `bun run test` / `build` / `check:exports`（与 CI 同一套命令）→ commit（`chore(release): 发布 vX.Y.Z`）→ push。`--dry-run` 跑完前四阶段后回滚工作区，不提交；`--force` 跳过分支检查。

远端 CI（release.yml，由 push main 触碰 `packages/*/CHANGELOG.md` 自动触发，亦可 workflow_dispatch；仅允许 main）：

| 步骤 | 内容 |
| --- | --- |
| 1 | bun 1.4.2 + Node 24 + 固定 npm@11（trusted publishing 需 ≥11.5.1） |
| 2 | `bun install --frozen-lockfile` → `bun run test`（CI 排除 `playground/src/bench` 性能基准：绝对吞吐阈值按 M 系列 macOS 基线设定，共享 runner 慢 3~5 倍必挂，基准由 `bun run release` 发版前在本机全量执行）→ `bun run build`（tsc -b + 全部 `packages/*` vp build，含 build-types.mjs 类型装配与 assert-chart-chunk）→ `bun run check:exports`（上表 9 条守卫） |
| 3 | `scripts/release/normalize-manifest.ts` 剥离 devDependencies（全是 `workspace:*` 内部包，无法发布；dist 已自包含），并校验依赖字段无 `workspace:` / `catalog:` 残留。CI 专用临时改动，不落库 |
| 4 | `changesets/action/publish@v2` → `changeset publish`：npm OIDC trusted publishing 免 token（id-token: write + npmjs.com Trusted Publisher 配置），`NPM_CONFIG_PROVENANCE=true` 带 provenance；发布成功后经 GitHub API 推 `infinitable@X.Y.Z` tag，并以 CHANGELOG 对应版本段为正文建同名 GitHub Release |

幂等：changeset publish 对已在 registry 的同名同版本自动跳过，同 commit 重跑安全。发布是否成功以 `npm view infinitable@X.Y.Z version` 为准。changesets 配置（`.changeset/config.json`）：access public、baseBranch main、commit false、updateInternalDependencies patch。

## 边界与红线

- **唯一发布物**。只有 `infinitable` 公开发布。九个内部包、两个全栈应用、playground 和 website 均为私有工作区。
- **导出范围**。五个入口都使用显式具名导出。增删公开符号时同步更新 `public-surface.test.ts` 的值与类型快照。
- **自包含红线**：dist JS 与类型树不得残留任何 `@infinitable/*` 说明符（check 5）；`./gantt` 独立产物无裸包引用且不并入共享 `engine` chunk（check 8）；跨入口 instanceof 契约不得回退（check 9）；chart.js 不得静态混入主产物（assert-chart-chunk）。
- **甘特隔离**：`./gantt` 不并入主入口，不实现 `EngineAssembly`，也不套用表格引擎的插件与打印协议。
- **playground 不消费 dist**：仓内一律走子包 `dev` 条件吃源码；发布包 dist 只属于 npm 消费者，`check-package-exports.mjs` 是唯一合法的「外部消费者姿态」试用入口。
- **发版红线**：禁止本地 `npm publish`、禁止推 `v*` tag 触发发版（旧路径已作废，tag 形态为 `infinitable@X.Y.Z`）、禁止流式 watch CI（轮询 run 状态到结束，再以 `npm view` 为准）、禁止交互式 changeset CLI；normalize-manifest.ts 勿在本地跑（误跑 `git restore` 恢复）。
- 主题、协议、公式等各层行为契约分别见 [render-engine.md](./render-engine.md)、[grid-kernel.md](./grid-kernel.md)、[engine-assembly-protocol.md](./engine-assembly-protocol.md)、[list-table-engine.md](./list-table-engine.md)、[formulas.md](./formulas.md)、[pivot-engine.md](./pivot-engine.md)、[sheet.md](./sheet.md)、[gantt.md](./gantt.md)；插件接口红线见 [plugin-interface-map.md](./plugin-interface-map.md)。
