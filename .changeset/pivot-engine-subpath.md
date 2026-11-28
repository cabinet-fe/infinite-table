---
'infinitable': minor
---

新增透视表引擎，经子路径 `infinitable/pivot` 发布：`PivotGrid` 以行 / 列维度树 × 度量聚合矩阵呈现交叉表，渲染与交互复用表格引擎

```ts
import { PivotGrid } from 'infinitable/pivot'

const pivot = new PivotGrid({
  container,
  dimensions: [{ key: 'region', title: '地区', width: 120 }],
  measures: [{ key: 'sales', title: '销售额', field: 'amount', agg: 'sum', width: 140 }],
  records,
})
```

- 行维度是多列树形布局（同组跨行合并，可折叠），列维度是多级表头；度量支持 `sum` / `count` / `avg` / `min` / `max` 聚合，可选总计行，双击数据格可订阅下钻事件。
- 运行时改结构不重建实例：`setRowDimensions` / `setColumnDimensions` / `setMeasures` 改勾选序列，`updateMeasure` 改聚合方式、标题与列宽，`setRecords` 换数据，`setDimensions` / `setMeasurePool` 原地替换维度池与度量池（已勾选但失效的项自动回落）。`expandAll` / `collapseAll` / `toggleNode` 控制折叠，`setShowGrandTotal` 开关总计行并保留折叠态与列宽。
- `sum` / `avg` 按十进制精确计算，`0.1 + 0.2` 得 `0.3`。聚合值缺省按千分位并保留有效小数显示，`setMeasureFormatter` 可按度量自定义格式。
- 实现 `EngineAssembly`：水印、打印等协议插件可直接挂在 `PivotGrid` 上。

同步转出 `PivotModel` 与类型 `PivotGridOptions` / `PivotDimension` / `PivotMeasure` / `PivotAggregator` / `PivotRecord` / `PivotColumn` / `PivotRow` / `PivotCellDrillEvent`。
