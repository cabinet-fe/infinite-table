// round-trip 保真测试（迁移自 sheet-core core/io/__test__/io-roundtrip.test.ts，断言口径不变）
// 真实 hucre 读写，非 mock：导出 → 再导入 → 值 / 公式 / 合并 / 样式 / 冻结 / 行高 / 浮动图抽样断言一致。

import { readXlsx, writeXlsx } from 'hucre/xlsx'
import { describe, expect, it } from 'vitest'

import { parseRange } from '../../../src/core/address'
import { Sheet } from '../../../src/core/sheet'
import { Workbook } from '../../../src/core/workbook'
import { exportSheetCsv, exportWorkbookXlsx } from '../../../src/core/io/export'
import { importCsv, importXlsx } from '../../../src/core/io/import'

/** 1×1 红 PNG（最小合法字节） */
const PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

/** 构造含公式 / 合并 / 样式 / 冻结 / 行高 / 日期 / 跨表公式的工作簿 */
function buildWorkbook(): Workbook {
  const workbook = new Workbook()
  const s1 = workbook.activeSheet
  s1.setCellValue({ row: 0, col: 0 }, 42)
  s1.setCellValue({ row: 0, col: 1 }, 'hello')
  s1.setCellValue({ row: 0, col: 2 }, true)
  s1.setCellFormula({ row: 0, col: 3 }, '=A1*2') // 84
  s1.setCellFormula({ row: 0, col: 4 }, '=SUM(A1:C1)') // 区域内文本/布尔忽略 → 42
  s1.setCell({ row: 1, col: 0 }, { v: 45000, t: 'd' }) // 日期序列
  s1.setCell({ row: 1, col: 1 }, { v: '#DIV/0!', t: 'e' }) // 错误格
  s1.setCellValue({ row: 2, col: 0 }, 'merged') // 合并锚点 A3
  s1.mergeCells(parseRange('A3:B4')!)
  s1.setCellStyle(parseRange('A1')!, {
    fill: { color: '#FF0000' },
    border: {
      top: { style: 'thin', width: 1, color: '#000000' },
      bottom: { style: 'dashed', width: 1, color: '#00FF00' },
    },
  })
  s1.setCellStyle(parseRange('B1')!, {
    fill: { color: '#FF0000' },
    border: {
      top: { style: 'thin', width: 1, color: '#000000' },
      bottom: { style: 'dashed', width: 1, color: '#00FF00' },
    },
  }) // 与 A1 完全相同 → 共享一份样式定义
  // 文本样式组合：红字 + 加粗斜体下划线删除线 + 字号 + 居中 + 换行
  s1.setCellValue({ row: 5, col: 0 }, 'styled')
  s1.setCellStyle(parseRange('A6')!, {
    font: {
      color: '#FF0000',
      bold: true,
      italic: true,
      underline: true,
      strikethrough: true,
      size: 16,
    },
    align: { horizontal: 'center', vertical: 'middle', wrap: true },
  })
  s1.setFrozen(1, 2)
  s1.setRowHeight(1, 40)
  s1.setRowHeight(5, 24)
  // 默认尺寸（选用换算对称的像素值）
  s1.setDefaultRowHeight(32) // 24pt
  s1.setDefaultColWidth(89) // 12 chars（px' = chars*7+5 对称）
  // 选用换算对称的像素值：chars = round((px-5)/7)，px' = chars*7+5
  s1.setColWidth(0, 117) // 16 chars
  s1.setColWidth(2, 145) // 20 chars

  const s2 = workbook.addSheet('S2')
  s2.setCellValue({ row: 0, col: 0 }, 10)
  s2.setCellFormula({ row: 0, col: 1 }, '=Sheet1!A1+1') // 跨表：43
  return workbook
}

describe('XLSX round-trip（导出 → 导入）', () => {
  it('区分文本与同名错误值，保留末尾空行的行高', async () => {
    const workbook = new Workbook()
    const sheet = workbook.activeSheet
    sheet.setCellValue({ row: 0, col: 0 }, '#N/A')
    sheet.setCell({ row: 0, col: 1 }, { v: '#N/A', t: 'e' })
    sheet.setCellFormula({ row: 0, col: 2 }, '=1/0')
    sheet.setCellFormula({ row: 0, col: 3 }, '="#DIV/0!"')
    sheet.setRowHeight(10000, 40)
    const bytes = await exportWorkbookXlsx(workbook)
    const file = await readXlsx(bytes, { sparse: true })
    expect(file.sheets[0]!.rowDefs?.get(10000)?.height).toBe(30)
    const cells = file.sheets[0]!.cells!
    expect(cells.get('0,2')).toMatchObject({ formulaResult: '#DIV/0!', formulaResultType: 'error' })
    expect(cells.get('0,3')?.formulaResult).toBe('#DIV/0!')
    expect(cells.get('0,3')?.formulaResultType).toBeUndefined()
    const imported = (await importXlsx(bytes)).activeSheet
    expect(imported.getCellData({ row: 0, col: 0 })).toMatchObject({ v: '#N/A', t: 's' })
    expect(imported.getCellData({ row: 0, col: 1 })).toMatchObject({ v: '#N/A', t: 'e' })
  })

  it.each(['1900', '1904'] as const)(
    '%s 日期系统中保留纯时间、合并格时长的数值，日期时间按日期导入',
    async (dateSystem) => {
      const bytes = await writeXlsx({
        dateSystem,
        sheets: [
          {
            name: '工时',
            rows: [[0.123456789, 1.25, null, 45306.123456789, 60]],
            merges: [{ startRow: 0, startCol: 1, endRow: 0, endCol: 2 }],
            cells: new Map([
              ['0,0', { style: { numFmt: 'h"时"mm"分"ss"秒"', font: { bold: true } } }],
              ['0,1', { style: { numFmt: '[h]:mm:ss' } }],
              ['0,3', { style: { numFmt: 'yyyy-mm-dd hh:mm:ss' } }],
              ['0,4', { style: { numFmt: 'yyyy-mm-dd' } }],
            ]),
          },
        ],
      })
      const workbook = await importXlsx(bytes)
      const sheet = workbook.activeSheet
      expect(sheet.getCellStyle({ row: 0, col: 0 })?.font?.bold).toBe(true)
      const roundtrip = await importXlsx(await exportWorkbookXlsx(workbook))
      for (const target of [sheet, roundtrip.activeSheet]) {
        const offset = dateSystem === '1900' ? 0 : 1462
        expect(target.getCellData({ row: 0, col: 3 })).toMatchObject({
          t: 'd',
          v: 45306.123456789 + offset,
        })
        expect(target.getCellData({ row: 0, col: 4 })).toMatchObject({ v: 60 + offset, t: 'd' })
        expect(target.getCellData({ row: 0, col: 0 })).toMatchObject({ v: 0.123456789, t: 'n' })
        expect(target.getCellData({ row: 0, col: 1 })).toMatchObject({ v: 1.25, t: 'n' })
        expect(target.getCellStyle({ row: 0, col: 0 })?.numFmt).toBeUndefined()
        expect(target.getCellStyle({ row: 0, col: 1 })?.numFmt).toBeUndefined()
      }
    },
  )

  it('值 / 公式 / 合并 / 样式 / 冻结 / 行高 / 列宽 / 日期 / 错误格 / 跨表公式一致', async () => {
    const source = buildWorkbook()
    const buffer = await exportWorkbookXlsx(source)
    expect(buffer).toBeInstanceOf(Uint8Array)
    expect(buffer.length).toBeGreaterThan(100)

    const imported = await importXlsx(buffer)
    expect(imported.sheetCount).toBe(2)
    // 源表名 'Sheet1'（buildWorkbook 未改名）→ 导入后同名
    const s1 = imported.getSheet('Sheet1')!
    const s2 = imported.getSheet('S2')!

    // 值
    expect(s1.getCellData({ row: 0, col: 0 })).toMatchObject({ v: 42, t: 'n' })
    expect(s1.getCellData({ row: 0, col: 1 })).toMatchObject({ v: 'hello', t: 's' })
    expect(s1.getCellData({ row: 0, col: 2 })).toMatchObject({ v: true, t: 'b' })
    // 公式：原文 + 本地引擎计算缓存
    expect(s1.getCellData({ row: 0, col: 3 })).toMatchObject({ f: 'A1*2', v: 84 })
    expect(s1.getCellData({ row: 0, col: 4 })).toMatchObject({ f: 'SUM(A1:C1)', v: 42 })
    // 日期（serial 45000 round-trip）+ 错误格
    expect(s1.getCellData({ row: 1, col: 0 })).toMatchObject({ v: 45000, t: 'd' })
    expect(s1.getCellData({ row: 1, col: 1 })).toMatchObject({ v: '#DIV/0!', t: 'e' })
    // 合并（A3:B4 → 覆盖格 B4 显示锚点值）
    expect(s1.getCellInfo({ row: 3, col: 1 }).kind).toBe('merged-covered')
    expect(s1.getDisplayValue({ row: 3, col: 1 })).toBe('merged')
    // 样式（fill + 四边 border；同样式共享一份定义）。
    // 模型未声明 vertical 的样式导出时补 UI 缺省 center → 导入读回显式 middle
    expect(s1.getCellStyle({ row: 0, col: 0 })).toEqual({
      fill: { color: '#FF0000' },
      border: {
        top: { style: 'thin', width: 1, color: '#000000' },
        bottom: { style: 'dashed', width: 1, color: '#00FF00' },
      },
      align: { vertical: 'middle' },
    })
    expect(s1.getCellStyle({ row: 0, col: 1 })).toEqual(s1.getCellStyle({ row: 0, col: 0 }))
    expect(s1.getCellData({ row: 0, col: 0 })!.s).toBe(s1.getCellData({ row: 0, col: 1 })!.s)
    // 文本样式 round-trip（红字/B/I/U/S/字号/对齐/换行）
    expect(s1.getCellData({ row: 5, col: 0 })).toMatchObject({ v: 'styled', t: 's' })
    expect(s1.getCellStyle({ row: 5, col: 0 })).toEqual({
      font: {
        color: '#FF0000',
        bold: true,
        italic: true,
        underline: true,
        strikethrough: true,
        size: 16,
      },
      align: { horizontal: 'center', vertical: 'middle', wrap: true },
    })
    // 冻结 / 行高（40px → 30pt → 40px；24px → 18pt → 24px）
    expect(s1.frozen).toEqual({ rows: 1, cols: 2 })
    expect(s1.getRowHeight(1)).toBe(40)
    expect(s1.getRowHeight(5)).toBe(24)
    // 列宽（117px ↔ 16 chars；145px ↔ 20 chars）
    expect(s1.getColWidth(0)).toBe(117)
    expect(s1.getColWidth(2)).toBe(145)
    // 默认尺寸（32px ↔ 24pt；89px ↔ 12 chars）
    expect(s1.defaultRowHeight).toBe(32)
    expect(s1.defaultColWidth).toBe(89)
    // 跨表公式
    expect(s2.getCellData({ row: 0, col: 1 })).toMatchObject({ f: 'Sheet1!A1+1', v: 43 })
    // 触发跨表重算仍正确
    s1.setCellValue({ row: 0, col: 0 }, 100)
    expect(s2.getCellData({ row: 0, col: 1 })).toMatchObject({ v: 101 })
  })

  it('导入为单 undo 单元：undo 恢复导入前状态（空表）', async () => {
    const buffer = await exportWorkbookXlsx(buildWorkbook())
    const imported = await importXlsx(buffer)
    const s1 = imported.getSheet('Sheet1')!

    expect(s1.history.undoSize).toBe(1)
    expect(s1.undo()).toBe(true)
    expect(s1.store.size).toBe(0)
    expect(s1.merges.size).toBe(0)

    expect(s1.redo()).toBe(true)
    expect(s1.getCellData({ row: 0, col: 0 })).toMatchObject({ v: 42 })
    expect(s1.merges.size).toBe(1)
  })

  it('未声明默认行高：导出回落 UI 缺省 21pt，导入物化 28px（与 UI 渲染一致）', async () => {
    const source = new Workbook()
    source.activeSheet.setCellValue({ row: 0, col: 0 }, 'x')

    const buffer = await exportWorkbookXlsx(source)
    const imported = await importXlsx(buffer)
    // 导出 28px → 21pt（sheetFormatPr）；导入 21pt × 4/3 = 28px
    expect(imported.getSheet('Sheet1')!.defaultRowHeight).toBe(28)
  })

  it('合并区覆盖格样式物化：带样式合并区导出后再导入，锚点样式与合并一致', async () => {
    const source = new Workbook()
    const s = source.activeSheet
    s.setCellValue({ row: 0, col: 0 }, 'band')
    s.setCellStyle(parseRange('A1')!, {
      fill: { color: '#FF0000' },
      border: { bottom: { style: 'thin', width: 1, color: '#000000' } },
    })
    s.mergeCells(parseRange('A1:C1')!)

    const buffer = await exportWorkbookXlsx(source)
    const imported = await importXlsx(buffer)
    const t = imported.getSheet('Sheet1')!
    // 导入端把覆盖格的边缘边框汇总回锚点：样式应与源锚点一致（含导出补的 UI 缺省居中）
    expect(t.getCellStyle({ row: 0, col: 0 })).toEqual({
      fill: { color: '#FF0000' },
      border: { bottom: { style: 'thin', width: 1, color: '#000000' } },
      align: { vertical: 'middle' },
    })
    expect(t.getCellData({ row: 0, col: 0 })).toMatchObject({ v: 'band', t: 's' })
    expect(t.getDisplayValue({ row: 0, col: 2 })).toBe('band')
  })

  it('无样式值格：导出补 UI 缺省垂直居中，导入读回显式 middle（观感与 UI 一致）', async () => {
    const source = new Workbook()
    source.activeSheet.setCellValue({ row: 0, col: 0 }, 'plain')

    const buffer = await exportWorkbookXlsx(source)
    const imported = await importXlsx(buffer)
    expect(imported.getSheet('Sheet1')!.getCellStyle({ row: 0, col: 0 })).toEqual({
      align: { vertical: 'middle' },
    })
  })

  it('浮动图：字节 / 类型 / 锚点 / 尺寸 round-trip 一致', async () => {
    const source = new Workbook()
    source.activeSheet.setCellValue({ row: 0, col: 0 }, 'with-image')
    source.activeSheet.insertImage({
      data: PNG_1X1,
      type: 'png',
      anchor: { from: { row: 2, col: 1 }, to: { row: 6, col: 3 } },
      width: 200,
      height: 120,
      altText: 'demo',
      title: 'Logo',
    })

    const buffer = await exportWorkbookXlsx(source)
    const imported = await importXlsx(buffer)
    const images = imported.activeSheet.getImages()
    expect(images).toHaveLength(1)
    const img = images[0]!
    expect(img.type).toBe('png')
    expect(img.anchor).toEqual({ from: { row: 2, col: 1 }, to: { row: 6, col: 3 } })
    expect(img.width).toBe(200)
    expect(img.height).toBe(120)
    expect(img.altText).toBe('demo')
    expect(img.title).toBe('Logo')
    expect([...img.data]).toEqual([...PNG_1X1])
    // id 为导入端新生成，不必与导出去重
    expect(img.id).toBeTruthy()
  })
})

describe('CSV round-trip（导出 → 导入）', () => {
  it('日期按 1900 系统转换，跨过伪闰日并保留 UTC 时间', () => {
    const sheet = new Sheet()
    importCsv('1900-01-01,1900-02-28,1900-03-01,2021-01-01,2021-01-01T06:00:00', sheet)
    expect([0, 1, 2, 3, 4].map((col) => sheet.getCellData({ row: 0, col })?.v)).toEqual([
      1, 59, 61, 44197, 44197.25,
    ])
  })

  it('值 / 公式计算值 / 合并锚点显示 / 类型推断', () => {
    const workbook = new Workbook()
    const sheet = workbook.activeSheet
    sheet.setCellValue({ row: 0, col: 0 }, 1)
    sheet.setCellValue({ row: 0, col: 1 }, 'hello')
    sheet.setCellFormula({ row: 0, col: 2 }, '=A1*3') // 3
    sheet.setCellValue({ row: 1, col: 0 }, 'anchor')
    sheet.mergeCells(parseRange('A2:B2')!)

    const csv = exportSheetCsv(sheet)
    // hucre writeCsv：行间 \r\n、最后一行无
    expect(csv).toBe('\uFEFF1,hello,3\r\nanchor,,')

    // 导入到新表（覆盖写入 A1 起区域）
    const target = new Sheet()
    importCsv(csv, target)
    expect(target.getCellData({ row: 0, col: 0 })).toEqual({ v: 1, t: 'n' })
    expect(target.getCellData({ row: 0, col: 1 })).toEqual({ v: 'hello', t: 's' })
    // CSV 无公式语义：计算值 3 以数字文本回写（typeInference 转数字）
    expect(target.getCellData({ row: 0, col: 2 })).toEqual({ v: 3, t: 'n' })
    expect(target.getCellData({ row: 1, col: 0 })).toEqual({ v: 'anchor', t: 's' })
  })

  it('含图片时 CSV 导出忽略图片不报错', () => {
    const sheet = new Sheet()
    sheet.setCellValue({ row: 0, col: 0 }, 9)
    sheet.insertImage({
      data: PNG_1X1,
      type: 'png',
      anchor: { from: { row: 0, col: 1 } },
      width: 32,
      height: 32,
    })
    expect(() => exportSheetCsv(sheet)).not.toThrow()
    expect(exportSheetCsv(sheet)).toBe('\uFEFF9')
  })
})
