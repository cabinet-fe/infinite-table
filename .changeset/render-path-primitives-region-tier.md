---
'infinitable': minor
---

扩展渲染层窄接口：`RenderContext` 补齐路径原语，失效档 `cell` 更名 `region`，层失效消费策略可按层指定

- `RenderContext` 新增必选成员 `moveTo` / `lineTo` / `bezierCurveTo` / `quadraticCurveTo` / `arc` / `closePath` / `stroke` / `fill`：自绘折线、贝塞尔、排序指示、依赖箭头不再依赖 canvas 特有类型，真实 2D 上下文天然满足。**破坏性**：自定义或测试用的 `RenderContext` 替身需要补齐这些成员，否则类型不通过。
- 失效档类型 `Invalidation` 的 `type` 字面量 `'cell'` 更名 `'region'`。渲染引擎是通用 2D 场景层，不带表格语义；**按 `'cell'` 匹配的代码需要跟着改**。
- `LayerOpts` 新增可选的 `consumption`，建层时指定该层响应哪些失效档：`'regions'`（缺省，按脏区增量补画）、`'band-full-only'`（只响应 band / full 档）、`'always-full'`（响应一切失效但整层重画）。此前策略按层种类硬编码。`ListTable` 各层的策略与此前一致，重绘行为不变。
