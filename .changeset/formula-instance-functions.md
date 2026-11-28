---
'infinitable': minor
---

新增实例函数集：自定义公式函数可按工作簿隔离，不再只能写全局注册表

全局 `registerFormulaFunction` 写的是模块级注册表，多工作簿场景下自定义函数互相串扰，也无法只对单个工作簿覆盖内置函数。新增类型 `FormulaFunctionOverrides`：

- `evaluate` / `evaluateAst` 的 `options.functions` 注入实例函数集。查询、求值与易失性探针先于全局注册表命中，未命中回落全局，不改写全局。
- `infinitable/sheet` 的 `Workbook` 与 `FormulaEngine` 经构造选项 `functions` 注入实例函数集，`FormulaEngine.registerFunction` 运行时增补；`recalcAll` 会全量追溯此前算出 `#NAME?` 的公式格。

同步转出类型 `EvalValue`（求值中间值，自定义函数入参与返回的类型）、`FormulaFunctionOverrides`、`FormulaEvaluateOptions`，以及 `infinitable/sheet` 的 `FormulaEngineOptions` / `WorkbookOptions`。
