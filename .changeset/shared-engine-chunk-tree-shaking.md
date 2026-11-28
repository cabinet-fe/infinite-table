---
'infinitable': patch
---

修复跨入口 `instanceof` 判定失败：`infinitable/sheet` 内部的引擎类对主入口导出的同名类做 `instanceof` 此前必然为 `false`

主入口与 `infinitable/sheet` 各自内联了一份引擎实现，类身份分裂：`SheetGrid` 持有的 `ListTable`、`MergeCellMap`、`MergeOverlapError` 与主入口导出的同名类不是同一个构造函数，产物体积也因此翻倍。引擎实现改为各入口共享的单一 chunk。`infinitable/pivot` 同样受益。

同时声明 `sideEffects: false`，打包器可以安全摇掉未用到的导出，接入方产物更小。
