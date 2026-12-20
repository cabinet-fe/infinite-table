import { describe, expect, it } from 'vitest'

import {
  GanttRowLayout,
  type GanttRow,
  type GanttRowFrame,
  type GanttRowFrameItem,
  type GanttRowLayoutOptions,
  type GanttRowRect,
  type GanttRowWindow,
} from '../src/row-layout'

function flatRows(count: number, prefix = 'r'): GanttRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    label: `${prefix}${i}`,
  }))
}

describe('扁平列表与空数据', () => {
  it('无 parentId 按扁平行处理，默认行高 32', () => {
    const options: GanttRowLayoutOptions = {
      viewportHeight: 20 + 3 * 32 + 32,
      headerHeight: 20,
      overscan: 0,
    }
    const layout = new GanttRowLayout(flatRows(5), options)
    const frame: GanttRowFrame = layout.getFrame()
    const first: GanttRowFrameItem = frame.rows[0]!
    const window: GanttRowWindow = layout.getWindow()
    const rect: GanttRowRect = layout.getRowRect(2)!

    expect(frame).toMatchObject({
      scrollTop: 0,
      headerHeight: 20,
      viewportHeight: 20 + 3 * 32 + 32,
      bodyHeight: 3 * 32 + 32,
      totalHeight: 5 * 32,
    })
    expect(window).toEqual({
      scrollTop: 0,
      headerHeight: 20,
      viewportHeight: 20 + 3 * 32 + 32,
      bodyHeight: 3 * 32 + 32,
      totalHeight: 5 * 32,
      maxScrollTop: 1 * 32,
      visibleStart: 0,
      visibleEnd: 4,
      start: 0,
      end: 4,
      overscan: 0,
    })
    expect(frame.rows.map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3'])
    expect(frame.rows.every((r) => r.visible && !r.expandable && !r.expanded)).toBe(true)
    expect(first).toMatchObject({
      index: 0,
      id: 'r0',
      depth: 0,
      top: 0,
      y: 20,
      height: 32,
      bottom: 32,
      visible: true,
    })
    expect(first.row).toBe(layout.getFrame().rows[0]!.row)
    expect(rect).toEqual({
      index: 2,
      id: 'r2',
      top: 64,
      y: 20 + 64,
      height: 32,
      bottom: 96,
    })
    expect(layout.getRowRect(5)).toBeNull()
    expect(layout.getRowRect(-1)).toBeNull()
    expect(layout.getRowRect(1.5)).toBeNull()
    expect(layout.getRowRectById('r4')!.top).toBe(128)
    expect(layout.getRowRectById('missing')).toBeNull()
  })

  it('空行或零高视口返回空帧，查询安全返回', () => {
    const empty = new GanttRowLayout([], { viewportHeight: 100, headerHeight: 20 })
    expect(empty.rowCount).toBe(0)
    expect(empty.totalHeight).toBe(0)
    expect(empty.maxScrollTop).toBe(0)
    expect(empty.getFrame().rows).toEqual([])
    expect(empty.getRowRect(0)).toBeNull()
    expect(empty.getRowIndexAt(0)).toBe(-1)
    expect(empty.getRowRectById('x')).toBeNull()
    expect(empty.setLeftHeight('x', 40)).toBe(false)
    expect(empty.setRightHeight('x', 40)).toBe(false)
    empty.setScrollTop(100)
    expect(empty.scrollTop).toBe(0)

    const zeroBody = new GanttRowLayout(flatRows(3), {
      viewportHeight: 20,
      headerHeight: 20,
      overscan: 3,
    })
    zeroBody.setScrollTop(30)
    expect(zeroBody.scrollTop).toBe(30)
    zeroBody.setScrollTop(1000)
    expect(zeroBody.scrollTop).toBe(96)
    expect(zeroBody.getWindow()).toMatchObject({
      bodyHeight: 0,
      totalHeight: 96,
      maxScrollTop: 96,
      visibleStart: 0,
      visibleEnd: 0,
      start: 0,
      end: 0,
    })
    expect(zeroBody.getFrame().rows).toEqual([])
  })

  it('重复 id 与循环父子关系抛错，未知父行按根行保留', () => {
    expect(
      () =>
        new GanttRowLayout(
          [
            { id: 'root', label: 'Root' },
            { id: 'a', label: 'A', parentId: 'root' },
            { id: 'a', label: 'A2', parentId: 'root' },
          ],
          { viewportHeight: 100 },
        ),
    ).toThrow(/重复/)
    expect(
      () =>
        new GanttRowLayout(
          [
            { id: 'flat', label: 'Flat 1' },
            { id: 'flat', label: 'Flat 2' },
          ],
          { viewportHeight: 100 },
        ),
    ).toThrow(/重复/)
    expect(
      () =>
        new GanttRowLayout([{ id: 'a', label: 'A', parentId: 'a' }], {
          viewportHeight: 100,
        }),
    ).toThrow(/循环/)

    const orphan = new GanttRowLayout(
      [
        { id: 'x', label: 'X', parentId: 'missing' },
        { id: 'y', label: 'Y' },
      ],
      { viewportHeight: 100 },
    )
    expect(orphan.getFrame().rows.map((r) => r.id)).toEqual(['x', 'y'])
  })
})

describe('树形展平、折叠与深树', () => {
  const rows: GanttRow[] = [
    { id: 'b2', label: 'B2', parentId: 'b' },
    { id: 'a', label: 'A' },
    { id: 'b1', label: 'B1', parentId: 'b' },
    { id: 'a2', label: 'A2', parentId: 'a' },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C' },
    { id: 'a1', label: 'A1', parentId: 'a' },
  ]

  it('支持乱序父子输入，按父子预序输出深度与可展开状态', () => {
    const layout = new GanttRowLayout(rows, {
      viewportHeight: 20 + 7 * 32,
      headerHeight: 20,
      overscan: 0,
    })
    const frame = layout.getFrame()
    expect(frame.rows.map((r) => r.id)).toEqual(['a', 'a2', 'a1', 'b', 'b2', 'b1', 'c'])
    expect(frame.rows.map((r) => r.depth)).toEqual([0, 1, 1, 0, 1, 1, 0])
    expect(frame.rows.map((r) => [r.expandable, r.expanded])).toEqual([
      [true, true],
      [false, false],
      [false, false],
      [true, true],
      [false, false],
      [false, false],
      [false, false],
    ])
    expect(frame.rows.map((r) => r.top)).toEqual([0, 32, 64, 96, 128, 160, 192])
    expect(frame.rows.map((r) => r.y)).toEqual([20, 52, 84, 116, 148, 180, 212])
    expect(layout.isExpandable('a')).toBe(true)
    expect(layout.isExpanded('a')).toBe(true)
    expect(layout.isExpanded('c')).toBe(false)
  })

  it('折叠只隐藏后代并保留边界后的兄弟行', () => {
    const layout = new GanttRowLayout(rows, {
      viewportHeight: 400,
      headerHeight: 20,
      overscan: 0,
    })
    expect(layout.setExpanded('a', false)).toBe(true)
    expect(layout.rowCount).toBe(5)
    expect(layout.totalHeight).toBe(5 * 32)
    let frame = layout.getFrame()
    expect(frame.rows.map((r) => r.id)).toEqual(['a', 'b', 'b2', 'b1', 'c'])
    expect(frame.rows.map((r) => r.depth)).toEqual([0, 0, 1, 1, 0])
    expect(frame.rows[0]).toMatchObject({ expandable: true, expanded: false })
    expect(layout.getRowIndexById('a2')).toBe(-1)
    expect(layout.getRowRectById('a2')).toBeNull()
    expect(layout.getRowIndexAt(64)).toBe(2)

    expect(layout.setExpanded('c', false)).toBe(false)
    expect(layout.toggleExpanded('a')).toBe(true)
    expect(layout.rowCount).toBe(7)

    expect(layout.setExpanded('b', false)).toBe(true)
    frame = layout.getFrame()
    expect(frame.rows.map((r) => r.id)).toEqual(['a', 'a2', 'a1', 'b', 'c'])
    expect(layout.getRowIndexById('c')).toBe(4)
    expect(layout.getRowRectById('c')).toMatchObject({ top: 128, y: 20 + 128 })
    expect(layout.getRowIndexById('b1')).toBe(-1)
    expect(layout.getRowIndexById('b2')).toBe(-1)

    // 被折叠行的高度覆写保留，展开后参与布局
    layout.setRightHeight('b1', 96)
    expect(layout.totalHeight).toBe(5 * 32)
    expect(layout.setExpanded('b', true)).toBe(true)
    expect(layout.getRowIndexById('b1')).toBe(5)
    expect(layout.getRowRectById('b1')!.height).toBe(96)
    expect(layout.totalHeight).toBe(7 * 32 + 64)
  })

  it('初始 collapsedIds 生效', () => {
    const layout = new GanttRowLayout(rows, {
      viewportHeight: 400,
      collapsedIds: ['b'],
    })
    expect(layout.getFrame().rows.map((r) => r.id)).toEqual(['a', 'a2', 'a1', 'b', 'c'])
    expect(layout.isExpanded('b')).toBe(false)
    expect(layout.isExpanded('a')).toBe(true)
  })

  it('折叠上方行或折叠自身时保持可见锚点', () => {
    const tree: GanttRow[] = []
    for (let i = 0; i < 10; i++) {
      tree.push({ id: `p${i}`, label: `P${i}` })
      tree.push({ id: `c${i}a`, label: `C${i}a`, parentId: `p${i}` })
      tree.push({ id: `c${i}b`, label: `C${i}b`, parentId: `p${i}` })
    }
    const layout = new GanttRowLayout(tree, {
      viewportHeight: 130,
      headerHeight: 10,
      rowHeight: 30,
      overscan: 0,
    })
    // p3 初始下标 9，顶部 270；滚动到行内偏移 5
    layout.setScrollTop(275)
    expect(layout.getRowRectById('p3')).toMatchObject({ index: 9, top: 270, y: 5 })

    layout.setExpanded('p0', false)
    expect(layout.rowCount).toBe(28)
    expect(layout.totalHeight).toBe(28 * 30)
    expect(layout.getRowRectById('p3')).toMatchObject({ index: 7, top: 210, y: 5 })
    expect(layout.scrollTop).toBe(215)

    layout.setExpanded('p0', true)
    expect(layout.getRowRectById('p3')).toMatchObject({ index: 9, top: 270, y: 5 })
    expect(layout.scrollTop).toBe(275)

    // 折叠锚点自身所在行：保留该行偏移
    layout.setExpanded('p3', false)
    expect(layout.getRowRectById('p3')).toMatchObject({ index: 9, top: 270, y: 5 })
    expect(layout.scrollTop).toBe(275)
    expect(layout.getRowIndexById('c3a')).toBe(-1)
  })

  it('深树迭代构建与遍历不发生递归溢出', () => {
    const count = 30_000
    const chain: GanttRow[] = Array.from({ length: count }, (_, i) => ({
      id: `n${i}`,
      label: `N${i}`,
      parentId: i === count - 1 ? undefined : `n${i + 1}`,
    }))
    const layout = new GanttRowLayout(chain, {
      viewportHeight: 100,
      headerHeight: 20,
      rowHeight: 10,
      overscan: 1,
    })
    expect(layout.rowCount).toBe(count)
    expect(layout.totalHeight).toBe(count * 10)
    const frame = layout.getFrame()
    expect(frame.rows[0]).toMatchObject({ id: `n${count - 1}`, index: 0, depth: 0, y: 20 })
    expect(frame.rows[1]).toMatchObject({ id: `n${count - 2}`, index: 1, depth: 1, y: 30 })
    expect(frame.rows).toHaveLength(9)
    const last = layout.getRowRectById('n0')!
    expect(last.index).toBe(count - 1)
    expect(last.top).toBe((count - 1) * 10)
    expect(layout.getRowIndexById('n0')).toBe(count - 1)

    expect(layout.setExpanded(`n${count - 1}`, false)).toBe(true)
    expect(layout.rowCount).toBe(1)
    expect(layout.totalHeight).toBe(10)
    expect(layout.getFrame().rows.map((r) => r.id)).toEqual([`n${count - 1}`])
    expect(layout.setExpanded(`n${count - 1}`, true)).toBe(true)
    expect(layout.rowCount).toBe(count)
  })
})

describe('左右行高与最小值', () => {
  it('64px 与 96px 取最大，支持变小、清除与最小行高', () => {
    const layout = new GanttRowLayout(flatRows(3), {
      viewportHeight: 500,
      rowHeight: 32,
      minRowHeight: 24,
      overscan: 0,
    })
    expect(layout.getRowRect(0)!.height).toBe(32)
    expect(layout.totalHeight).toBe(96)

    expect(layout.setLeftHeight('r0', 64)).toBe(true)
    expect(layout.getRowRectById('r0')!.height).toBe(64)
    expect(layout.setRightHeight('r0', 96)).toBe(true)
    expect(layout.getRowRectById('r0')!.height).toBe(96)
    expect(layout.totalHeight).toBe(160)
    expect(layout.getRowRect(1)).toMatchObject({ top: 96, y: 96, height: 32 })
    expect(layout.getRowRect(2)).toMatchObject({ top: 128, bottom: 160 })

    // 两侧取大，且可继续变大 / 变小
    layout.setRightHeight('r0', 64)
    expect(layout.getRowRectById('r0')!.height).toBe(64)
    layout.setLeftHeight('r0', 120)
    expect(layout.getRowRectById('r0')!.height).toBe(120)
    layout.setLeftHeight('r0', 50)
    expect(layout.getRowRectById('r0')!.height).toBe(64)

    // 清除一侧后回退默认行高，另一侧仍然生效
    layout.setRightHeight('r0', null)
    expect(layout.getRowRectById('r0')!.height).toBe(50)
    layout.setLeftHeight('r0', undefined)
    expect(layout.getRowRectById('r0')!.height).toBe(32)

    // 最小行高兜底
    layout.setLeftHeight('r0', 20)
    layout.setRightHeight('r0', 10)
    expect(layout.getRowRectById('r0')!.height).toBe(24)
    expect(layout.totalHeight).toBe(24 + 32 + 32)

    expect(layout.setLeftHeight('missing', 64)).toBe(false)
    expect(() => layout.setLeftHeight('r0', Number.NaN)).toThrow(RangeError)
    expect(() => layout.setRightHeight('r0', Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })

  it('最小行高高于默认行高时所有行至少为最小行高', () => {
    const layout = new GanttRowLayout(flatRows(2), {
      viewportHeight: 300,
      rowHeight: 32,
      minRowHeight: 80,
    })
    expect(layout.getRowRect(0)!.height).toBe(80)
    expect(layout.totalHeight).toBe(160)
    layout.setLeftHeight('r0', 20)
    layout.setRightHeight('r0', 10)
    expect(layout.getRowRectById('r0')!.height).toBe(80)
    layout.setRightHeight('r0', 96)
    expect(layout.getRowRectById('r0')!.height).toBe(96)
  })
})

describe('滚动、表头与 overscan', () => {
  it('帧快照包围可见区与上下缓冲，y 含表头', () => {
    const layout = new GanttRowLayout(flatRows(20), {
      viewportHeight: 124,
      headerHeight: 24,
      rowHeight: 32,
      overscan: 2,
    })
    expect(layout.totalHeight).toBe(640)
    expect(layout.maxScrollTop).toBe(540)

    let frame = layout.getFrame()
    expect(frame).toMatchObject({
      scrollTop: 0,
      headerHeight: 24,
      viewportHeight: 124,
      bodyHeight: 100,
      totalHeight: 640,
      maxScrollTop: 540,
      visibleStart: 0,
      visibleEnd: 4,
      start: 0,
      end: 6,
      overscan: 2,
    })
    expect(frame.rows.map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5'])
    expect(frame.rows.map((r) => r.y)).toEqual([24, 56, 88, 120, 152, 184])
    expect(frame.rows.map((r) => r.visible)).toEqual([true, true, true, true, false, false])
    const { rows, ...window } = frame
    expect(rows).toHaveLength(6)
    expect(window).toEqual(layout.getWindow())

    layout.setScrollTop(400)
    frame = layout.getFrame()
    expect(frame).toMatchObject({
      scrollTop: 400,
      visibleStart: 12,
      visibleEnd: 16,
      start: 10,
      end: 18,
    })
    expect(frame.rows.map((r) => r.id)).toEqual([
      'r10',
      'r11',
      'r12',
      'r13',
      'r14',
      'r15',
      'r16',
      'r17',
    ])
    expect(frame.rows[0]).toMatchObject({ id: 'r10', top: 320, y: -56, visible: false })
    expect(frame.rows[2]).toMatchObject({ id: 'r12', top: 384, y: 8, visible: true })
    expect(frame.rows[5]).toMatchObject({ id: 'r15', top: 480, y: 104, visible: true })
    expect(frame.rows[6]).toMatchObject({ id: 'r16', top: 512, y: 136, visible: false })

    // 滚动越界自动夹取，底部最后一行底部与视口底部对齐
    layout.setScrollTop(99_999)
    expect(layout.scrollTop).toBe(540)
    frame = layout.getFrame()
    expect(frame).toMatchObject({
      scrollTop: 540,
      visibleStart: 16,
      visibleEnd: 20,
      start: 14,
      end: 20,
    })
    const last = frame.rows[frame.rows.length - 1]!
    expect(last).toMatchObject({ id: 'r19', index: 19, y: 92, visible: true })
    expect(last.y + last.height).toBe(124)
    expect(layout.getRowIndexAt(540)).toBe(16)
    expect(layout.getRowIndexAt(640)).toBe(-1)
    expect(layout.getRowIndexAt(-1)).toBe(-1)

    layout.setScrollTop(-10)
    expect(layout.scrollTop).toBe(0)
    layout.scrollBy(40)
    expect(layout.scrollTop).toBe(40)
    layout.scrollBy(10_000)
    expect(layout.scrollTop).toBe(540)

    // 表头与视口高度变化后重新夹取滚动
    layout.setHeaderHeight(40)
    expect(layout.bodyHeight).toBe(84)
    expect(layout.maxScrollTop).toBe(556)
    layout.setViewportHeight(200)
    expect(layout.bodyHeight).toBe(160)
    expect(layout.maxScrollTop).toBe(480)
    expect(layout.scrollTop).toBe(480)
    layout.setViewportHeight(40)
    expect(layout.bodyHeight).toBe(0)
    expect(layout.getFrame().rows).toEqual([])
  })

  it('overscan 为 0 时只返回可见行', () => {
    const layout = new GanttRowLayout(flatRows(10), {
      viewportHeight: 100,
      headerHeight: 0,
      overscan: 0,
    })
    const frame = layout.getFrame()
    expect(frame.start).toBe(0)
    expect(frame.end).toBe(4)
    expect(frame.rows.map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3'])
    layout.setScrollTop(32)
    expect(layout.getFrame().rows.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4'])
  })
})

describe('上方行高变化保持可见锚点', () => {
  it('上方行变高、变小、清除时锚点 y 不变，下方与锚点自身变化不滚动', () => {
    const layout = new GanttRowLayout(flatRows(120, 'r'), {
      viewportHeight: 230,
      headerHeight: 30,
      rowHeight: 40,
      overscan: 1,
    })
    layout.setScrollTop(2015)
    const before = layout.getRowRectById('r50')!
    expect(before).toMatchObject({ index: 50, top: 2000, y: 15 })

    // r10 上方：40 -> 96，+56
    layout.setRightHeight('r10', 96)
    expect(layout.scrollTop).toBe(2071)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2056, y: 15 })

    // r20 上方左高：40 -> 64，+24
    layout.setLeftHeight('r20', 64)
    expect(layout.scrollTop).toBe(2095)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2080, y: 15 })

    // 变小：96 -> 64，-32
    layout.setRightHeight('r10', 64)
    expect(layout.scrollTop).toBe(2063)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2048, y: 15 })

    // 清除右侧：64 -> 40，-24
    layout.setRightHeight('r10', null)
    expect(layout.scrollTop).toBe(2039)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2024, y: 15 })

    // 清除左侧：64 -> 40，-24，回到初始滚动
    layout.setLeftHeight('r20', undefined)
    expect(layout.scrollTop).toBe(2015)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2000, y: 15 })

    // 下方行与锚点行自身变化不改变 scrollTop
    layout.setRightHeight('r51', 80)
    expect(layout.scrollTop).toBe(2015)
    layout.setRightHeight('r50', 96)
    expect(layout.scrollTop).toBe(2015)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2000, y: 15, height: 96 })

    // 紧邻上方行变高 +40
    layout.setLeftHeight('r49', 80)
    expect(layout.scrollTop).toBe(2055)
    expect(layout.getRowRectById('r50')).toMatchObject({ top: 2040, y: 15 })
  })

  it('折叠与高度覆写后保持锚点与内容总高一致', () => {
    const rows: GanttRow[] = [
      { id: 'a', label: 'A' },
      { id: 'a1', label: 'A1', parentId: 'a' },
      { id: 'b', label: 'B' },
      { id: 'b1', label: 'B1', parentId: 'b' },
      { id: 'c', label: 'C' },
    ]
    const layout = new GanttRowLayout(rows, {
      viewportHeight: 100,
      headerHeight: 20,
      rowHeight: 40,
      overscan: 0,
    })
    layout.setScrollTop(85) // 落在 b 行内，偏移 5
    expect(layout.getRowRectById('b')).toMatchObject({ top: 80, y: 15 })
    layout.setRightHeight('a1', 80) // 锚点上方 +40
    expect(layout.scrollTop).toBe(125)
    expect(layout.getRowRectById('b')).toMatchObject({ top: 120, y: 15 })
    expect(layout.totalHeight).toBe(5 * 40 + 40)

    layout.setExpanded('a', false)
    expect(layout.getRowRectById('b')).toMatchObject({ index: 1, top: 40, y: 15 })
    expect(layout.scrollTop).toBe(45)
    expect(layout.totalHeight).toBe(4 * 40)
    expect(layout.getRowIndexById('a1')).toBe(-1)

    layout.setExpanded('a', true)
    expect(layout.getRowRectById('b')).toMatchObject({ index: 2, top: 120, y: 15 })
    expect(layout.scrollTop).toBe(125)
    expect(layout.totalHeight).toBe(5 * 40 + 40)
  })
})

describe('百万行扁平数据', () => {
  it('初始化高效，滚动与高度更新只枚举可见与缓冲行', () => {
    const count = 1_000_000
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `row-${i}`,
      label: `Row ${i}`,
    }))

    const start = performance.now()
    const layout = new GanttRowLayout(rows, {
      viewportHeight: 800,
      headerHeight: 40,
      rowHeight: 28,
      overscan: 3,
    })
    const initMs = performance.now() - start
    expect(initMs).toBeLessThan(2000)
    expect(layout.sourceRowCount).toBe(count)
    expect(layout.rowCount).toBe(count)
    expect(layout.totalHeight).toBe(count * 28)

    layout.setScrollTop(500_000 * 28 + 10)
    const frame = layout.getFrame()
    expect(frame.visibleStart).toBe(500_000)
    expect(frame.visibleEnd).toBe(500_028)
    expect(frame.start).toBe(499_997)
    expect(frame.end).toBe(500_031)
    // 只构造 28 可见行 + 上下各 3 行缓冲
    expect(frame.rows).toHaveLength(34)
    expect(frame.rows[0]).toMatchObject({ id: 'row-499997', visible: false })
    expect(frame.rows[3]).toMatchObject({
      id: 'row-500000',
      index: 500_000,
      visible: true,
      y: 30,
    })
    expect(frame.rows[frame.rows.length - 1]).toMatchObject({
      id: 'row-500030',
      visible: false,
    })
    expect(frame.rows.filter((r) => r.visible)).toHaveLength(28)

    const lastRect = layout.getRowRect(count - 1)!
    expect(lastRect).toMatchObject({
      index: count - 1,
      top: (count - 1) * 28,
      height: 28,
      bottom: count * 28,
    })
    expect(layout.getRowIndexAt(14_000_770)).toBe(500_027)
    expect(layout.getRowIndexAt(layout.totalHeight)).toBe(-1)

    // 首尾各稀疏更新一行高度；首次按 id 更新不触发全量索引构建
    const firstUpdateStart = performance.now()
    expect(layout.setRightHeight('row-500001', 80)).toBe(true)
    expect(performance.now() - firstUpdateStart).toBeLessThan(50)
    expect(layout.setRightHeight('row-10', 120)).toBe(true)
    // row-500001 在锚点下方不滚动；row-10 在锚点上方 +92
    expect(layout.scrollTop).toBe(14_000_010 + 92)
    expect(layout.getRowRectById('row-500000')).toMatchObject({
      top: 500_000 * 28 + 92,
      y: 30,
    })
    expect(layout.totalHeight).toBe(count * 28 + 52 + 92)

    expect(layout.setRightHeight('row-999999', 96)).toBe(true)
    expect(layout.getRowRect(count - 1)!.height).toBe(96)
    expect(layout.totalHeight).toBe(count * 28 + 52 + 92 + 68)
    // 中间行变高后可见范围缩短 2 行，帧仍只包含可见区与缓冲
    expect(layout.getFrame().rows).toHaveLength(32)
    expect(layout.getFrame().rows.every((r) => r.index >= 499_997 && r.index <= 500_028)).toBe(true)
    expect(layout.scrollTop).toBe(14_000_010 + 92)
  })
})

describe('批量行高更新锚点', () => {
  it('同批一行缩小、一行放大保持滚动位置，与修改顺序无关', () => {
    for (const updates of [
      [
        ['A', 32],
        ['B', 60],
      ],
      [
        ['B', 60],
        ['A', 32],
      ],
    ] as const) {
      const layout = new GanttRowLayout(
        [
          { id: 'H', label: 'H' },
          { id: 'A', label: 'A' },
          { id: 'B', label: 'B' },
        ],
        { viewportHeight: 152, headerHeight: 44, rowHeight: 32, overscan: 0 },
      )
      layout.setRightHeight('A', 60)
      layout.setScrollTop(16)
      expect(layout.totalHeight).toBe(124)
      expect(layout.maxScrollTop).toBe(16)
      expect(layout.getRowRectById('H')).toMatchObject({ top: 0, y: 28, height: 32 })

      layout.batchHeightUpdates(() => {
        for (const [id, height] of updates) layout.setRightHeight(id, height)
      })

      expect(layout.scrollTop).toBe(16)
      expect(layout.totalHeight).toBe(124)
      expect(layout.getRowRectById('H')).toMatchObject({ top: 0, y: 28, height: 32 })
      expect(layout.getRowRectById('A')!.height).toBe(32)
      expect(layout.getRowRectById('B')!.height).toBe(60)
    }
  })

  it('批次内上方行改高保留行内偏移，末尾统一 clamp 到新滚动边界', () => {
    const layout = new GanttRowLayout(flatRows(6, 'r'), {
      viewportHeight: 20 + 120,
      headerHeight: 20,
      rowHeight: 20,
      overscan: 0,
    })
    layout.batchHeightUpdates(() => {
      for (const row of flatRows(6, 'r')) layout.setRightHeight(row.id, 40)
    })
    layout.setScrollTop(85)
    expect(layout.getRowRectById('r2')).toMatchObject({ top: 80, y: 15 })

    layout.batchHeightUpdates(() => {
      layout.setRightHeight('r0', 80)
      layout.setRightHeight('r1', 20)
      layout.setRightHeight('r4', 60)
    })
    expect(layout.scrollTop).toBe(105)
    expect(layout.getRowRectById('r2')).toMatchObject({ top: 100, y: 15 })

    layout.batchHeightUpdates(() => {
      layout.setRightHeight('r0', 20)
      layout.setRightHeight('r4', 20)
      layout.setRightHeight('r5', 20)
    })
    expect(layout.totalHeight).toBe(20 + 20 + 40 + 40 + 20 + 20)
    expect(layout.scrollTop).toBe(layout.maxScrollTop)
  })
})
