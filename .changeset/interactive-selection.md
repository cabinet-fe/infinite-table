---
'infinitable': minor
---

新增 `ListTableOptions.interactiveSelection`：设为 `false` 时指针与键盘不再驱动选区，选区退化为由外部回写的高亮面

关闭后表体拖选 / 点选（含 shift / ctrl 扩展）、行 / 列头与角点拖选全选、方向键 / Tab 移动焦点、填充柄（绘制与命中）一并关闭；`applyExternalSelection` 写入的选区照常绘制与广播。供透视表这类「选区即领域高亮、不需要表格式选区交互」的引擎接管选区。缺省 `true`，行为不变。
