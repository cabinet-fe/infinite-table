# infinitable

高性能 canvas 表格引擎：多层 canvas 失效驱动渲染 + 全量虚拟滚动，为替代 [VisActor VTable](https://github.com/VisActor/VTable) 而生。10 万到 100 万行数据下，首次渲染、滚动与写入性能不随数据量劣化，最小构建 gzip 体积仅 **61.4KB**。

| 导入路径               | 主要能力                                                          |
| ---------------------- | ----------------------------------------------------------------- |
| `infinitable`          | Canvas 渲染、网格、引擎装配协议、`ListTable`、公式和官方插件      |
| `infinitable/sheet`    | `Workbook`、`Sheet`、命令、公式重算和 `SheetGrid`                 |
| `infinitable/sheet/io` | XLSX 与 CSV 导入导出、工作簿快照替换                              |
| `infinitable/pivot`    | `PivotGrid` 透视表和 `PivotModel` 聚合模型                        |
| `infinitable/gantt`    | 独立甘特引擎：UTC 排期、工作日历、依赖/冲突预览提交和 `GanttGrid` |

`infinitable/gantt` 与主入口分离，不实现 `EngineAssembly`，不参与共享 `engine` chunk、插件和打印协议；完整接入示例见 [甘特引擎文档](https://github.com/cabinet-fe/infinite-table/blob/main/docs/gantt.md)。

## 安装

```bash
npm i infinitable @cat-kit/core
```

## 快速开始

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

数据可通过 `records` 数组、`model`（如 `new SheetModel(1000, 2)`）或 `rowCount` 加 `resolveDisplayValue` 提供。

## 核心特性

- **虚拟窗口 O(1)**：构造与首次渲染只处理可视区，数据量 ×10 指标几乎不变（100 万行 TTFF 16.7ms）。
- **多层 canvas + 区域失效**：ground/body/media/sky 四层画布，滚动收敛为单条 band 失效，无全量重绘路径；拖滚动条大幅跳转不退化。
- **模型直挂**：`SheetModel` 支持按格读写，`batchUpdate` 合并批量更新产生的重绘请求。
- **Excel 式交互**：选区/填充/hover/行列 resize/键盘导航/触控惯性滚动/编辑器注册表/冻结/合并单元格。
- **图表格位图路由**：Chart.js 离屏出图经 cell 级 MediaCache LRU blit 上屏，滚动滚回命中直贴无闪。
- **公式引擎**：A1 解析/Pratt 求值/内置函数/依赖图增量重算，四则与聚合走精确计算（`0.1+0.2 === 0.3`）。

## 性能对比：infinitable vs @visactor/vtable

同一页面、同一数据（10 万 / 100 万行 × 20 列）、同视口，对称跑序取均值：

| 口径     | infinitable | VTable 1.26.8 |
| -------- | ----------- | ------------- |
| minified | **230.1KB** | 2076.3KB      |
| gzip     | **61.4KB**  | 514.8KB       |

完整 20 项指标（TTFF/滚动 FPS/写入吞吐/整表重建，17/22 项领先 0 项落后）见 [仓库 README](https://github.com/cabinet-fe/infinite-table)。

## License

MIT
