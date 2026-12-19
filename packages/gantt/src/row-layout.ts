// 甘特行虚拟布局：只维护行顺序、可见范围与可变行高索引，不涉及 DOM、事件或排期。
// 行高使用树状数组（Fenwick）前缀和定位；折叠 / 展开与深树遍历均为迭代实现。

export interface GanttRow {
  id: string
  label: string
  parentId?: string
  [key: string]: unknown
}

export interface GanttRowLayoutOptions {
  /** 视口总高度（含表头） */
  viewportHeight: number
  /** 表头高度，默认 0 */
  headerHeight?: number
  /** 初始纵向滚动距离（相对行内容顶部，不含表头），默认 0 */
  scrollTop?: number
  /** 未覆写左右高度时的默认行高，默认 32 */
  rowHeight?: number
  /** 最小行高，默认 1 */
  minRowHeight?: number
  /** 可见区上下各多取的行数，默认 2 */
  overscan?: number
  /** 初始折叠的行 id；默认全部展开 */
  collapsedIds?: Iterable<string>
}

export interface GanttRowRect {
  index: number
  id: string
  /** 行顶在内容坐标中的位置（不含表头） */
  top: number
  /** 行顶相对视口的位置（含表头并扣除 scrollTop） */
  y: number
  height: number
  bottom: number
}

export interface GanttRowWindow {
  scrollTop: number
  headerHeight: number
  viewportHeight: number
  bodyHeight: number
  totalHeight: number
  maxScrollTop: number
  /** 可见区行下标区间 [visibleStart, visibleEnd) */
  visibleStart: number
  visibleEnd: number
  /** 含 overscan 的渲染区间 [start, end) */
  start: number
  end: number
  overscan: number
}

export interface GanttRowFrameItem {
  index: number
  id: string
  depth: number
  row: GanttRow
  expandable: boolean
  expanded: boolean
  /** 相对内容顶部（不含表头） */
  top: number
  /** 相对视口（含表头并扣除 scrollTop） */
  y: number
  height: number
  bottom: number
  /** 是否落在实际可见区（非 overscan） */
  visible: boolean
}

export interface GanttRowFrame extends GanttRowWindow {
  rows: GanttRowFrameItem[]
}

interface RowRange {
  visibleStart: number
  visibleEnd: number
  start: number
  end: number
}

const EMPTY_INT32 = new Int32Array(0)

function requireFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} 必须为有限数字`)
  }
  return value
}

function requireNonNegative(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} 必须为非负有限数字`)
  }
  return value
}

function requirePositive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} 必须为正有限数字`)
  }
  return value
}

function normalizeHeightInput(pixels: number | null | undefined): number | null {
  if (pixels === null || pixels === undefined) return null
  if (!Number.isFinite(pixels)) {
    throw new RangeError('行高必须为有限数字或 null')
  }
  return pixels
}

export class GanttRowLayout {
  private readonly rows: readonly GanttRow[]
  private readonly flat: boolean
  private readonly rowHeightValue: number
  private readonly minRowHeightValue: number
  private readonly overscanValue: number
  private viewportHeightValue: number
  private headerHeightValue: number
  private scrollTopValue: number
  private visibleCountValue: number
  private totalHeightValue = 0
  private readonly heights: Float64Array
  private readonly fenwick: Float64Array
  private readonly leftHeights = new Map<number, number>()
  private readonly rightHeights = new Map<number, number>()
  private readonly collapsedSources = new Set<number>()
  private readonly firstChild: Int32Array
  private readonly lastChild: Int32Array
  private readonly prevSibling: Int32Array
  private readonly roots: number[]
  private readonly idIndex: Map<string, number>
  private readonly visibleSource: Int32Array
  private readonly visibleDepth: Uint32Array
  private readonly positionBySource: Int32Array

  constructor(rows: readonly GanttRow[], options: GanttRowLayoutOptions) {
    this.rows = rows
    this.viewportHeightValue = requireNonNegative(options.viewportHeight, 'viewportHeight')
    this.headerHeightValue = requireNonNegative(options.headerHeight ?? 0, 'headerHeight')
    this.rowHeightValue = requirePositive(options.rowHeight ?? 32, 'rowHeight')
    this.minRowHeightValue = requirePositive(options.minRowHeight ?? 1, 'minRowHeight')
    const overscan = requireNonNegative(options.overscan ?? 2, 'overscan')
    this.overscanValue = Math.floor(overscan)

    const count = rows.length
    this.heights = new Float64Array(count)
    this.fenwick = new Float64Array(count + 1)

    const idIndex = new Map<string, number>()
    let flat = true
    for (let i = 0; i < count; i++) {
      const row = rows[i]!
      const { id, parentId } = row
      if (idIndex.has(id)) {
        throw new Error(`GanttRowLayout: 行 id 重复：${id}`)
      }
      idIndex.set(id, i)
      if (flat && parentId !== undefined && parentId !== null && parentId !== '') {
        flat = false
      }
    }
    this.flat = flat
    this.idIndex = idIndex

    if (flat) {
      this.firstChild = EMPTY_INT32
      this.lastChild = EMPTY_INT32
      this.prevSibling = EMPTY_INT32
      this.roots = []
      this.visibleSource = EMPTY_INT32
      this.visibleDepth = new Uint32Array(0)
      this.positionBySource = EMPTY_INT32
      this.visibleCountValue = count
      this.rebuildHeights()
    } else {
      const firstChild = new Int32Array(count).fill(-1)
      const lastChild = new Int32Array(count).fill(-1)
      const prevSibling = new Int32Array(count).fill(-1)
      const roots: number[] = []
      for (let i = 0; i < count; i++) {
        const parentId = rows[i]!.parentId
        if (parentId === undefined || parentId === null || parentId === '') {
          roots.push(i)
          continue
        }
        const parent = idIndex.get(parentId)
        if (parent === undefined) {
          // 父行缺失时按根行处理，避免整棵树不可见
          roots.push(i)
          continue
        }
        const last = lastChild[parent]!
        if (last === -1) {
          firstChild[parent] = i
        } else {
          prevSibling[i] = last
        }
        lastChild[parent] = i
      }
      this.firstChild = firstChild
      this.lastChild = lastChild
      this.prevSibling = prevSibling
      this.roots = roots
      this.visibleSource = new Int32Array(count)
      this.visibleDepth = new Uint32Array(count)
      this.positionBySource = new Int32Array(count)
      this.visibleCountValue = 0
      this.assertTreeAcyclic()
      if (options.collapsedIds) {
        for (const id of options.collapsedIds) {
          const source = idIndex.get(id)
          if (source !== undefined) this.collapsedSources.add(source)
        }
      }
      this.rebuildTreeVisibility()
      this.rebuildHeights()
    }

    const initialScrollTop = requireFinite(options.scrollTop ?? 0, 'scrollTop')
    this.scrollTopValue = this.clampScroll(initialScrollTop)
  }

  /** 当前未折叠的可见行数 */
  get rowCount(): number {
    return this.visibleCountValue
  }

  /** 原始输入行数 */
  get sourceRowCount(): number {
    return this.rows.length
  }

  get scrollTop(): number {
    return this.scrollTopValue
  }

  get totalHeight(): number {
    return this.totalHeightValue
  }

  get headerHeight(): number {
    return this.headerHeightValue
  }

  get viewportHeight(): number {
    return this.viewportHeightValue
  }

  get bodyHeight(): number {
    return Math.max(0, this.viewportHeightValue - this.headerHeightValue)
  }

  get maxScrollTop(): number {
    return Math.max(0, this.totalHeightValue - this.bodyHeight)
  }

  get overscan(): number {
    return this.overscanValue
  }

  setViewportHeight(height: number): void {
    this.viewportHeightValue = requireNonNegative(height, 'viewportHeight')
    this.scrollTopValue = this.clampScroll(this.scrollTopValue)
  }

  setHeaderHeight(height: number): void {
    this.headerHeightValue = requireNonNegative(height, 'headerHeight')
    this.scrollTopValue = this.clampScroll(this.scrollTopValue)
  }

  setScrollTop(scrollTop: number): void {
    this.scrollTopValue = this.clampScroll(requireFinite(scrollTop, 'scrollTop'))
  }

  scrollBy(delta: number): void {
    this.scrollTopValue = this.clampScroll(this.scrollTopValue + requireFinite(delta, 'delta'))
  }

  /**
   * 设置行左侧高度；null / undefined 清除该侧覆写。
   * 行高取左右高度（未设置时回退默认行高）与最小行高的最大值。
   */
  setLeftHeight(id: string, pixels: number | null | undefined): boolean {
    const value = normalizeHeightInput(pixels)
    const source = this.sourceIndexOf(id)
    if (source < 0) return false
    this.applyHeight(source, this.leftHeights, value)
    return true
  }

  /** 设置行右侧高度；null / undefined 清除该侧覆写。 */
  setRightHeight(id: string, pixels: number | null | undefined): boolean {
    const value = normalizeHeightInput(pixels)
    const source = this.sourceIndexOf(id)
    if (source < 0) return false
    this.applyHeight(source, this.rightHeights, value)
    return true
  }

  /** 设置折叠状态；仅对含子行的行生效，返回是否命中可展开行 */
  setExpanded(id: string, expanded: boolean): boolean {
    if (this.flat) return false
    const source = this.idIndex.get(id)
    if (source === undefined || this.firstChild[source] === -1) return false
    const collapsed = this.collapsedSources.has(source)
    if (expanded ? !collapsed : collapsed) return true

    let anchorSource = -1
    let anchorOffset = 0
    if (this.visibleCountValue > 0 && this.bodyHeight > 0) {
      const anchorPosition =
        this.scrollTopValue > 0 ? this.findIndexAtOffset(this.scrollTopValue) : 0
      if (anchorPosition >= 0) {
        anchorSource = this.sourceAt(anchorPosition)
        anchorOffset = this.scrollTopValue - this.prefixSum(anchorPosition)
      }
    }

    if (expanded) this.collapsedSources.delete(source)
    else this.collapsedSources.add(source)

    this.rebuildTreeVisibility()
    this.rebuildHeights()

    let nextScrollTop = this.scrollTopValue
    if (anchorSource !== -1) {
      let targetSource = anchorSource
      let offset = anchorOffset
      if ((this.positionBySource[anchorSource] ?? -1) === -1) {
        // 锚点被折叠隐藏时退回到被折叠行本身
        if ((this.positionBySource[source] ?? -1) !== -1) {
          targetSource = source
          offset = 0
        }
      }
      const targetPosition = this.positionBySource[targetSource] ?? -1
      if (targetPosition >= 0) {
        nextScrollTop = this.prefixSum(targetPosition) + offset
      }
    }
    this.scrollTopValue = this.clampScroll(nextScrollTop)
    return true
  }

  toggleExpanded(id: string): boolean {
    if (this.flat) return false
    const source = this.idIndex.get(id)
    if (source === undefined || this.firstChild[source] === -1) return false
    return this.setExpanded(id, this.collapsedSources.has(source))
  }

  isExpanded(id: string): boolean {
    if (this.flat) return false
    const source = this.idIndex.get(id)
    return (
      source !== undefined && this.firstChild[source] !== -1 && !this.collapsedSources.has(source)
    )
  }

  isExpandable(id: string): boolean {
    if (this.flat) return false
    const source = this.idIndex.get(id)
    return source !== undefined && this.firstChild[source] !== -1
  }

  /** 按可见行下标查询行坐标；越界或非整数返回 null */
  getRowRect(index: number): GanttRowRect | null {
    if (!Number.isInteger(index) || index < 0 || index >= this.visibleCountValue) return null
    const top = this.prefixSum(index)
    const height = this.heights[index]!
    const source = this.sourceAt(index)
    return {
      index,
      id: this.rows[source]!.id,
      top,
      y: this.headerHeightValue + top - this.scrollTopValue,
      height,
      bottom: top + height,
    }
  }

  getRowRectById(id: string): GanttRowRect | null {
    const index = this.getRowIndexById(id)
    return index < 0 ? null : this.getRowRect(index)
  }

  /** 按行 id 查询当前可见行下标；不存在或已折叠隐藏返回 -1 */
  getRowIndexById(id: string): number {
    const source = this.sourceIndexOf(id)
    if (source < 0) return -1
    const position = this.positionOfSource(source)
    return position >= 0 && position < this.visibleCountValue ? position : -1
  }

  /** 按内容坐标（不含表头）命中行下标；越界返回 -1 */
  getRowIndexAt(contentY: number): number {
    if (!Number.isFinite(contentY) || contentY < 0 || contentY >= this.totalHeightValue) {
      return -1
    }
    return this.findIndexAtOffset(contentY)
  }

  getWindow(): GanttRowWindow {
    return this.windowOf(this.computeRange())
  }

  getFrame(): GanttRowFrame {
    const range = this.computeRange()
    const items: GanttRowFrameItem[] = []
    let top = range.start < this.visibleCountValue ? this.prefixSum(range.start) : 0
    for (let index = range.start; index < range.end; index++) {
      const height = this.heights[index]!
      const source = this.sourceAt(index)
      const row = this.rows[source]!
      const expandable = !this.flat && this.firstChild[source] !== -1
      items.push({
        index,
        id: row.id,
        depth: this.flat ? 0 : this.visibleDepth[index]!,
        row,
        expandable,
        expanded: expandable && !this.collapsedSources.has(source),
        top,
        y: this.headerHeightValue + top - this.scrollTopValue,
        height,
        bottom: top + height,
        visible: index >= range.visibleStart && index < range.visibleEnd,
      })
      top += height
    }
    return { ...this.windowOf(range), rows: items }
  }

  private windowOf(range: RowRange): GanttRowWindow {
    return {
      scrollTop: this.scrollTopValue,
      headerHeight: this.headerHeightValue,
      viewportHeight: this.viewportHeightValue,
      bodyHeight: this.bodyHeight,
      totalHeight: this.totalHeightValue,
      maxScrollTop: this.maxScrollTop,
      visibleStart: range.visibleStart,
      visibleEnd: range.visibleEnd,
      start: range.start,
      end: range.end,
      overscan: this.overscanValue,
    }
  }

  private computeRange(): RowRange {
    const count = this.visibleCountValue
    if (count === 0 || this.bodyHeight <= 0 || this.totalHeightValue <= 0) {
      return { visibleStart: 0, visibleEnd: 0, start: 0, end: 0 }
    }
    const visibleStart = this.findIndexAtOffset(this.scrollTopValue)
    if (visibleStart < 0) {
      return { visibleStart: 0, visibleEnd: 0, start: 0, end: 0 }
    }
    const visibleEnd = this.lowerBoundPrefix(this.scrollTopValue + this.bodyHeight)
    return {
      visibleStart,
      visibleEnd,
      start: Math.max(0, visibleStart - this.overscanValue),
      end: Math.min(count, visibleEnd + this.overscanValue),
    }
  }

  private clampScroll(value: number): number {
    if (value <= 0) return 0
    const max = this.maxScrollTop
    return value > max ? max : value
  }

  private sourceIndexOf(id: string): number {
    return this.idIndex.get(id) ?? -1
  }

  private positionOfSource(source: number): number {
    return this.flat ? source : (this.positionBySource[source] ?? -1)
  }

  private sourceAt(position: number): number {
    return this.flat ? position : this.visibleSource[position]!
  }

  private resolveHeight(source: number): number {
    const base = this.rowHeightValue
    const left = this.leftHeights.get(source) ?? base
    const right = this.rightHeights.get(source) ?? base
    return Math.max(left, right, this.minRowHeightValue)
  }

  private applyHeight(source: number, overrides: Map<number, number>, value: number | null): void {
    const previous = overrides.get(source)
    if (value === null) {
      if (previous === undefined) return
      overrides.delete(source)
    } else {
      if (previous === value) return
      overrides.set(source, value)
    }

    const position = this.positionOfSource(source)
    if (position < 0 || position >= this.visibleCountValue) return
    const oldHeight = this.heights[position]!
    const newHeight = this.resolveHeight(source)
    if (newHeight === oldHeight) return
    const delta = newHeight - oldHeight

    // 上方行高变化时保持当前首可见行的视口偏移
    const anchorPosition =
      this.scrollTopValue > 0 && this.bodyHeight > 0
        ? this.findIndexAtOffset(this.scrollTopValue)
        : 0

    this.heights[position] = newHeight
    this.addFenwick(position, delta)
    this.totalHeightValue += delta

    const adjusted =
      anchorPosition >= 0 && position < anchorPosition
        ? this.scrollTopValue + delta
        : this.scrollTopValue
    this.scrollTopValue = this.clampScroll(adjusted)
  }

  private assertTreeAcyclic(): void {
    const stack = this.roots.slice()
    let visited = 0
    while (stack.length > 0) {
      const node = stack.pop()!
      visited++
      let child = this.lastChild[node]!
      while (child !== -1) {
        stack.push(child)
        child = this.prevSibling[child]!
      }
    }
    if (visited !== this.rows.length) {
      throw new Error('GanttRowLayout: 行结构存在循环引用')
    }
  }

  private rebuildTreeVisibility(): void {
    const {
      roots,
      firstChild,
      lastChild,
      prevSibling,
      collapsedSources,
      visibleSource,
      visibleDepth,
      positionBySource,
    } = this
    positionBySource.fill(-1)

    const stackNode: number[] = []
    const stackDepth: number[] = []
    for (let i = roots.length - 1; i >= 0; i--) {
      stackNode.push(roots[i]!)
      stackDepth.push(0)
    }

    let visible = 0
    while (stackNode.length > 0) {
      const node = stackNode.pop()!
      const depth = stackDepth.pop()!
      visibleSource[visible] = node
      visibleDepth[visible] = depth
      positionBySource[node] = visible
      visible++
      if (firstChild[node] !== -1 && !collapsedSources.has(node)) {
        let child = lastChild[node]!
        while (child !== -1) {
          stackNode.push(child)
          stackDepth.push(depth + 1)
          child = prevSibling[child]!
        }
      }
    }
    this.visibleCountValue = visible
  }

  private rebuildHeights(): void {
    const count = this.visibleCountValue
    if (this.flat) {
      const base = Math.max(this.rowHeightValue, this.minRowHeightValue)
      this.heights.fill(base, 0, count)
    } else {
      for (let position = 0; position < count; position++) {
        this.heights[position] = this.resolveHeight(this.visibleSource[position]!)
      }
    }
    this.buildFenwick(count)
  }

  private buildFenwick(count: number): void {
    const fenwick = this.fenwick
    fenwick.fill(0, 0, count + 1)
    let total = 0
    for (let i = 1; i <= count; i++) {
      const height = this.heights[i - 1]!
      total += height
      fenwick[i] = fenwick[i]! + height
      const parent = i + (i & -i)
      if (parent <= count) {
        fenwick[parent] = fenwick[parent]! + fenwick[i]!
      }
    }
    this.totalHeightValue = total
  }

  private addFenwick(position: number, delta: number): void {
    const count = this.visibleCountValue
    const fenwick = this.fenwick
    let i = position + 1
    while (i <= count) {
      fenwick[i] = fenwick[i]! + delta
      i += i & -i
    }
  }

  /** 前 count 行的累计高度 */
  private prefixSum(count: number): number {
    const fenwick = this.fenwick
    let sum = 0
    let i = count
    while (i > 0) {
      sum += fenwick[i]!
      i -= i & -i
    }
    return sum
  }

  /** 内容坐标 offset 命中的行下标 */
  private findIndexAtOffset(offset: number): number {
    const count = this.visibleCountValue
    if (count === 0 || offset < 0 || offset >= this.totalHeightValue) return -1
    const fenwick = this.fenwick
    let index = 0
    let remaining = offset
    let bit = 1 << (31 - Math.clz32(count))
    while (bit > 0) {
      const next = index + bit
      if (next <= count && fenwick[next]! <= remaining) {
        index = next
        remaining -= fenwick[next]!
      }
      bit >>= 1
    }
    return index < count ? index : count - 1
  }

  /** 最小的前 k 行累计高度 >= target 的 k，范围 [0, count] */
  private lowerBoundPrefix(target: number): number {
    const count = this.visibleCountValue
    if (count === 0 || target <= 0) return 0
    const fenwick = this.fenwick
    let index = 0
    let remaining = target
    let bit = 1 << (31 - Math.clz32(count))
    while (bit > 0) {
      const next = index + bit
      if (next <= count && fenwick[next]! < remaining) {
        index = next
        remaining -= fenwick[next]!
      }
      bit >>= 1
    }
    return index < count ? index + 1 : count
  }
}
