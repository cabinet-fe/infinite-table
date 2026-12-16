# 插件化接口面清单（ultra-ui SheetGrid → infinitable）

本清单按 ultra-ui `sheet-core/src/grid/` 使用过的 VTable 接口，列出 `ListTable` 与 `SheetGrid` 的公开接入方式。各节左列为原调用，右侧为 infinitable 的当前接口。

## 红线：零引擎内部 API

- `@infinitable/plugins` 源码从 `@infinitable/protocol`、`@infinitable/grid`、`@infinitable/render` 公共入口导入类型。`@infinitable/table` 用于开发和测试。水印与打印实现 `EnginePlugin`，图表由宿主将 `createChartPlugin()` 返回的 `resolveCellChart` 传给 `ListTableOptions.resolveCellChart`。
- `@infinitable/sheet` 负责模型、命令和 `SheetGrid` 适配。XLSX / CSV 导入导出走 `@infinitable/sheet/io`（发布包为 `infinitable/sheet/io`），`hucre` 在 sheet 包内仅用于文件映射与装配。
- 评审时按各包公共入口核查导入。插件和 sheet 适配层禁止使用引擎内部模块、`@internal` 成员及未导出符号。新增公开面须在对应 spec 的「影响文件」中列出入口文件和新增符号。

## 一、构造 options 回调面（`buildOptions()`）

| ultra-ui（VTable option） | infinitable 对应 | 状态 |
| --- | --- | --- |
| `records` + `columns[]`（field/title/width/style 回调/editor 回调/customLayout 回调） | `ListTableOptions.records/columns`（`ColumnDefine.style` 列级样式、`editor`、`editorMultiline`） | 已有 |
| `customLayout` 按格自定义渲染分发 | `resolveCellRenderer` 按格 hook | 已有 |
| `widthMode: 'standard'` / `defaultRowHeight` | `rowHeight` options / 主题 `rowHeight` token | 已有 |
| `enableLineBreak`（`\n` 强制换行） | 文本管线识别 `\n` 换行 | 已有 |
| `maxCharactersNumber: 50000` | `ListTableOptions.editorMaxLength` / `ColumnDefine.editorMaxLength`（列级优先、options 兜底，未配置不截断） | 已有 |
| `customComputeRowHeight({row})` 稀疏行高 | `getRowHeight` / `setRowHeight` 逐行覆盖，`Sheet` 保存行高与列宽 | 已有 |
| `resize: {columnResizeMode, rowResizeMode}` | `canResizeCol/canResizeRow` 公开 options（替代 VTable `_canResizeRow` 猴补丁） | 已有 |
| `theme: themes.DEFAULT.extends(...)` | `extendsTheme` 派生 + 分区 token（见「四、主题面」） | 已有 |
| `showHeader` | `ListTableOptions.showRowHeader` / `showColHeader` 默认开启，关闭时分别将 `rowHeaderWidth` / `headerHeight` 归零 | 已有 |
| `rowSeriesNumber{width, style}` | `rowHeaderWidth` 几何 + 主题 `rowHeader` 分区 token | 已有 |
| `excelOptions: {fillHandle}` | `ListTableOptions.fillHandle` 控制填充柄。`SheetGrid` 在可编辑时监听 `onFillDragEnd` 生成填充内容，双击操作可由宿主订阅 `onFillHandleDoubleClick` | 已有 |
| `editor` + `editCellTrigger: 'doubleclick'` | `EditorRegistry` 注册表 + 双击触发 + `editCellOnEnter` 开关 | 已有 |
| `frozenRowCount/frozenColCount`（含表头计数） | 构造 options + `setFrozenRowCount/setFrozenColCount` 运行时；注意 ultra-ui 计数含表头，适配时 ±1 | 已有 |
| `keyboardOptions`（Tab/Enter/Ctrl+A/ctrlMultiSelect） | `ListTable` 提供键盘导航、`editCellOnEnter` 和 `ctrlMultiSelect`。`SheetGrid` 在可编辑时启用 Enter 编辑，关闭 Ctrl 加选 | 已有 |
| `customMergeCell(col,row,table)` | 构造 `mergeCells` + `setMergeCells/addMergeCell/removeMergeCell` 运行时替换 | 已有 |
| `hover:{disableHover:true}` | 无对应（hover 行列高亮已移除：表头选区高亮足够，body 悬停无视觉反馈） | 不提供 |
| `eventOptions:{preventDefaultContextMenu:true}` | 引擎无默认菜单，`onContextMenu` 纯事件 | 已有 |

## 二、实例方法/属性面

| ultra-ui SheetGrid 调用 | infinitable 公开 API | 状态 |
| --- | --- | --- |
| `setRecords`（全量重建） | 通过 `model: TableModel` 直接绑定模型，`SheetGrid` 按 `Sheet` 的变更通知刷新 | 已有 |
| `changeCellValue(col,row,value)` | `ListTable.updateCell(col, row, value)` 回写模型，批量修改用 `batchUpdate`。电子表格通过 `Sheet.setCellValue(addr, value)` 写入 | 已有 |
| `updateCellContent(col,row)` | `refreshCell(col,row)` 局部 cell 级刷新 | 已有 |
| `selectCells(ranges[])` | `selectCells`（多段选区） | 已有 |
| `getSelectedCellRanges()` | `getSelectedCellRanges` | 已有 |
| 外部选区回写 | `onSelectionChange` 订阅选区变化，`applyExternalSelection` 回写时抑制重复广播。`SheetGrid` 负责与 `Sheet` 双向同步 | 已有 |
| `scrollToCell({col,row})` | `scrollToCell` | 已有 |
| `getCellAtRelativePosition(x,y)` | `getCellAtRelativePosition` | 已有 |
| `getCellRelativeRect(col,row)` | `getCellRelativeRect` | 已有 |
| `getDrawRange()` | `getDrawRange` | 已有 |
| `getBodyVisibleCellRange()` | `getBodyVisibleCellRange` | 已有 |
| `isSeriesNumber(col,row)` | `isSeriesNumber` | 已有 |
| `columnHeaderLevelCount` | `getHeaderLevelCount()`（恒 1 层） | 已有 |
| `rowCount/colCount` | `TableEngine.rowCount` / `colCount` 只读，表格尺寸通过 `setRowCount` / `setColCount` 调整 | 已有 |
| `frozenRowCount/frozenColCount`（可写属性） | `getFrozenRowCount/getFrozenColCount` + `setFrozenRowCount/setFrozenColCount` | 已有 |
| `get/setColWidth` | `getColWidth/setColWidth` | 已有 |
| `get/setRowHeight` | `getRowHeight/setRowHeight` | 已有 |
| `get/setScrollLeft/get/setScrollTop` | `get/setScrollLeft`、`get/setScrollTop` | 已有 |
| `on/off` | 实例级 `on*` 订阅方法（返回退订函数，等价 off） | 已有 |
| `release()` | `destroy()` | 已有 |
| `table._canResizeRow` 私有猴补丁 | `canResizeCol/canResizeRow` 公开能力 | 已有 |
| `patchColumnHeaderDragExpand` 私有补丁（表头拖选连续扩展） | 表头拖选连续扩展内置（列头横向拖选→列区间×全部行，行头纵向拖选→行区间×全部列，抬起重算一致） | 已有 |
| meta 报表地址工具 `parseAddress/formatAddress/cellKey/createRange` | `@infinitable/sheet` 导出 `parseAddress`、`formatAddress`、`addressKey`、`createRange`。公式引用的解析和格式化用 `@infinitable/formulas` 的 `parseCellRef` / `formatCellRef` / `formatRangeRef` | 已有 |
| 撤销/重做（Sheet 命令栈的视图侧配合） | `Sheet.undo()` / `redo()` 回放命令补丁，`SheetGrid` 按模型事件刷新 | 已有 |
| 浮动图片缩放/旋转（univer Transformer 思路） | `floatObjects` 浮动层面：`FloatObject.rotation`（顺时针度数，渲染绕中心旋转、命中逆变换）、选中态 8 缩放手柄 + 顶部旋转手柄（`handleAt` 命中 / `beginTransform`+`transformMove`+`endTransform` 会话、Shift 等比与 15° 吸附）、`onTransformEnd` 抛 `{ id, anchor, size, rotation }`（对齐 onDragEnd 事件形态，拖拽过程只改渲染态）；类型 `FloatTransformEndEvent` / `FloatTransformHandle` 从 `@infinitable/table` 公开导出 | 已有 |
| underlay 绘制位 | `registerPainter({ id, slot: 'underlay', paint })` 惰性创建 ground 层。内容层底色透明时可见 | 已有 |
| overlay 绘制位 | `registerPainter({ id, slot: 'overlay', paint })` 在 sky 层绘制水印等内容。两个槽位均按 `order` 升序绘制，同序按注册先后排列，返回独立注销函数 | 已有 |

## 三、事件面（`ListTable.EVENT_TYPE`）

| ultra-ui 事件 | infinitable 对应 | 状态 |
| --- | --- | --- |
| `CHANGE_CELL_VALUE` | `onCellChange`（col/row/oldValue/newValue） | 已有 |
| 编辑会话开始/结束（公式栏镜像，`EditContext` onStart/onEnd 语义） | `onEditStart` / `onEditEnd`（col/row/初值/终值/是否提交） | 已有 |
| `RESIZE_ROW_END` / `RESIZE_COLUMN_END` | `onRowResizeEnd` / `onColResizeEnd` | 已有 |
| `CONTEXTMENU_CELL` | `onContextMenu`（`TableContextMenuEvent.region: 'body' \| 'row-header' \| 'col-header'`——右键落点区域，角点归 `'body'` 且 cell 为 null；下游 grid-coords 三分流探测可直读该字段） | 已有 |
| `SELECTED_CELL` / `DRAG_SELECT_END` | `onSelectionChange`（变更级粒度，比拖选结束更细；适配层可自行节流） | 已有 |
| `MOUSEDOWN_FILL_HANDLE` / `DRAG_FILL_HANDLE_END` | `onFillHandleDown` / `onFillDragEnd`；双击柄 `onFillHandleDoubleClick`（与拖拽结束互斥） | 已有 |
| `SCROLL` | `onScrollFrame`（帧级同步，强于事件后知后觉） | 已有 |

## 四、主题面（`vtable-theme.ts` extends）

| ultra-ui 主题项 | infinitable 对应 | 状态 |
| --- | --- | --- |
| `underlayBackgroundColor` | `TableTheme.underlayBackgroundColor` | 已有 |
| `frameStyle`（外框线宽/色/阴影） | `TableTheme.frameStyle`（lineWidth/color/shadow） | 已有 |
| `selectionStyle`（选区填充/边框/线宽） | `TableTheme.interaction`（selectionFill/selectionBorder/selectionBorderWidth） | 已有 |
| hover 关闭/变色 | 无对应（hover 行列高亮已移除，悬浮无视觉反馈） | 不提供 |
| `defaultStyle`（数据格） | `TableTheme.body` 分区 | 已有 |
| `headerStyle` / `cornerHeaderStyle` / `rowHeaderStyle` | `TableTheme.header/corner/rowHeader` 三分区（缺省随 header 派生） | 已有 |
| 填充柄颜色 | `interaction.fillHandle`；resize 线 `interaction.resizeLine/resizeLineWidth`；选区覆盖区间表头高亮 `interaction.headerHighlight`（框选点亮整个覆盖行列带，整轴选区不跨轴） | 已有 |

## 五、编辑器契约

| ultra-ui（vtable-editors） | infinitable 对应 | 状态 |
| --- | --- | --- |
| `register.editor(name, editor)` 全局注册表 | `EditorRegistry.registerEditor` 按实例注册 | 已有 |
| `InputEditor/EditContext` onStart（公式格显示 `=原文`） | `SheetGrid` 的模型提供带 `=` 的公式原文作为编辑初值，`ListTable.onEditStart` 事件携带初值 | 已有 |
| onEnd（通知公式栏退出镜像） | `onEditEnd`（committed 区分提交/取消） | 已有 |
| 编辑器单例 + WeakMap 路由 | 注册表按编辑器名称查找，生命周期随表实例 | 已有 |
| `resolveEditText` 语义 | 编辑使用模型基础值。显示时 `SheetGrid` 读取公式计算结果并应用数字格式，宿主可用 `resolveDisplayValue` 覆盖显示文本 | 已有 |

## 六、与后续阶段的衔接

公开接口变化时，同步核对 [发布包导出清单](../agent-docs/apis/exports.md) 与 [公开面快照](../packages/infinitable/tests/public-surface.test.ts)。在仓库根执行 `bun run build` 后运行 `bun run check:exports`，验证入口、类型产物和跨入口类身份。
