#!/usr/bin/env node
// 空项目消费冒烟：以外部消费者姿态（无 dev 条件 → import → dist）验证各包可消费。
// 校验产物文件齐备 + 无头动态 import dist 产物跑一帧（含 infinitable ./sheet、
// ./pivot 与 ./gantt 子路径）+ 主入口与 ./sheet、./pivot 的跨入口 instanceof 契约
// （共享 engine chunk，单副本引擎实现）。
// 用法：node scripts/check-package-exports.mjs（先 bun run build）

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { Window } from 'happy-dom'

// 无头 DOM 垫片（happy-dom，根 devDependency）：SheetGrid 构造需要 document 容器与
// ResizeObserver；画布 2d 上下文为 null，引擎各消费点容忍（与注入式假画布同口径）。
const domWindow = new Window({ url: 'http://localhost/' })
globalThis.window = domWindow
globalThis.document = domWindow.document
globalThis.getComputedStyle = domWindow.getComputedStyle.bind(domWindow)
if (typeof domWindow.ResizeObserver === 'function')
  globalThis.ResizeObserver = domWindow.ResizeObserver

const PACKAGES = [
  { name: '@infinitable/render', dir: 'packages/render', bundle: 'dist/render.js' },
  { name: '@infinitable/grid', dir: 'packages/grid', bundle: 'dist/grid.js' },
  { name: '@infinitable/protocol', dir: 'packages/protocol', bundle: 'dist/protocol.js' },
  { name: '@infinitable/table', dir: 'packages/table', bundle: 'dist/table.js' },
  { name: '@infinitable/formulas', dir: 'packages/formulas', bundle: 'dist/formulas.js' },
  { name: '@infinitable/plugins', dir: 'packages/plugins', bundle: 'dist/plugins.js' },
  { name: '@infinitable/sheet', dir: 'packages/sheet', bundle: 'dist/sheet.js' },
  { name: '@infinitable/pivot', dir: 'packages/pivot', bundle: 'dist/pivot.js' },
  { name: '@infinitable/gantt', dir: 'packages/gantt', bundle: 'dist/gantt.js' },
  { name: 'infinitable', dir: 'packages/infinitable', bundle: 'dist/infinitable.js' },
]

let failed = false
const fail = (message) => {
  failed = true
  console.error(`  ✗ ${message}`)
}
const ok = (message) => console.log(`  ✓ ${message}`)

// 1) 产物文件齐备
console.log('[check-exports] 产物文件')
for (const pkg of PACKAGES) {
  const bundle = new URL(`../${pkg.dir}/${pkg.bundle}`, import.meta.url).pathname
  const types = new URL(`../${pkg.dir}/dist/types/index.d.ts`, import.meta.url).pathname
  if (!existsSync(bundle)) fail(`${pkg.name} 缺 ${pkg.bundle}`)
  else if (!existsSync(types)) fail(`${pkg.name} 缺 dist/types/index.d.ts`)
  else ok(`${pkg.name}: ${pkg.bundle} + d.ts`)
}
if (failed) process.exit(1)

// 2) 外部消费者姿态导入 dist 产物（无 dev 条件；grid/table/render 间依赖经各自
//    node_modules 的 workspace 链接按 exports import 条件解析，与 npm 消费一致）
console.log('[check-exports] dist 消费冒烟（bun 无头）')
const { createRenderHost } = await import(
  new URL('../packages/render/dist/render.js', import.meta.url)
)
const { ListTable } = await import(new URL('../packages/table/dist/table.js', import.meta.url))

/** 无头假画布：2d 上下文返回 null（引擎各消费点均需容忍），尺寸记录 */
function createNoopCanvas() {
  return {
    width: 0,
    height: 0,
    getContext: () => null,
  }
}

const scheduled = []
const host = createRenderHost({
  width: 400,
  height: 200,
  createCanvas: createNoopCanvas,
  scheduleFrame: (callback) => {
    scheduled.push(callback)
    return scheduled.length
  },
  cancelFrame: () => {},
})
const table = new ListTable({
  width: 400,
  height: 200,
  columns: [
    { field: 'name', title: 'Name', editor: 'text' },
    { field: 'qty', title: 'Qty' },
  ],
  records: Array.from({ length: 50 }, (_, i) => ({ name: `r${i}`, qty: i })),
  host,
})
table.host.submitInvalidation('body', { type: 'full' })
for (const task of scheduled.splice(0)) {
  task()
}
const text = table.getCellText(0, 0)
if (text !== 'r0') fail(`dist 产物取值异常：getCellText(0,0) = ${text}`)
else ok('dist 建表 + 取值 + 帧调度 flush 正常')
table.destroy()

// 3) plugins dist 可导入（插件对象形态：chart/print/watermark 三插件工厂；
//    sheet 能力已整体迁入 @infinitable/sheet，createSheetPlugin 不再存在）
const pluginsModule = await import(new URL('../packages/plugins/dist/plugins.js', import.meta.url))
const pluginFactories = ['createChartPlugin', 'createWatermarkPlugin', 'createPrintPlugin']
for (const key of pluginFactories) {
  if (typeof pluginsModule[key] !== 'function') fail(`plugins dist 缺 ${key}`)
}
if (typeof pluginsModule.createSheetPlugin === 'function')
  fail('plugins dist 不应再有 createSheetPlugin')
if (!failed) ok('plugins dist 插件工厂可导入')

// 4) formulas dist 可导入并无头求值（含 @cat-kit/core 精确计算）
const formulasModule = await import(
  new URL('../packages/formulas/dist/formulas.js', import.meta.url)
)
if (typeof formulasModule.evaluate !== 'function') {
  fail('formulas dist 缺 evaluate')
} else {
  const resolver = { cell: () => null, range: () => [] }
  const precise = formulasModule.evaluate('0.1+0.2', resolver)
  if (precise !== 0.3) fail(`formulas 精确计算异常：0.1+0.2 = ${precise}`)
  else if (formulasModule.listFormulaFunctions().length < 47) fail('formulas 内置函数缺失')
  else ok('formulas dist 求值正常（0.1+0.2=0.3）')
}
// 5) 统一发布包 dist 可导入（五层 re-export 单包 + ./sheet 子路径）且 JS/类型产物
//    均无 @infinitable 裸依赖残留（口径：真实模块说明符，JSDoc 注释提及不算）
console.log('[check-exports] 统一发布包 dist 冒烟')
const unifiedModule = await import(
  new URL('../packages/infinitable/dist/infinitable.js', import.meta.url)
)
for (const key of ['ListTable', 'createRenderHost', 'evaluate']) {
  if (typeof unifiedModule[key] !== 'function') fail(`infinitable dist 缺 ${key}`)
}
const unifiedJs = readFileSync(
  new URL('../packages/infinitable/dist/infinitable.js', import.meta.url),
  'utf8',
)
if (/@infinitable\//.test(unifiedJs))
  fail('infinitable dist JS 残留 @infinitable/* 裸导入（未整体打包）')
const typesDir = new URL('../packages/infinitable/dist/types/', import.meta.url)
// 裸导入口径：from/import 后跟 '@infinitable/...' 的说明符；注释文字命中不算
const BARE_SPECIFIER = /(?:from|import)\s*\(?\s*['"]@infinitable\//
const leakedTypes = readdirSync(typesDir, { recursive: true })
  .filter((entry) => String(entry).endsWith('.d.ts'))
  .filter((entry) => BARE_SPECIFIER.test(readFileSync(new URL(`${entry}`, typesDir), 'utf8')))
if (leakedTypes.length) fail(`infinitable 类型残留裸导入：${leakedTypes.join('、')}`)
if (!failed) ok('infinitable dist 五层 re-export 齐备且自包含（JS + 类型）')

// 6) ./sheet 与 ./sheet/io 子路径：dist/sheet.js 无头建簿设值求值（不含 hucre），
//    dist/sheet-io.js 独立承载 XLSX/CSV 导入导出并与 ./sheet 共享 Workbook 实例
const sheetDts = new URL('../packages/infinitable/dist/types/sheet.d.ts', import.meta.url)
if (!existsSync(sheetDts)) fail('infinitable 缺 ./sheet 子路径类型垫片 dist/types/sheet.d.ts')
const sheetIoDts = new URL('../packages/infinitable/dist/types/sheet-io.d.ts', import.meta.url)
if (!existsSync(sheetIoDts))
  fail('infinitable 缺 ./sheet/io 子路径类型垫片 dist/types/sheet-io.d.ts')
const sheetModule = await import(new URL('../packages/infinitable/dist/sheet.js', import.meta.url))
const sheetIoModule = await import(
  new URL('../packages/infinitable/dist/sheet-io.js', import.meta.url)
)
const workbook = new sheetModule.Workbook()
const active = workbook.activeSheet
active.setCellValue({ row: 0, col: 0 }, 21)
active.setCellFormula({ row: 0, col: 1 }, '=A1*2')
const cell = active.getCellData({ row: 0, col: 1 })
if (cell?.v !== 42) fail(`infinitable/sheet 求值异常：=A1*2 → ${JSON.stringify(cell)}`)
else ok('infinitable/sheet 子路径可导入且无头求值正常（=A1*2=42）')
if (
  typeof sheetIoModule.exportWorkbookXlsx !== 'function' ||
  typeof sheetIoModule.importXlsx !== 'function'
) {
  fail('infinitable/sheet/io 缺 exportWorkbookXlsx / importXlsx')
} else {
  const xlsxBytes = await sheetIoModule.exportWorkbookXlsx(workbook)
  const importedWb = await sheetIoModule.importXlsx(xlsxBytes)
  if (!(importedWb instanceof sheetModule.Workbook)) {
    fail('infinitable/sheet/io 导入产物不是 infinitable/sheet 的 Workbook（类身份分裂）')
  } else if (importedWb.activeSheet.getCellData({ row: 0, col: 1 })?.v !== 42) {
    fail('infinitable/sheet/io XLSX round-trip 求值结果异常')
  } else {
    ok('infinitable/sheet/io 子路径 XLSX 导入导出 round-trip 与 Workbook instanceof 正常')
  }
}

// 7) ./pivot 子路径：dist/pivot.js 无头建透视交叉聚合（捆绑的 table 引擎一并过电）
const pivotDts = new URL('../packages/infinitable/dist/types/pivot.d.ts', import.meta.url)
if (!existsSync(pivotDts)) fail('infinitable 缺 ./pivot 子路径类型垫片 dist/types/pivot.d.ts')
const pivotModule = await import(new URL('../packages/infinitable/dist/pivot.js', import.meta.url))
if (typeof pivotModule.PivotGrid !== 'function' || typeof pivotModule.PivotModel !== 'function')
  fail('infinitable/pivot dist 缺 PivotGrid / PivotModel')
if (pivotModule.PIVOT_ROW_HEIGHT !== 32) fail('infinitable/pivot dist 缺冒烟锚点常量')
const pivotContainer = document.createElement('div')
document.body.appendChild(pivotContainer)
const pivot = new pivotModule.PivotGrid({
  container: pivotContainer,
  dimensions: [
    { key: 'status', title: '状态', width: 120 },
    { key: 'priority', title: '优先级', width: 100 },
  ],
  measures: [{ key: 'amount', title: '金额和', field: 'amount', agg: 'sum', width: 120 }],
  records: [
    { status: '已完成', priority: '中', amount: 1 },
    { status: '已完成', priority: '低', amount: 2 },
    { status: '待启动', priority: '中', amount: 3 },
    { status: '待启动', priority: '低', amount: 4 },
  ],
})
if (pivot.getRecordCount() !== 4) {
  fail(`infinitable/pivot 记录数异常：${pivot.getRecordCount()}`)
} else {
  // 表头 1 行 + 4 leaf + 1 总计：总计行引擎坐标 (2,5)，sum 聚合 = 1+2+3+4
  const grandTotal = pivot.getCellValue(2, 5)
  if (grandTotal !== 10) fail(`infinitable/pivot 总计聚合异常：sum = ${String(grandTotal)}`)
  else ok('infinitable/pivot 子路径可导入且无头交叉聚合正常（总计 sum=10）')
}
const decimalPivotContainer = document.createElement('div')
document.body.appendChild(decimalPivotContainer)
const decimalPivot = new pivotModule.PivotGrid({
  container: decimalPivotContainer,
  dimensions: [{ key: 'group', title: '分组', width: 120 }],
  measures: [
    { key: 'amount-sum', title: '金额和', field: 'amount', agg: 'sum', width: 120 },
    { key: 'amount-avg', title: '金额均', field: 'amount', agg: 'avg', width: 120 },
  ],
  records: [
    { group: 'A', amount: 0.1 },
    { group: 'A', amount: 0.2 },
  ],
})
const decimalSum = decimalPivot.getCellValue(1, 2)
const decimalAvg = decimalPivot.getCellValue(2, 2)
const decimalAvgText = decimalPivot.read.getCellText(2, 2)
if (decimalSum !== 0.3 || decimalAvg !== 0.15 || decimalAvgText !== '0.15') {
  fail(
    `infinitable/pivot 小数精确聚合异常：sum=${String(decimalSum)} avg=${String(decimalAvg)} text=${String(decimalAvgText)}`,
  )
} else {
  ok('infinitable/pivot 小数精确聚合正常（0.1+0.2=0.3，avg=0.15）')
}
decimalPivot.destroy()

// 8) ./gantt 子路径：独立产物可导入领域引擎公共面，且自包含无内部裸包引用
//    （该引擎不依赖 ListTable，不要求共享表格 engine chunk）
const ganttDts = new URL('../packages/infinitable/dist/types/gantt.d.ts', import.meta.url)
if (!existsSync(ganttDts)) fail('infinitable 缺 ./gantt 子路径类型垫片 dist/types/gantt.d.ts')
const ganttModule = await import(new URL('../packages/infinitable/dist/gantt.js', import.meta.url))
for (const key of ['GanttGrid', 'GanttScheduler', 'GanttRowLayout', 'TimeAxis']) {
  if (ganttModule[key] === undefined) fail(`infinitable/gantt dist 缺 ${key}`)
}
const ganttJs = readFileSync(
  new URL('../packages/infinitable/dist/gantt.js', import.meta.url),
  'utf8',
)
if (/@infinitable\//.test(ganttJs))
  fail('infinitable/gantt dist JS 残留 @infinitable/* 裸导入（未整体打包）')
if (!failed)
  ok('infinitable/gantt 子路径可导入 GanttGrid/GanttScheduler/GanttRowLayout/TimeAxis 且无裸包引用')

// 9) 跨入口 instanceof 契约：主入口与 ./sheet、./pivot 产物必须共享同一份引擎实现
//    （构建层由 packages/infinitable/vite.config.ts 的 'engine' 共享 chunk 钉死）。
//    结构面断言各 entry 消费同一 engine chunk；运行面经 sheet 侧构造的 SheetGrid、
//    pivot 侧构造的 PivotGrid 引擎实例对主入口导出的 ListTable / MergeCellMap /
//    MergeOverlapError 做 instanceof。
console.log('[check-exports] 跨入口 instanceof 契约')
const distDir = new URL('../packages/infinitable/dist/', import.meta.url)
const engineChunks = readdirSync(distDir).filter(
  (file) => file.startsWith('engine-') && file.endsWith('.js'),
)
if (engineChunks.length !== 1)
  fail(`engine 共享 chunk 应恰有 1 份，实际 ${engineChunks.length} 份：${engineChunks.join('、')}`)
else {
  for (const entry of ['infinitable.js', 'sheet.js', 'pivot.js']) {
    const source = readFileSync(new URL(entry, distDir), 'utf8')
    if (!source.includes(`"./${engineChunks[0]}"`))
      fail(`${entry} 未消费共享 engine chunk ${engineChunks[0]}（引擎副本分裂）`)
  }
  const engineChunkSource = readFileSync(new URL(engineChunks[0], distDir), 'utf8')
  const pivotEntrySource = readFileSync(new URL('pivot.js', distDir), 'utf8')
  if (/@cat-kit\/core/.test(engineChunkSource)) {
    fail('engine chunk 残留 @cat-kit/core 依赖（formulas 与 pivot 精确运算未从 engine chunk 剥离）')
  } else if (!/@cat-kit\/core/.test(pivotEntrySource)) {
    fail('pivot.js 未外部化消费 @cat-kit/core（十进制精确聚合依赖缺失或被内联）')
  } else {
    ok('engine chunk 彻底脱离 formulas 与 @cat-kit/core；pivot.js 外部化消费 @cat-kit/core')
  }
  if (!failed) ok(`主入口与 ./sheet、./pivot 消费同一 engine chunk（${engineChunks[0]}）`)
}
const contractWorkbook = new sheetModule.Workbook()
const contractContainer = document.createElement('div')
document.body.appendChild(contractContainer)
const sheetGrid = new sheetModule.SheetGrid({
  sheet: contractWorkbook.activeSheet,
  container: contractContainer,
  width: 400,
  height: 300,
})
const engine = sheetGrid.getTable()
if (!(engine instanceof unifiedModule.ListTable))
  fail('sheet 侧引擎实例不是主入口 ListTable（引擎类身份分裂）')
else ok('sheet 侧 SheetGrid 引擎 instanceof 主入口 ListTable')
if (!(engine.geometryState.mergeCells instanceof unifiedModule.MergeCellMap))
  fail('sheet 侧引擎合并区集合不是主入口 MergeCellMap（引擎类身份分裂）')
else ok('sheet 侧引擎 mergeCells instanceof 主入口 MergeCellMap')
engine.setMergeCells([{ startCol: 0, startRow: 0, endCol: 2, endRow: 2 }])
let overlapError = null
try {
  engine.addMergeCell({ startCol: 1, startRow: 1, endCol: 3, endRow: 3 })
  fail('重叠合并未 fail-fast 抛错（addMergeCell 应抛 MergeOverlapError）')
} catch (error) {
  overlapError = error
}
if (overlapError !== null) {
  if (overlapError.name !== 'MergeOverlapError') fail(`重叠合并抛错类型异常：${overlapError.name}`)
  else if (!(overlapError instanceof unifiedModule.MergeOverlapError))
    fail('sheet 侧抛出的重叠合并错误不是主入口 MergeOverlapError（引擎类身份分裂）')
  else ok('sheet 侧 fail-fast 抛错 instanceof 主入口 MergeOverlapError')
}
const pivotEngine = pivot.getTable()
if (!(pivotEngine instanceof unifiedModule.ListTable))
  fail('pivot 侧引擎实例不是主入口 ListTable（引擎类身份分裂）')
else ok('pivot 侧 PivotGrid 引擎 instanceof 主入口 ListTable')
if (!(pivotEngine.geometryState.mergeCells instanceof unifiedModule.MergeCellMap))
  fail('pivot 侧引擎合并区集合不是主入口 MergeCellMap（引擎类身份分裂）')
else ok('pivot 侧引擎 mergeCells instanceof 主入口 MergeCellMap')
sheetGrid.destroy()
pivot.destroy()
console.log(failed ? '[check-exports] FAIL' : '[check-exports] PASS')
process.exit(failed ? 1 : 0)
