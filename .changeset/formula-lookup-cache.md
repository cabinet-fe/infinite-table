---
'infinitable': minor
---

转出公式求值的批内查找索引：`FormulaLookupCache` 让同一轮重算里的 `VLOOKUP` / `HLOOKUP` / `MATCH` 精确匹配共享首列 / 首行哈希索引

此前每次查找都对引用区域线性扫描。宿主按求值批次创建 `FormulaLookupCache`，经 `FormulaEvaluateOptions.lookupCache` 传入 `evaluate` / `evaluateAst`，批内多次查找由逐格扫描降为哈希命中；批次结束即销毁，不跨编辑持久化。`infinitable/sheet` 的公式引擎已在增量重算中接入。

新增转出：`evaluateAst`（对已解析的 `AstNode` 求值，配合 `parseFormula` 复用语法树）、`FormulaLookupCache`，以及类型 `ExactLookupIndex` / `FormulaEvaluateOptions`。

同时优化大数据量下的合并区与失效提交：大合并区不再逐格展开，改按行分桶索引，超大合并区的内存占用与查询开销不再随面积线性增长；同帧多个零散脏区归并后再提交，避免逐一遍历场景树。
