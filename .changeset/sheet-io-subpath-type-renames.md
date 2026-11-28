---
'infinitable': minor
---

拆出 `infinitable/sheet/io` 子路径并给 sheet 类型加前缀消歧，XLSX / CSV 导入导出不再随 `infinitable/sheet` 加载

**破坏性变更**：

- XLSX / CSV 导入导出与快照替换从 `infinitable/sheet` 移到独立子路径 `infinitable/sheet/io`：`exportWorkbookXlsx` / `exportSheetXlsx` / `exportSheetCsv` / `importXlsx` / `importCsv` / `replaceWorkbookWithSnapshots` 与类型 `SheetReplaceItem`。只用 `Sheet` / `Workbook` / `SheetGrid` 的宿主不再需要加载 XLSX 解析库。

  ```ts
  // 旧
  import { exportWorkbookXlsx, importXlsx } from 'infinitable/sheet'

  // 新
  import { exportWorkbookXlsx, importXlsx } from 'infinitable/sheet/io'
  ```

- `infinitable/sheet` 的四个类型更名，以区别于主入口的同名类型：`CellRange` → `SheetRange`、`CellStyle` → `SheetCellStyle`、`CellStylePatch` → `SheetCellStylePatch`、`SelectionState` → `SheetSelectionState`。

  ```ts
  // 旧
  import type { CellRange, CellStyle, SelectionState } from 'infinitable/sheet'

  // 新
  import type { SheetRange, SheetCellStyle, SheetSelectionState } from 'infinitable/sheet'
  ```

- `infinitable/sheet` 的地址键函数 `cellKey` 更名 `addressKey`。主入口新转出的 `cellKey(col, row)` 是网格层的格键函数，入参形态不同，两者不是同一个函数。
- 主入口的 `GridCellRef` 别名移除，格坐标类型统一为 `CellAddress`（`{ col, row }`）。公式的 A1 引用类型仍是 `CellRef`，未变。

  ```ts
  // 旧
  import type { GridCellRef } from 'infinitable'

  // 新
  import type { CellAddress } from 'infinitable'
  ```
