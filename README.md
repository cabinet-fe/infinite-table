# infinitable

高性能 canvas 表格引擎：多层 canvas 失效驱动渲染 + 全量虚拟滚动，为替代 [VisActor VTable](https://github.com/VisActor/VTable) 而生。10 万到 100 万行数据下，首次渲染、滚动与写入性能不随数据量劣化，最小构建 gzip 体积仅 **61.4KB**。

## 文档

- 接入与示例见 [VitePress 开发者文档](./website/index.md)，从[快速开始](./website/guide/getting-started.md)进入。
- 引擎设计和模块依赖见 [架构总览](./docs/architecture.md)，按入口查找公开符号见 [API 导出清单](./agent-docs/apis/exports.md)。
- 独立甘特引擎经 `infinitable/gantt` 导出，UTC 排期、工作日历、依赖/冲突预览提交与左 DOM + 右 Canvas 视图见 [甘特引擎](./docs/gantt.md)。

```bash
bun run docs:dev      # 本地开发（热更新）
bun run docs:build    # 构建静态站点
bun run docs:preview  # 预览构建产物
```

## 核心特性

- **虚拟窗口 O(1)**：构造与首次渲染只处理可视区，数据量 ×10 指标几乎不变（100 万行 TTFF 16.7ms）。
- **多层 canvas + 区域失效**：ground/body/media/sky 四层画布，滚动收敛为单条 band 失效，无全量重绘路径；拖滚动条大幅跳转不退化。
- **模型直挂**：`SheetModel` 或自定义 `TableModel` 按格 O(1) 读写，免「批量写全量 setRecords 重放」绕法；`batchUpdate` 大块写收敛单次失效。
- **Excel 式交互**：选区/填充/hover/行列 resize（Excel 口径光标）/键盘导航/触控惯性滚动/编辑器注册表/冻结/合并单元格。
- **图表格位图路由**：Chart.js 离屏出图经 cell 级 MediaCache LRU blit 上屏，滚动滚回命中直贴无闪。
- **插件与扩展**：水印和打印通过 `use` 挂载，图表通过 `resolveCellChart` 接入表格。
- **甘特排期与视图**：独立 `infinitable/gantt` 子路径提供 UTC 工作日历排期、FS 依赖间隔、资源冲突预览/提交，以及左栏 DOM + 右侧 Canvas 共用帧快照的 `GanttGrid`；不并入主入口，也不复用表格的 `EngineAssembly` 与打印协议。

## 性能对比：infinitable vs @visactor/vtable（历史实测采样）

> 下表为 2026 年 9 月的历史采样。当前性能回归随 `bun run test` 运行，也可在 playground 的 `bench.html` 中交互测试。

同一页面、同一数据（10 万 / 100 万行 × 20 列）、同视口（1280×720、行高 32、列宽 100、无冻结、双方默认主题、公开 API 直调）。每个规模按 `[本仓, VTable, VTable, 本仓]` 对称跑序各 2 轮取均值。「快 N×」= VTable 耗时 / 本仓耗时（吞吐类反之），±5% 内记持平。

### 最小构建体积

| 口径     | infinitable | VTable 1.26.8 | 对比        |
| -------- | ----------- | ------------- | ----------- |
| minified | **230.1KB** | 2076.3KB      | **快 9.0×** |
| gzip     | **61.4KB**  | 514.8KB       | **快 8.4×** |

主入口 `dist/infinitable.js` 及其共享 engine chunk（`bun run build` 产物，2026-10 实测，chart 懒加载分包不计），minified 为两文件字节数和；gzip 按产物文件分别以 `gzip -c` 压缩求和。

### 10 万行 × 20 列（领先 8 / 10 项）

| 指标                     | infinitable    | VTable     | 对比     |
| ------------------------ | -------------- | ---------- | -------- |
| 构造耗时 P50             | **1.70ms**     | 26.85ms    | 快 15.8× |
| 单次大幅跳转 JS 耗时 P95 | **1.45ms**     | 11.10ms    | 快 7.7×  |
| 逐格写吞吐               | **316 ops/ms** | 127 ops/ms | 快 2.5×  |
| 首次渲染时间（TTFF）P50  | **17.15ms**    | 29.90ms    | 快 1.7×  |
| 整表重建（构造 + 首帧）  | **18.00ms**    | 27.82ms    | 快 1.6×  |
| 滚动调用 JS 耗时 P95     | **0.80ms**     | 1.05ms     | 快 1.3×  |
| 批量写 2000 格           | **16.10ms**    | 18.05ms    | 快 1.1×  |
| 滚动帧间隔 P95           | **17.15ms**    | 18.25ms    | 快 1.1×  |
| 稳态滚动 FPS             | 60.0           | 60.0       | 持平     |
| 快速拖滚动条 FPS         | 60.1           | 59.5       | 持平     |

### 100 万行 × 20 列（领先 7 / 10 项）

| 指标                     | infinitable    | VTable     | 对比    |
| ------------------------ | -------------- | ---------- | ------- |
| 单次大幅跳转 JS 耗时 P95 | **1.25ms**     | 10.25ms    | 快 8.2× |
| 构造耗时 P50             | **12.00ms**    | 42.30ms    | 快 3.5× |
| 逐格写吞吐               | **360 ops/ms** | 144 ops/ms | 快 2.5× |
| 首次渲染时间（TTFF）P50  | **16.70ms**    | 44.70ms    | 快 2.7× |
| 整表重建（构造 + 首帧）  | **17.27ms**    | 45.30ms    | 快 2.6× |
| 滚动调用 JS 耗时 P95     | **0.85ms**     | 1.00ms     | 快 1.2× |
| 滚动帧间隔 P95           | **17.30ms**    | 18.20ms    | 快 1.1× |
| 稳态滚动 FPS             | 60.0           | 60.0       | 持平    |
| 快速拖滚动条 FPS         | 60.2           | 60.4       | 持平    |
| 批量写 2000 格           | 16.10ms        | 16.85ms    | 持平    |

### 关键结论

- **全量合计 17 / 22 项领先、0 项落后**（另 5 项持平）。
- **数据量 ×10，首次渲染与整表重建几乎不变**（TTFF 17.15 → 16.70ms、重建 18.0 → 17.3ms），VTable 从 29.9ms 劣化到 44.7ms（+50%）、重建 27.8 → 45.3ms——规模越大优势越大。
- **体积显著更小**：gzip 61.4KB vs 514.8KB（约 1/8）。
- FPS 持平项为测试机（Apple Silicon Chrome）上两库均满帧的真实反映；帧预算敏感场景（低端机、大步长滚动）的差距体现在「滚动调用 JS 耗时」与「跳转 JS 耗时」上。

> 采样环境：macOS（Apple Silicon）Chrome headless · VTable 1.26.8 · 本仓 git `21c6a25` · 2026-09-28。

## 复现基准

```bash
bun run test             # 全仓测试 + 量化基准回归（headless）：TTFF / 滚动 FPS / 失效面积 / sheet / 图表格 10 场景防回归
node playground/scripts/smoke.mjs  # 在仓库根目录执行浏览器冒烟自检，依赖全局 playwright-cli
```

playground 本地开发：`cd playground && bun run dev`（示例总览 + 架构分层与场景走读 + 甘特计划 `#/gantt` + 量化基准 `bench.html` / 甘特量测 `gantt-bench.html?scenario=flat-100k&autorun=1` 与冒烟自检）。甘特量测页可切换 `scenario=flat-1m`、`dense-100k`，计时口径与适用范围见 [docs/gantt.md](./docs/gantt.md)，仅报告当前机器当次采样。

## 快速开始

```bash
bun add infinitable @cat-kit/core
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
```

数据三形态任选：`records` 数组 / `model`（如内置 `SheetModel` 坐标模型直挂）/ `rowCount` + `resolveDisplayValue` 钩子。交互接线（滚轮 `scrollBy`、编辑器、主题派生）与万行级完整示例见 `playground`。

## 仓库结构

- `packages/` 中的 `render`、`grid`、`protocol`、`table`、`formulas`、`plugins` 提供主入口能力。`sheet`、`pivot` 和独立的 `gantt` 提供领域引擎；统一发布包 [infinitable](./packages/infinitable/README.md) 另有 `infinitable/sheet`、`infinitable/sheet/io`、`infinitable/pivot` 和 `infinitable/gantt` 四个子路径。
- `apps/` 包含打印表单设计器 [print-form-designer](./apps/print-form-designer/) 和多维数据台 [smart-table](./apps/smart-table/DESIGN.md)。进入应用目录执行 `bun run dev` 可启动前端和后端。
- `playground/` 提供示例、架构走读和性能基准，`website/` 提供开发者文档站。

## 开发

```bash
bun install
bun run build       # tsc -b（d.ts 产物）+ 各包 vite 库构建
bun run test        # vitest（含 headless 量化基准回归，一律吃 workspace 源码）
bun run check       # vp check：oxfmt + oxlint + tsgolint 类型检查三合一
bun run lint        # vp lint + core 依赖检查
bun run test:changed # 根据 Git 改动运行相关测试
bun run check:exports # 构建后核对发布入口和类型声明
```

MIT License。
