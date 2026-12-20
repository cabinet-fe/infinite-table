// 导出面冻结测试：主入口与 ./sheet、./pivot 子路径的导出符号集合以显式快照冻结，
// 增删导出必须显式改快照才通过——防止内部实现再经星号转售泄漏成事实 API。
// 值导出走运行时命名空间断言；类型导出经运行时不可见，用源码解析断言
// （与值导出同一 export 块语法，另以「解析值导出 == 运行时 keys」交叉校验，
// 保证解析器与真实导出面一致）。判据与逐项清单见 agent-docs/apis/exports.md。

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as ganttEntry from '../src/gantt'
import * as mainEntry from '../src/index'
import * as pivotEntry from '../src/pivot'
import * as sheetEntry from '../src/sheet'
import * as sheetIoEntry from '../src/sheet-io'

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

interface NamedExports {
  values: string[]
  types: string[]
}

/** 解析显式具名导出面：export { ... } / export type { ... } 块内逐项（`as` 取对外名） */
function parseNamedExports(source: string): NamedExports {
  // 去整行注释（判据注释不参与解析）
  const cleaned = source.replace(/^[ \t]*\/\/[^\n]*/gm, '')
  const values: string[] = []
  const types: string[] = []
  const block = /export\s+(type\s+)?\{([^}]*)\}(?:\s*from\s+['"][^'"]+['"])?/gs
  for (const match of cleaned.matchAll(block)) {
    const isTypeBlock = Boolean(match[1])
    const body = match[2]
    if (body === undefined) continue
    for (let item of body.split(',')) {
      item = item.replace(/\/\/[^\n]*/g, '').trim()
      if (!item) continue
      const isTypeItem = isTypeBlock || item.startsWith('type ')
      const spec = item.replace(/^type\s+/, '').trim()
      const asMatch = /(\S+)\s+as\s+(\S+)$/.exec(spec)
      const name = asMatch?.[2] ?? spec
      ;(isTypeItem ? types : values).push(name)
    }
  }
  return { values: values.sort(), types: types.sort() }
}

// ---- 显式快照：主入口（render + grid + protocol + table + formulas + plugins 六层显式转售 + CellRef 消歧）----

const MAIN_ENTRY_VALUES = [
  'DependencyGraph',
  'EditorRegistry',
  'FORMULA_FUNCTION_CATEGORIES',
  'FormulaLookupCache',
  'FormulaParseError',
  'ListTable',
  'REGION_EDGE_HIT_PX',
  'REGION_HANDLE_INSET',
  'REGION_HANDLE_SIZE',
  'REGION_HANDLE_SIZE_ACTIVE',
  'SceneNode',
  'SheetModel',
  'astHasVolatileCall',
  'cellKey',
  'collectAstReferences',
  'colLetters',
  'createChartPlugin',
  'createPrintPlugin',
  'createRangeRef',
  'createRenderHost',
  'createWatermarkPlugin',
  'cursorForEdge',
  'dashedLine',
  'derivePrintableArea',
  'evaluate',
  'evaluateAst',
  'extendsTheme',
  'floatHandleEdge',
  'formulaError',
  'formatCellRef',
  'formatRangeRef',
  'getFormulaFunction',
  'getFormulaFunctionInfo',
  'hitRegionEdge',
  'hitRegionHandle',
  'isFormulaError',
  'isFormulaErrorCode',
  'listFormulaFunctions',
  'MergeCellMap',
  'MergeOverlapError',
  'normalizeCellRange',
  'normalizeRange',
  'parseCellRef',
  'parseFormula',
  'projectCellStyle',
  'regionBoundsOf',
  'regionHandleRect',
  'registerFormulaFunction',
  'resizeRegionRect',
  'roundRectPath',
  'sanitizeMerges',
  'scanFormulaReferences',
  'shiftFormulaRefs',
  'shiftFormulaText',
  'tokenText',
  'warnMergeConflicts',
]

const MAIN_ENTRY_TYPES = [
  // render 层
  'CanvasFactory',
  'DashLineContext',
  'DashPattern',
  'FrameTask',
  'Invalidation',
  'LayerHandle',
  'LayerKind',
  'LayerOpts',
  'Region',
  'RenderCanvas',
  'RenderContext',
  'RenderHost',
  'RenderHostOptions',
  'RenderImageSource',
  'RoundRectPathContext',
  'SceneEvent',
  'SceneEventListener',
  'SceneNodeInit',
  'SceneEventType',
  'Size',
  // grid + protocol + table 层（原 core 公共面拆分：网格内核、装配协议契约与表格主体词汇按定义包直引；清单字母序混排）
  'BottomCellClickEvent',
  'BottomCellClickListener',
  'CanvasDocSource',
  'CellAddress',
  'CellBorder',
  'CellBorderEdge',
  'CellChangeEvent',
  'CellChartMedia',
  'CellEditor',
  'CellEditorSession',
  'CellLink',
  'CellLinkClickEvent',
  'CellLinkHoverEvent',
  'CellLinkLeaveEvent',
  'CellRange',
  'CellRenderer',
  'CellRectSource',
  'CellStyle',
  'ColHeaderClickEvent',
  'ColHeaderClickListener',
  'ColHeaderHitRegion',
  'ColumnDefine',
  'DataRecord',
  // 引擎装配协议（P7，@infinitable/protocol）：中立本体 / 插件契约 / 主题与绘制槽位 / 网格读取面
  'EngineAssembly',
  'EngineCapabilities',
  'EngineFrameStyle',
  'EnginePlugin',
  'EngineScrollbarTokens',
  'EngineTheme',
  'EngineThemeOverride',
  'FillDragEndEvent',
  'FloatAnchor',
  'FloatContextMenuEvent',
  'FloatDragEndEvent',
  'FloatGeometry',
  'FloatObject',
  'FloatTransformEndEvent',
  'FloatTransformHandle',
  'GridDataModel',
  'GridReadView',
  'HighlightRange',
  'ImageLinkClickEvent',
  'ImageLinkClickListener',
  'LayerPainter',
  'ListTableOptions',
  'LoadedImage',
  'MergeConflict',
  'PainterRegistration',
  'PainterSlot',
  'RangeBounds',
  'RangeRef',
  'RegionHitTarget',
  'RegionRect',
  'ResolveBottomCellRenderer',
  'ResolveBottomCellStyle',
  'ResolveBottomRowHeaderRenderer',
  'ResolveBottomRowHeaderStyle',
  'ResolveCellImageLink',
  'ResizeEdge',
  'ResolveCellLink',
  'ResolveColHeaderRegions',
  'ResolveColHeaderStyle',
  'ResolveDisplayValue',
  'SanitizedMerges',
  'ScannedReference',
  'ScrollbarMode',
  'ScrollbarOptions',
  'SelectionSnapshot',
  'TableContextMenuEvent',
  'TableEngine',
  'TableModel',
  'TableTheme',
  'ThemeOverride',
  'WritableGridDataModel',
  // formulas 层
  'AstNode',
  'CellRef',
  'EvalValue',
  'ExactLookupIndex',
  'FormulaError',
  'FormulaEvalContext',
  'FormulaEvaluateOptions',
  'FormulaFunction',
  'FormulaFunctionCategory',
  'FormulaFunctionInfo',
  'FormulaFunctionOverrides',
  'FormulaRefCoord',
  'FormulaResolver',
  'FormulaShiftResult',
  'ScalarValue',
  'SheetCellCoord',
  // plugins 层
  'ChartCellDeclaration',
  'ChartCellMedia',
  'ChartCellMediaSize',
  'ChartDatasetDeclaration',
  'ChartDatasetSpec',
  'ChartPluginHandle',
  'ChartPluginOptions',
  'ChartSpec',
  'ChartSpecType',
  'ChartType',
  'PrintConfig',
  'PrintHeaderFooterConfig',
  'PrintHeaderFooterSection',
  'PrintMargin',
  'PrintOrientation',
  'PrintPagingMode',
  'PrintPaperPreset',
  'PrintPaperSpec',
  'PrintPluginHandle',
  'PrintPluginOptions',
  'PrintScaleMode',
  'PrintableArea',
  'WatermarkHandle',
  'WatermarkPluginOptions',
  'WatermarkTextConfig',
]

// ---- 显式快照：./sheet 子路径（@infinitable/sheet 白名单全量）----

const SHEET_ENTRY_VALUES = [
  'ALIGN_STYLE_KEYS',
  'BORDER_EDGE_DEFAULTS',
  'BORDER_SIDES',
  'BORDER_STYLE_WIDTH',
  'CELL_IMAGE_META_NAMESPACE',
  'CELL_LINK_META_NAMESPACE',
  'CELL_READONLY_META_NAMESPACE',
  'CellMetaStore',
  'CellStore',
  'ClearCellMetaCommand',
  'ClearCellLinkCommand',
  'CommandRegistry',
  'FONT_STYLE_KEYS',
  'FormulaEngine',
  'HistoryManager',
  'IMAGE_MIME',
  'InsertCellImageCommand',
  'InsertCellsCommand',
  'InsertImageCommand',
  'MergeCellsBatchCommand',
  'MergeCellsCommand',
  'MergeManager',
  'NUMERIC_TEXT_RE',
  'RemoveCellImageCommand',
  'RemoveImageCommand',
  'SHEET_DEFAULT_COL_WIDTH',
  'SHEET_DEFAULT_ROW_HEIGHT',
  'SelectionModel',
  'SetAxisStyleCommand',
  'SetCellFormulaCommand',
  'SetCellLinkCommand',
  'SetCellMetaCommand',
  'SetCellStyleCommand',
  'SetCellValueCommand',
  'Sheet',
  'SheetGrid',
  'StylePool',
  'TypedEventEmitter',
  'UnmergeCellsCommand',
  'UpdateImageCommand',
  'Workbook',
  'addressKey',
  'boundingBox',
  'buildBorderPresetItems',
  'cellDataEqual',
  'cellMetaKey',
  'cellMetaKeyFrom',
  'cellMetaPayloadEqual',
  'clampSnapshotToBounds',
  'cloneCellMetaPayload',
  'cloneImageAnchor',
  'cloneSheetImage',
  'colIndexToName',
  'colNameToIndex',
  'composeCellStyles',
  'computeFillTargetRange',
  'createImageId',
  'createRange',
  'createSnapshotPrintSource',
  'defaultCommandRegistry',
  'deleteSnapshotRows',
  'findAll',
  'findNext',
  'findNextFrom',
  'findPrev',
  'findPrevFrom',
  'formatAddress',
  'formatByNumFmt',
  'formatRange',
  'generateFill',
  'inferCellType',
  'insertSnapshotRows',
  'isEmptyCellData',
  'iterateRange',
  'normalizeInputValue',
  'parseAddress',
  'parseRange',
  'rangeContainsAddress',
  'rangesEqual',
  'rangesIntersect',
  'sheetStyleToEngineStyle',
  'snapshotContentBounds',
]

const SHEET_ENTRY_TYPES = [
  'AddSheetCellInput',
  'AddSheetOptions',
  'AxisStylePatch',
  'BorderEdge',
  'BorderLineStyle',
  'BorderPreset',
  'BorderPresetItem',
  'BorderSide',
  'CellAddress',
  'CellAlign',
  'CellData',
  'CellFont',
  'CellImagePayload',
  'CellInfo',
  'CellLinkPayload',
  'CellMetaPatch',
  'CellMetaSnapshotItem',
  'CellPatch',
  'CellRenderTarget',
  'CellRenderer',
  'CellSnapshotItem',
  'CellType',
  'CellValue',
  'ClearCellLinkParams',
  'ClearCellMetaParams',
  'Command',
  'CommandContext',
  'CommandResult',
  'ContentBounds',
  'EngineAssembly',
  'EngineCapabilities',
  'EnginePlugin',
  'FillDirection',
  'FindMatch',
  'FindOptions',
  'FormulaEngineOptions',
  'FrozenState',
  'GenerateFillOptions',
  'GridCellEditor',
  'GridEditorRect',
  'GridEditorSession',
  'GridReadView',
  'HistoryState',
  'HorizontalAlign',
  'ImageInput',
  'ImageFitMode',
  'ImagePatch',
  'ImageUpdateFields',
  'InsertCellImageParams',
  'InsertCellsParams',
  'InsertImageParams',
  'LayerPainter',
  'MergeCellsBatchParams',
  'MergeCellsParams',
  'MergePatch',
  'MergeResult',
  'MergedCellKind',
  'Mutation',
  'NumFmt',
  'PainterRegistration',
  'PainterSlot',
  'Patch',
  'PatchDirection',
  'RemoveCellImageParams',
  'RemoveImageParams',
  'ResolveCellRenderer',
  'ResolveCellStyleHook',
  'ResolveDisplayValue',
  'ScrollbarOptions',
  'SelectionInterceptMeta',
  'SetAxisStyleItem',
  'SetAxisStyleParams',
  'SetCellFormulaParams',
  'SetCellLinkParams',
  'SetCellMetaParams',
  'SetCellStyleItem',
  'SetCellStyleParams',
  'SetCellValueItem',
  'SetCellValueParams',
  'SheetCellStyle',
  'SheetCellStylePatch',
  'SheetEvents',
  'SheetGridContextMenuInfo',
  'SheetGridContextMenuKind',
  'SheetGridEditorsOptions',
  'SheetGridHeaderOptions',
  'SheetGridHighlight',
  'SheetGridOptions',
  'SheetImage',
  'SheetImageAnchor',
  'SheetImageType',
  'SheetRange',
  'SheetSelectionState',
  'SheetSnapshot',
  'SnapshotPatch',
  'StructureChange',
  'StructurePatch',
  'StyleId',
  'UnmergeCellsParams',
  'UpdateImageParams',
  'VerticalAlign',
  'WorkbookEvents',
  'WorkbookOptions',
]

// ---- 显式快照：./sheet/io 子路径（XLSX / CSV 导入导出与工作簿快照替换）----

const SHEET_IO_ENTRY_VALUES = [
  'exportSheetCsv',
  'exportSheetXlsx',
  'exportWorkbookXlsx',
  'importCsv',
  'importXlsx',
  'replaceWorkbookWithSnapshots',
]

const SHEET_IO_ENTRY_TYPES = ['SheetReplaceItem']

describe('infinitable 主入口导出面冻结', () => {
  it('源码不含 export *（星号转售禁令）', () => {
    expect(readFileSync(join(srcDir, 'index.ts'), 'utf8')).not.toContain('export *')
  })

  it('值导出集合与显式快照一致', () => {
    expect(Object.keys(mainEntry).sort()).toEqual([...MAIN_ENTRY_VALUES].sort())
  })

  it('类型导出集合与显式快照一致', () => {
    const { values, types } = parseNamedExports(readFileSync(join(srcDir, 'index.ts'), 'utf8'))
    expect(types).toEqual([...MAIN_ENTRY_TYPES].sort())
    // 交叉校验：源码解析出的值导出 == 运行时命名空间实际导出（解析器不脱靶）
    expect(values).toEqual(Object.keys(mainEntry).sort())
  })
})

describe('infinitable ./sheet 子路径导出面冻结', () => {
  it('源码不含 export *（星号转售禁令）', () => {
    expect(readFileSync(join(srcDir, 'sheet.ts'), 'utf8')).not.toContain('export *')
  })

  it('值导出集合与显式快照一致', () => {
    expect(Object.keys(sheetEntry).sort()).toEqual([...SHEET_ENTRY_VALUES].sort())
  })

  it('类型导出集合与显式快照一致', () => {
    const { values, types } = parseNamedExports(readFileSync(join(srcDir, 'sheet.ts'), 'utf8'))
    expect(types).toEqual([...SHEET_ENTRY_TYPES].sort())
    expect(values).toEqual(Object.keys(sheetEntry).sort())
  })
})

describe('infinitable ./sheet/io 子路径导出面冻结', () => {
  it('源码不含 export *（星号转售禁令）', () => {
    expect(readFileSync(join(srcDir, 'sheet-io.ts'), 'utf8')).not.toContain('export *')
  })

  it('值导出集合与显式快照一致', () => {
    expect(Object.keys(sheetIoEntry).sort()).toEqual([...SHEET_IO_ENTRY_VALUES].sort())
  })

  it('类型导出集合与显式快照一致', () => {
    const { values, types } = parseNamedExports(readFileSync(join(srcDir, 'sheet-io.ts'), 'utf8'))
    expect(types).toEqual([...SHEET_IO_ENTRY_TYPES].sort())
    expect(values).toEqual(Object.keys(sheetIoEntry).sort())
  })
})

// ---- 显式快照：./pivot 子路径（@infinitable/pivot 白名单全量）----

const PIVOT_ENTRY_VALUES = [
  'PIVOT_GRAND_BACKGROUND',
  'PIVOT_HEADER_BACKGROUND',
  'PIVOT_ROW_HEIGHT',
  'PIVOT_SUBTOTAL_BACKGROUND',
  'PivotGrid',
  'PivotModel',
]

const PIVOT_ENTRY_TYPES = [
  'PivotAggregator',
  'PivotCellDrillEvent',
  'PivotColumn',
  'PivotDimension',
  'PivotGridOptions',
  'PivotMeasure',
  'PivotRecord',
  'PivotRow',
]

describe('infinitable ./pivot 子路径导出面冻结', () => {
  it('源码不含 export *（星号转售禁令）', () => {
    expect(readFileSync(join(srcDir, 'pivot.ts'), 'utf8')).not.toContain('export *')
  })

  it('值导出集合与显式快照一致', () => {
    expect(Object.keys(pivotEntry).sort()).toEqual([...PIVOT_ENTRY_VALUES].sort())
  })

  it('类型导出集合与显式快照一致', () => {
    const { values, types } = parseNamedExports(readFileSync(join(srcDir, 'pivot.ts'), 'utf8'))
    expect(types).toEqual([...PIVOT_ENTRY_TYPES].sort())
    expect(values).toEqual(Object.keys(pivotEntry).sort())
  })
})

// ---- 显式快照：./gantt 子路径（@infinitable/gantt 白名单全量）----

const GANTT_ENTRY_VALUES = [
  'GanttGrid',
  'GanttRowLayout',
  'GanttScheduler',
  'MAX_SEARCH_MS',
  'TIME_PRECISION_MS',
  'TaskIndex',
  'TimeAxis',
  'createGanttTheme',
  'defaultGanttTheme',
  'scheduleWork',
]

const GANTT_ENTRY_TYPES = [
  'ConflictPolicy',
  'GapMode',
  'GanttBucketHit',
  'GanttDependencyPaintInfo',
  'GanttDependencyPainter',
  'GanttDragEndResult',
  'GanttDragMode',
  'GanttDragPreview',
  'GanttDragStart',
  'GanttFrameTimeline',
  'GanttGridEvents',
  'GanttGridFrame',
  'GanttGridFrameRow',
  'GanttGridFrameStats',
  'GanttGridOptions',
  'GanttHit',
  'GanttMilestonePaintInfo',
  'GanttMilestonePainter',
  'GanttResource',
  'GanttRow',
  'GanttRowFrame',
  'GanttRowFrameItem',
  'GanttRowHit',
  'GanttRowLayoutOptions',
  'GanttRowRect',
  'GanttRowWindow',
  'GanttSchedulerOptions',
  'GanttTask',
  'GanttTaskBarPaintInfo',
  'GanttTaskBarPainter',
  'GanttTaskColors',
  'GanttTaskHit',
  'GanttTaskStyle',
  'GanttTaskStyleContext',
  'GanttTaskStyleResolver',
  'GanttTaskVisualState',
  'GanttTheme',
  'GanttThemeOverride',
  'GanttTickPaintInfo',
  'GanttTickPainter',
  'GanttViewMode',
  'GanttWheelInput',
  'RangeCalendar',
  'ScheduleBlockReason',
  'ScheduleConflict',
  'SchedulePreview',
  'ShiftRange',
  'TaskChange',
  'TaskDensityResult',
  'TaskDetailResult',
  'TaskEdit',
  'TaskIndexOptions',
  'TaskQueryResult',
  'TimeAxisOptions',
  'TimePrecision',
  'TimeRange',
  'TimeTick',
  'TimeTickOptions',
  'TimeTickUnit',
  'VisibleTask',
  'WeeklyCalendar',
  'WorkingCalendar',
]

describe('infinitable ./gantt 子路径导出面冻结', () => {
  it('源码不含 export *（星号转售禁令）且不进入主入口', () => {
    expect(readFileSync(join(srcDir, 'gantt.ts'), 'utf8')).not.toContain('export *')
    expect(readFileSync(join(srcDir, 'index.ts'), 'utf8')).not.toContain('@infinitable/gantt')
  })

  it('值导出集合与显式快照一致', () => {
    expect(Object.keys(ganttEntry).sort()).toEqual([...GANTT_ENTRY_VALUES].sort())
  })

  it('类型导出集合与显式快照一致', () => {
    const { values, types } = parseNamedExports(readFileSync(join(srcDir, 'gantt.ts'), 'utf8'))
    expect(types).toEqual([...GANTT_ENTRY_TYPES].sort())
    expect(values).toEqual(Object.keys(ganttEntry).sort())
  })
})
