---
'infinitable': minor
---

新增底部冻结行：`ListTableOptions.frozenBottomRowCount` 在数据区底部钉固 N 行独立于数据行的区域（`bottomRowHeight` 设行高，缺省 0），适合放汇总行；`setFrozenBottomRowCount` 可运行时调整数量

- 底部冻结格的自定义渲染与样式：`resolveBottomCellRenderer` / `resolveBottomCellStyle`；底部行头格对应 `resolveBottomRowHeaderRenderer` / `resolveBottomRowHeaderStyle`。
- `onBottomCellClick` 订阅底部冻结格单击，`getBottomCellRelativeRect` 读取其视口矩形。

新增列头交互样式与热区：

- `ListTableOptions.resolveColHeaderStyle` 覆盖列头样式，`resolveColHeaderRenderer` 自定义列头渲染。
- `resolveColHeaderRegions` 在列头内声明独立按钮 / 热区（`ColHeaderHitRegion`），点击命中热区不触发整列选中；`onColHeaderClick` 订阅列头单击。

新增局部刷新 API，样式或数据变化不再整表重绘：`refreshCell(col, row)` 刷新单格（被合并覆盖的坐标路由到主格），`refreshColHeader(col)` / `refreshColHeaders()` 刷新列头，`refreshBottomCell(col, row)` / `refreshBottomRow(row)` 刷新底部冻结格。可视窗口外的目标安全跳过。

构造选项新增 `rowHeights`：逐行高度覆盖在首次布局计算前生效。
