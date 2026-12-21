/**
 * 甘特时间轴几何与单行任务索引。
 *
 * - TimeAxis：纯数值视口模型（UTC epoch 毫秒 + 像素），不依赖 DOM，
 *   提供平移、时间/像素互转、指针锚定连续缩放与视口内 UTC 自适应刻度。
 * - TaskIndex：单行任务区间索引，低密度枚举相交任务并给出 lane，
 *   高密度按像素桶精确统计分布，避免逐帧遍历大量任务。
 */
import type { TimeRange } from './calendar.js'
import type { GanttTask } from './types.js'

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const DEFAULT_MIN_SPAN_MS = MINUTE_MS
const DEFAULT_MAX_SPAN_MS = 10 * 366 * DAY_MS
const DEFAULT_MIN_TICK_SPACING_PX = 64
const MIN_DATE_MS = -8_640_000_000_000_000
const MAX_DATE_MS = 8_640_000_000_000_000

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} 必须是有限数字`)
}

function assertPositive(value: number, name: string): void {
  assertFinite(value, name)
  if (value <= 0) throw new RangeError(`${name} 必须大于 0`)
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

/** 用 UTC 年月日构造时间戳（避免 Date.UTC 对 0–99 年的 1900 偏移） */
function utcTimestamp(year: number, month: number, day = 1, hour = 0, minute = 0): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month, day)
  date.setUTCHours(hour, minute, 0, 0)
  return date.getTime()
}

/** 时间轴视口配置 */
export interface TimeAxisOptions {
  /** 最小可见时间跨度（毫秒），默认 1 分钟 */
  minSpanMs?: number
  /** 最大可见时间跨度（毫秒），默认 10 年（按 366 天/年估算） */
  maxSpanMs?: number
}

/** 刻度单位 */
export type TimeTickUnit = 'year' | 'quarter' | 'month' | 'day' | 'hour' | 'minute'

/** 自适应刻度 */
export interface TimeTick {
  /** 刻度时间（UTC 毫秒） */
  time: number
  /** 对应视口像素坐标 */
  x: number
  /** 中文标签 */
  label: string
  unit: TimeTickUnit
}

/** 刻度生成选项 */
export interface TimeTickOptions {
  /** 期望的最小刻度像素间距，默认 64；实际按 UTC 日历边界生成 */
  minSpacingPx?: number
}

interface TickLevel {
  unit: TimeTickUnit
  step: number
  nominalMs: number
}

const TICK_LEVELS: readonly TickLevel[] = [
  { unit: 'minute', step: 1, nominalMs: MINUTE_MS },
  { unit: 'minute', step: 5, nominalMs: 5 * MINUTE_MS },
  { unit: 'minute', step: 15, nominalMs: 15 * MINUTE_MS },
  { unit: 'minute', step: 30, nominalMs: 30 * MINUTE_MS },
  { unit: 'hour', step: 1, nominalMs: HOUR_MS },
  { unit: 'hour', step: 3, nominalMs: 3 * HOUR_MS },
  { unit: 'hour', step: 6, nominalMs: 6 * HOUR_MS },
  { unit: 'hour', step: 12, nominalMs: 12 * HOUR_MS },
  { unit: 'day', step: 1, nominalMs: DAY_MS },
  { unit: 'day', step: 2, nominalMs: 2 * DAY_MS },
  { unit: 'day', step: 3, nominalMs: 3 * DAY_MS },
  { unit: 'day', step: 7, nominalMs: 7 * DAY_MS },
  { unit: 'day', step: 14, nominalMs: 14 * DAY_MS },
  { unit: 'month', step: 1, nominalMs: 30 * DAY_MS },
  { unit: 'quarter', step: 3, nominalMs: 91 * DAY_MS },
  { unit: 'year', step: 1, nominalMs: 365 * DAY_MS },
  { unit: 'year', step: 2, nominalMs: 2 * 365 * DAY_MS },
  { unit: 'year', step: 5, nominalMs: 5 * 365 * DAY_MS },
  { unit: 'year', step: 10, nominalMs: 10 * 365 * DAY_MS },
  { unit: 'year', step: 20, nominalMs: 20 * 365 * DAY_MS },
  { unit: 'year', step: 50, nominalMs: 50 * 365 * DAY_MS },
  { unit: 'year', step: 100, nominalMs: 100 * 365 * DAY_MS },
]

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

function formatTick(level: TickLevel, time: number): string {
  const date = new Date(time)
  switch (level.unit) {
    case 'year':
      return `${date.getUTCFullYear()}年`
    case 'quarter':
      return `${date.getUTCFullYear()}年${Math.floor(date.getUTCMonth() / 3) + 1}季度`
    case 'month':
      return `${date.getUTCMonth() + 1}月`
    case 'day':
      return `${date.getUTCDate()}日`
    case 'hour':
      return `${date.getUTCHours()}时`
    case 'minute':
      return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
  }
}

/**
 * 时间轴：以 [start, end) 毫秒视口和像素宽度定义线性映射。
 * x = (time - start) * width / (end - start)。
 */
export class TimeAxis {
  #start: number
  #end: number
  #width: number
  readonly #minSpanMs: number
  readonly #maxSpanMs: number

  constructor(start: number, end: number, width: number, options: TimeAxisOptions = {}) {
    assertFinite(start, 'start')
    assertFinite(end, 'end')
    if (end <= start) throw new RangeError('end 必须大于 start')
    assertPositive(width, 'width')
    const minSpanMs = options.minSpanMs ?? DEFAULT_MIN_SPAN_MS
    const maxSpanMs = options.maxSpanMs ?? DEFAULT_MAX_SPAN_MS
    assertPositive(minSpanMs, 'minSpanMs')
    assertPositive(maxSpanMs, 'maxSpanMs')
    if (maxSpanMs < minSpanMs) throw new RangeError('maxSpanMs 不能小于 minSpanMs')
    this.#start = start
    this.#end = end
    this.#width = width
    this.#minSpanMs = minSpanMs
    this.#maxSpanMs = maxSpanMs
  }

  /** 视口起始时间（含） */
  get start(): number {
    return this.#start
  }

  /** 视口结束时间（不含） */
  get end(): number {
    return this.#end
  }

  /** 视口像素宽度 */
  get width(): number {
    return this.#width
  }

  /** 视口时间跨度（毫秒） */
  get spanMs(): number {
    return this.#end - this.#start
  }

  /** 每毫秒像素数 */
  get pxPerMs(): number {
    return this.#width / (this.#end - this.#start)
  }

  /** 每像素毫秒数 */
  get msPerPx(): number {
    return (this.#end - this.#start) / this.#width
  }

  /** 当前视口时间范围副本 */
  get range(): TimeRange {
    return { start: this.#start, end: this.#end }
  }

  /** 时间转视口像素（不裁剪） */
  timeToX(time: number): number {
    return (time - this.#start) * this.pxPerMs
  }

  /** 视口像素转时间（不裁剪） */
  xToTime(x: number): number {
    return this.#start + x / this.pxPerMs
  }

  /** 按毫秒平移视口；正值向未来移动 */
  panByMs(deltaMs: number): void {
    assertFinite(deltaMs, 'deltaMs')
    this.#start += deltaMs
    this.#end += deltaMs
  }

  /** 按像素平移视口；正值向右滚动（视口时间向未来移动） */
  panByPx(deltaPx: number): void {
    assertFinite(deltaPx, 'deltaPx')
    this.panByMs(deltaPx * this.msPerPx)
  }

  /** 更新视口时间范围 */
  setViewport(start: number, end: number): void {
    assertFinite(start, 'start')
    assertFinite(end, 'end')
    if (end <= start) throw new RangeError('end 必须大于 start')
    this.#start = start
    this.#end = end
  }

  /** 更新视口像素宽度（保持时间范围不变） */
  setWidth(width: number): void {
    assertPositive(width, 'width')
    this.#width = width
  }

  /**
   * 以 anchorPx 为指针锚点连续缩放。
   * factor > 1 放大（跨度缩小），factor < 1 缩小；锚点对应时间保持不动。
   * 跨度限制在 [minSpanMs, maxSpanMs] 内。
   */
  zoomAt(anchorPx: number, factor: number): void {
    assertFinite(anchorPx, 'anchorPx')
    assertPositive(factor, 'factor')
    const nextSpan = clamp(this.spanMs / factor, this.#minSpanMs, this.#maxSpanMs)
    const anchorTime = this.xToTime(anchorPx)
    const nextStart = anchorTime - (anchorPx / this.#width) * nextSpan
    this.#start = nextStart
    this.#end = nextStart + nextSpan
  }

  /**
   * 生成视口 [start, end) 内的 UTC 自适应刻度。
   * 按像素间距选择分钟/小时/日/月/季度/年级别；跨月与跨年按真实日历边界定位。
   */
  ticks(options: TimeTickOptions = {}): TimeTick[] {
    const minSpacingPx = options.minSpacingPx ?? DEFAULT_MIN_TICK_SPACING_PX
    assertPositive(minSpacingPx, 'minSpacingPx')
    const pxPerMs = this.pxPerMs
    let level = TICK_LEVELS[TICK_LEVELS.length - 1]!
    for (const candidate of TICK_LEVELS) {
      if (candidate.nominalMs * pxPerMs >= minSpacingPx) {
        level = candidate
        break
      }
    }

    const ticks: TimeTick[] = []
    const push = (time: number): boolean => {
      if (!Number.isFinite(time)) return false
      if (time > MAX_DATE_MS) return false
      if (time >= this.#end) return false
      // 接近 Date 最小值时向下对齐可能落到合法范围之前：跳过该刻度继续前进，而非终止整轮
      if (time < MIN_DATE_MS) return time < this.#start
      if (time >= this.#start) {
        ticks.push({
          time,
          x: this.timeToX(time),
          label: formatTick(level, time),
          unit: level.unit,
        })
      }
      return true
    }

    switch (level.unit) {
      case 'year': {
        const step = level.step
        let year = Math.floor(new Date(this.#start).getUTCFullYear() / step) * step
        while (true) {
          const time = utcTimestamp(year, 0)
          if (Number.isNaN(time)) {
            if (year < 0) {
              year += step
              continue
            }
            break
          }
          if (!push(time)) break
          year += step
        }
        break
      }
      case 'quarter':
      case 'month': {
        const step = level.step
        const startDate = new Date(this.#start)
        const startMonthIndex = startDate.getUTCFullYear() * 12 + startDate.getUTCMonth()
        let monthIndex = Math.floor(startMonthIndex / step) * step
        while (true) {
          const year = Math.floor(monthIndex / 12)
          const month = monthIndex - year * 12
          const time = utcTimestamp(year, month)
          if (Number.isNaN(time)) {
            if (year < 0) {
              monthIndex += step
              continue
            }
            break
          }
          if (!push(time)) break
          monthIndex += step
        }
        break
      }
      case 'day': {
        const step = level.step
        let dayIndex = Math.floor(Math.floor(this.#start / DAY_MS) / step) * step
        while (true) {
          const time = dayIndex * DAY_MS
          if (!push(time)) break
          dayIndex += step
        }
        break
      }
      case 'hour': {
        const stepMs = level.step * HOUR_MS
        let time = Math.floor(this.#start / stepMs) * stepMs
        while (push(time)) time += stepMs
        break
      }
      case 'minute': {
        const stepMs = level.step * MINUTE_MS
        let time = Math.floor(this.#start / stepMs) * stepMs
        while (push(time)) time += stepMs
        break
      }
    }

    return ticks
  }
}

/** 详细模式下的可见任务 */
export interface VisibleTask {
  /** 原始任务对象 */
  task: GanttTask
  /** 输入数组中的原始下标，用于稳定标识 */
  index: number
  /** 防重叠分配到的 lane 序号（从 0 开始） */
  lane: number
  /** 是否为里程碑（按点处理） */
  milestone: boolean
  /** 视口裁剪后的可见起始时间（含） */
  visibleStart: number
  /** 视口裁剪后的可见结束时间（不含）；里程碑等于 visibleStart */
  visibleEnd: number
  /** 可见区域左边界像素坐标 */
  x: number
  /** 可见区域像素宽度；里程碑为 0 */
  width: number
}

/** 低密度查询结果：逐条可见任务 */
export interface TaskDetailResult {
  mode: 'detail'
  /** 索引总分层数 */
  totalLanes: number
  /** 与视口相交的任务总数 */
  totalVisible: number
  tasks: VisibleTask[]
}

/** 高密度查询结果：按像素桶的精确覆盖计数 */
export interface TaskDensityResult {
  mode: 'density'
  /** 索引总分层数 */
  totalLanes: number
  /** 与视口相交的任务总数 */
  totalVisible: number
  /** 每个桶对应的像素宽度（宽度为整数像素时恒为 1） */
  bucketWidthPx: number
  /** 每个像素桶内的任务覆盖数（区间相交，里程碑按点落入桶） */
  counts: Uint32Array
  /** counts 中的最大值 */
  maxCount: number
}

export type TaskQueryResult = TaskDetailResult | TaskDensityResult

/** 双层表头尺度模式 */
export type HeaderScaleMode = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year'

/** 双层表头单个日历分段（包含完整起止边界，支持上层 sticky 贴左渲染） */
export interface HeaderBandSegment {
  start: number
  end: number
  x1: number
  x2: number
  label: string
  /** 是否表示自然日格子（供表头周末弱化样式判断） */
  isDay?: boolean
}

/** 严格父子双层表头分段布局 */
export interface HeaderBandLayout {
  scale: HeaderScaleMode
  upper: HeaderBandSegment[]
  lower: HeaderBandSegment[]
}

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const
const YEAR_STEPS = [1, 2, 5, 10, 20, 50, 100] as const

function safeUtcTimestamp(year: number, month: number, day = 1): number | null {
  const time = utcTimestamp(year, month, day)
  if (!Number.isFinite(time) || time < MIN_DATE_MS || time > MAX_DATE_MS) return null
  return time
}

function buildDaySegments(
  axis: TimeAxis,
  format: (date: Date, dayStart: number) => string,
  isDay = false,
): HeaderBandSegment[] {
  const segments: HeaderBandSegment[] = []
  const startDay = Math.floor(axis.start / DAY_MS) * DAY_MS
  const endLimit = axis.end
  for (let t = startDay; t < endLimit; t += DAY_MS) {
    if (t + DAY_MS <= MIN_DATE_MS) continue
    if (t > MAX_DATE_MS) break
    const segStart = Math.max(t, MIN_DATE_MS)
    const segEnd = Math.min(t + DAY_MS, MAX_DATE_MS)
    if (segEnd <= segStart) continue
    const date = new Date(segStart)
    segments.push({
      start: segStart,
      end: segEnd,
      x1: axis.timeToX(segStart),
      x2: axis.timeToX(segEnd),
      label: format(date, segStart),
      isDay,
    })
  }
  return segments
}

function buildMonthSegments(
  axis: TimeAxis,
  format: (year: number, month: number) => string,
): HeaderBandSegment[] {
  const segments: HeaderBandSegment[] = []
  const clampedStart = Math.max(axis.start, MIN_DATE_MS)
  const startDate = new Date(clampedStart)
  let monthIndex = startDate.getUTCFullYear() * 12 + startDate.getUTCMonth()
  while (true) {
    const year = Math.floor(monthIndex / 12)
    const month = monthIndex - year * 12
    const segStart = safeUtcTimestamp(year, month, 1)
    if (segStart === null) {
      if (year < 0) {
        monthIndex++
        continue
      }
      break
    }
    if (segStart >= axis.end) break
    const nextMonthIndex = monthIndex + 1
    const nextYear = Math.floor(nextMonthIndex / 12)
    const nextMonth = nextMonthIndex - nextYear * 12
    const segEnd = safeUtcTimestamp(nextYear, nextMonth, 1) ?? MAX_DATE_MS
    if (segEnd > axis.start) {
      segments.push({
        start: segStart,
        end: segEnd,
        x1: axis.timeToX(segStart),
        x2: axis.timeToX(segEnd),
        label: format(year, month + 1),
      })
    }
    if (segEnd >= MAX_DATE_MS) break
    monthIndex++
  }
  return segments
}

function buildYearSegments(
  axis: TimeAxis,
  step: number,
  format: (year: number, nextYear: number) => string,
): HeaderBandSegment[] {
  const segments: HeaderBandSegment[] = []
  const clampedStart = Math.max(axis.start, MIN_DATE_MS)
  let year = Math.floor(new Date(clampedStart).getUTCFullYear() / step) * step
  while (true) {
    const segStart = safeUtcTimestamp(year, 0, 1)
    if (segStart === null) {
      if (year < 0) {
        year += step
        continue
      }
      break
    }
    if (segStart >= axis.end) break
    const nextYear = year + step
    const segEnd = safeUtcTimestamp(nextYear, 0, 1) ?? MAX_DATE_MS
    if (segEnd > axis.start) {
      segments.push({
        start: segStart,
        end: segEnd,
        x1: axis.timeToX(segStart),
        x2: axis.timeToX(segEnd),
        label: format(year, nextYear),
      })
    }
    if (segEnd >= MAX_DATE_MS) break
    year += step
  }
  return segments
}

/**
 * 计算严格父子双层表头分段（不改变 TimeAxis.ticks 既有契约）：
 * 根据当前缩放比例自动切换 分钟 / 小时 / 日 / 周 / 月 / 季 / 年 两级日历层级。
 */
export function computeHeaderBands(axis: TimeAxis): HeaderBandLayout {
  const pxPerMs = axis.pxPerMs
  const pxPerMin = pxPerMs * MINUTE_MS
  const pxPerHour = pxPerMs * HOUR_MS
  const pxPerDay = pxPerMs * DAY_MS

  // 1. 分钟级：上层 M月D日 周X，下层 HH:mm
  if (pxPerHour >= 120) {
    const stepMin = pxPerMin >= 42 ? 1 : pxPerMin * 5 >= 42 ? 5 : pxPerMin * 15 >= 42 ? 15 : 30
    const stepMs = stepMin * MINUTE_MS
    const upper = buildDaySegments(
      axis,
      (date) =>
        `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 周${WEEKDAY_NAMES[date.getUTCDay()]}`,
    )
    const lower: HeaderBandSegment[] = []
    let t = Math.floor(axis.start / stepMs) * stepMs
    while (t < axis.end) {
      if (t >= MIN_DATE_MS && t <= MAX_DATE_MS) {
        const segEnd = Math.min(t + stepMs, MAX_DATE_MS)
        const date = new Date(t)
        lower.push({
          start: t,
          end: segEnd,
          x1: axis.timeToX(t),
          x2: axis.timeToX(segEnd),
          label: `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`,
        })
      }
      t += stepMs
    }
    return { scale: 'minute', upper, lower }
  }

  // 2. 小时级：上层 M月D日 周X，下层 HH:00
  if (pxPerDay >= 180) {
    const stepHour =
      pxPerHour >= 44
        ? 1
        : pxPerHour * 2 >= 44
          ? 2
          : pxPerHour * 3 >= 44
            ? 3
            : pxPerHour * 4 >= 44
              ? 4
              : 6
    const stepMs = stepHour * HOUR_MS
    const upper = buildDaySegments(
      axis,
      (date) =>
        `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 周${WEEKDAY_NAMES[date.getUTCDay()]}`,
    )
    const lower: HeaderBandSegment[] = []
    let t = Math.floor(axis.start / stepMs) * stepMs
    while (t < axis.end) {
      if (t >= MIN_DATE_MS && t <= MAX_DATE_MS) {
        const segEnd = Math.min(t + stepMs, MAX_DATE_MS)
        const date = new Date(t)
        lower.push({
          start: t,
          end: segEnd,
          x1: axis.timeToX(t),
          x2: axis.timeToX(segEnd),
          label: `${pad2(date.getUTCHours())}:00`,
        })
      }
      t += stepMs
    }
    return { scale: 'hour', upper, lower }
  }

  // 3. 日级：上层 YYYY年M月，下层每日一格
  if (pxPerDay >= 20) {
    const upper = buildMonthSegments(axis, (year, month) => `${year}年${month}月`)
    const lower = buildDaySegments(
      axis,
      (date) => {
        const day = date.getUTCDate()
        if (pxPerDay >= 56) return `${day} 周${WEEKDAY_NAMES[date.getUTCDay()]}`
        if (pxPerDay >= 44) return `${day} ${WEEKDAY_NAMES[date.getUTCDay()]}`
        return String(day)
      },
      true,
    )
    return { scale: 'day', upper, lower }
  }

  // 4. 周级：上层 YYYY年M月，下层按周一分段
  if (pxPerDay >= 6) {
    const upper = buildMonthSegments(axis, (year, month) => `${year}年${month}月`)
    const lower: HeaderBandSegment[] = []
    const firstDay = Math.floor(Math.max(axis.start, MIN_DATE_MS) / DAY_MS) * DAY_MS
    const firstDow = new Date(firstDay).getUTCDay()
    const offsetToMonday = (firstDow + 6) % 7
    const weekMs = 7 * DAY_MS
    let t = firstDay - offsetToMonday * DAY_MS
    const showMonthDay = pxPerDay * 7 >= 44
    while (t < axis.end) {
      const segEnd = t + weekMs
      if (segEnd > axis.start && t >= MIN_DATE_MS && t <= MAX_DATE_MS) {
        const date = new Date(t)
        lower.push({
          start: t,
          end: Math.min(segEnd, MAX_DATE_MS),
          x1: axis.timeToX(t),
          x2: axis.timeToX(Math.min(segEnd, MAX_DATE_MS)),
          label: showMonthDay
            ? `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
            : `${date.getUTCDate()}日`,
        })
      }
      t += weekMs
    }
    return { scale: 'week', upper, lower }
  }

  // 5. 月级：上层 YYYY年，下层 M月
  if (pxPerDay >= 1.2) {
    const upper = buildYearSegments(axis, 1, (year) => `${year}年`)
    const lower = buildMonthSegments(axis, (_year, month) => `${month}月`)
    return { scale: 'month', upper, lower }
  }

  // 6. 季级：上层 YYYY年，下层 Q1..Q4
  if (pxPerDay * 90 >= 32) {
    const upper = buildYearSegments(axis, 1, (year) => `${year}年`)
    const lower: HeaderBandSegment[] = []
    const clampedStart = Math.max(axis.start, MIN_DATE_MS)
    const startDate = new Date(clampedStart)
    let quarterIndex = startDate.getUTCFullYear() * 4 + Math.floor(startDate.getUTCMonth() / 3)
    while (true) {
      const year = Math.floor(quarterIndex / 4)
      const q = quarterIndex - year * 4
      const segStart = safeUtcTimestamp(year, q * 3, 1)
      if (segStart === null) {
        if (year < 0) {
          quarterIndex++
          continue
        }
        break
      }
      if (segStart >= axis.end) break
      const nextQ = quarterIndex + 1
      const nextYear = Math.floor(nextQ / 4)
      const nextQuarter = nextQ - nextYear * 4
      const segEnd = safeUtcTimestamp(nextYear, nextQuarter * 3, 1) ?? MAX_DATE_MS
      if (segEnd > axis.start) {
        lower.push({
          start: segStart,
          end: segEnd,
          x1: axis.timeToX(segStart),
          x2: axis.timeToX(segEnd),
          label: `Q${q + 1}`,
        })
      }
      if (segEnd >= MAX_DATE_MS) break
      quarterIndex++
    }
    return { scale: 'quarter', upper, lower }
  }

  // 7. 年级：上层跨年区间，下层年份
  let yearStep: number = YEAR_STEPS[YEAR_STEPS.length - 1]!
  for (const candidate of YEAR_STEPS) {
    if (candidate * 365 * pxPerDay >= 48) {
      yearStep = candidate
      break
    }
  }
  const upperStep = yearStep === 1 ? 10 : yearStep * 5
  const upper = buildYearSegments(axis, upperStep, (year, nextYear) => `${year}–${nextYear - 1}年`)
  const lower = buildYearSegments(axis, yearStep, (year) => `${year}年`)
  return { scale: 'year', upper, lower }
}

/** 单行任务索引配置 */
export interface TaskIndexOptions {
  /** 详细模式可见任务数上限，默认 1500 */
  detailLimit?: number
  /** 每像素可见任务数密度上限，默认 4 */
  densityPerPixel?: number
}

interface IndexEntry {
  task: GanttTask
  index: number
  start: number
  end: number
  point: boolean
  lane: number
}

interface LaneSlot {
  end: number
  point: boolean
  lane: number
}

function compareLaneSlot(a: LaneSlot, b: LaneSlot): number {
  if (a.end !== b.end) return a.end - b.end
  if (a.point !== b.point) return a.point ? 1 : -1
  return a.lane - b.lane
}

function isLaneFree(slot: LaneSlot, start: number): boolean {
  if (slot.end < start) return true
  return slot.end === start && !slot.point
}

function heapSiftUp(heap: LaneSlot[], index: number): void {
  let current = index
  while (current > 0) {
    const parent = (current - 1) >> 1
    if (compareLaneSlot(heap[current]!, heap[parent]!) >= 0) break
    const temp = heap[current]!
    heap[current] = heap[parent]!
    heap[parent] = temp
    current = parent
  }
}

function heapSiftDown(heap: LaneSlot[], index: number): void {
  const length = heap.length
  let current = index
  while (true) {
    const left = current * 2 + 1
    if (left >= length) break
    const right = left + 1
    let smallest = left
    if (right < length && compareLaneSlot(heap[right]!, heap[left]!) < 0) smallest = right
    if (compareLaneSlot(heap[current]!, heap[smallest]!) <= 0) break
    const temp = heap[current]!
    heap[current] = heap[smallest]!
    heap[smallest] = temp
    current = smallest
  }
}

/** 第一个 >= value 的下标 */
function lowerBound(values: readonly number[], value: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (values[mid]! < value) low = mid + 1
    else high = mid
  }
  return low
}

/** 第一个 > value 的下标 */
function upperBound(values: readonly number[], value: number): number {
  let low = 0
  let high = values.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (values[mid]! <= value) low = mid + 1
    else high = mid
  }
  return low
}

function validateWindow(viewStart: number, viewEnd: number): void {
  assertFinite(viewStart, 'viewStart')
  assertFinite(viewEnd, 'viewEnd')
  if (viewEnd <= viewStart) throw new RangeError('viewEnd 必须大于 viewStart')
}

/**
 * 单行任务索引。
 * 构造时按起点排序并分配防重叠 lane；查询时用起止有序索引判断密度，
 * 低密度仅枚举与视口相交的任务，高密度按像素桶统计精确分布。
 */
export class TaskIndex {
  readonly #tasks: readonly GanttTask[]
  readonly #intervals: IndexEntry[]
  readonly #points: IndexEntry[]
  readonly #intervalStarts: number[]
  readonly #intervalEnds: number[]
  readonly #pointTimes: number[]
  readonly #maxEndTree: Float64Array | null
  readonly #treeBase: number
  readonly #totalLanes: number
  readonly #detailLimit: number
  readonly #densityPerPixel: number

  constructor(tasks: readonly GanttTask[], options: TaskIndexOptions = {}) {
    this.#tasks = tasks
    const detailLimit = options.detailLimit ?? 1500
    const densityPerPixel = options.densityPerPixel ?? 4
    assertPositive(detailLimit, 'detailLimit')
    assertPositive(densityPerPixel, 'densityPerPixel')
    this.#detailLimit = detailLimit
    this.#densityPerPixel = densityPerPixel

    const entries: IndexEntry[] = []
    for (let index = 0; index < tasks.length; index++) {
      const task = tasks[index]!
      assertFinite(task.start, 'task.start')
      assertFinite(task.end, 'task.end')
      if (task.end < task.start) throw new RangeError(`任务 ${task.id} 的 end 不能小于 start`)
      const point = Boolean(task.milestone) || task.end === task.start
      entries.push({
        task,
        index,
        start: task.start,
        end: point ? task.start : task.end,
        point,
        lane: 0,
      })
    }

    entries.sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start
      if (a.end !== b.end) return a.end - b.end
      return a.index - b.index
    })

    // 贪心分配 lane：半开区间首尾相接可共 lane；里程碑在同一时刻独占 lane。
    const heap: LaneSlot[] = []
    let laneCount = 0
    for (const entry of entries) {
      const top = heap[0]
      if (top && isLaneFree(top, entry.start)) {
        entry.lane = top.lane
        heap[0] = { end: entry.end, point: entry.point, lane: top.lane }
        heapSiftDown(heap, 0)
      } else {
        entry.lane = laneCount
        heap.push({ end: entry.end, point: entry.point, lane: laneCount })
        heapSiftUp(heap, heap.length - 1)
        laneCount++
      }
    }
    this.#totalLanes = laneCount

    const intervals: IndexEntry[] = []
    const points: IndexEntry[] = []
    for (const entry of entries) {
      if (entry.point) points.push(entry)
      else intervals.push(entry)
    }
    this.#intervals = intervals
    this.#points = points
    this.#intervalStarts = intervals.map((entry) => entry.start)
    this.#intervalEnds = intervals.map((entry) => entry.end).sort((a, b) => a - b)
    this.#pointTimes = points.map((entry) => entry.end)

    if (intervals.length === 0) {
      this.#maxEndTree = null
      this.#treeBase = 0
    } else {
      let base = 1
      while (base < intervals.length) base <<= 1
      const tree = new Float64Array(base * 2)
      tree.fill(-Infinity)
      for (let i = 0; i < intervals.length; i++) {
        tree[base + i] = intervals[i]!.end
      }
      for (let i = base - 1; i >= 1; i--) {
        const left = tree[i * 2]!
        const right = tree[i * 2 + 1]!
        tree[i] = left > right ? left : right
      }
      this.#maxEndTree = tree
      this.#treeBase = base
    }
  }

  /** 输入任务总数 */
  get size(): number {
    return this.#tasks.length
  }

  /** 全行防重叠分层总数 */
  get totalLanes(): number {
    return this.#totalLanes
  }

  /** 统计与 [viewStart, viewEnd) 相交的任务数（含里程碑点） */
  countVisible(viewStart: number, viewEnd: number): number {
    validateWindow(viewStart, viewEnd)
    return this.#countVisible(viewStart, viewEnd)
  }

  #countVisible(viewStart: number, viewEnd: number): number {
    let intervalCount = 0
    if (this.#intervalStarts.length > 0) {
      intervalCount =
        lowerBound(this.#intervalStarts, viewEnd) - upperBound(this.#intervalEnds, viewStart)
    }
    const pointCount =
      lowerBound(this.#pointTimes, viewEnd) - lowerBound(this.#pointTimes, viewStart)
    return intervalCount + pointCount
  }

  /**
   * 查询视口 [viewStart, viewEnd) 与像素宽度 widthPx 下的可见任务。
   * 低密度返回逐条任务与 lane；高密度返回按像素桶的精确分布。
   */
  query(
    viewStart: number,
    viewEnd: number,
    widthPx: number,
    options: TaskIndexOptions = {},
  ): TaskQueryResult {
    validateWindow(viewStart, viewEnd)
    assertPositive(widthPx, 'widthPx')
    const detailLimit = options.detailLimit ?? this.#detailLimit
    const densityPerPixel = options.densityPerPixel ?? this.#densityPerPixel
    assertPositive(detailLimit, 'detailLimit')
    assertPositive(densityPerPixel, 'densityPerPixel')

    const totalVisible = this.#countVisible(viewStart, viewEnd)
    if (totalVisible > detailLimit || totalVisible > widthPx * densityPerPixel) {
      return this.#buildDensity(viewStart, viewEnd, widthPx, totalVisible)
    }
    return this.#buildDetail(viewStart, viewEnd, widthPx, totalVisible)
  }

  #buildDetail(
    viewStart: number,
    viewEnd: number,
    widthPx: number,
    totalVisible: number,
  ): TaskDetailResult {
    const pxPerMs = widthPx / (viewEnd - viewStart)
    const tasks: VisibleTask[] = []

    const visitInterval = (entry: IndexEntry): void => {
      const rawStartX = (entry.start - viewStart) * pxPerMs
      const rawEndX = (entry.end - viewStart) * pxPerMs
      const x = Math.max(0, rawStartX)
      const right = Math.min(widthPx, rawEndX)
      tasks.push({
        task: entry.task,
        index: entry.index,
        lane: entry.lane,
        milestone: false,
        visibleStart: Math.max(entry.start, viewStart),
        visibleEnd: Math.min(entry.end, viewEnd),
        x,
        width: Math.max(0, right - x),
      })
    }

    const tree = this.#maxEndTree
    if (tree) {
      const base = this.#treeBase
      const intervals = this.#intervals
      const limit = lowerBound(this.#intervalStarts, viewEnd)
      const collect = (node: number, left: number, right: number): void => {
        if (left >= limit || tree[node]! <= viewStart) return
        if (right - left === 1) {
          visitInterval(intervals[left]!)
          return
        }
        const mid = (left + right) >> 1
        collect(node * 2, left, mid)
        collect(node * 2 + 1, mid, right)
      }
      if (limit > 0) collect(1, 0, base)
    }

    const pointStart = lowerBound(this.#pointTimes, viewStart)
    const pointEnd = lowerBound(this.#pointTimes, viewEnd)
    for (let i = pointStart; i < pointEnd; i++) {
      const entry = this.#points[i]!
      const x = clamp((entry.end - viewStart) * pxPerMs, 0, widthPx)
      tasks.push({
        task: entry.task,
        index: entry.index,
        lane: entry.lane,
        milestone: true,
        visibleStart: entry.end,
        visibleEnd: entry.end,
        x,
        width: 0,
      })
    }

    tasks.sort((a, b) => {
      if (a.visibleStart !== b.visibleStart) return a.visibleStart - b.visibleStart
      return a.index - b.index
    })
    return { mode: 'detail', totalLanes: this.#totalLanes, totalVisible, tasks }
  }

  #buildDensity(
    viewStart: number,
    viewEnd: number,
    widthPx: number,
    totalVisible: number,
  ): TaskDensityResult {
    const bucketCount = Math.max(1, Math.ceil(widthPx))
    const counts = new Uint32Array(bucketCount)
    const span = viewEnd - viewStart
    const starts = this.#intervalStarts
    const ends = this.#intervalEnds
    const pointTimes = this.#pointTimes
    const hasIntervals = starts.length > 0
    const hasPoints = pointTimes.length > 0
    let maxCount = 0

    for (let i = 0; i < bucketCount; i++) {
      const bucketStart = viewStart + (span * i) / bucketCount
      const bucketEnd = viewStart + (span * (i + 1)) / bucketCount
      let count = 0
      if (hasIntervals) {
        count += lowerBound(starts, bucketEnd) - upperBound(ends, bucketStart)
      }
      if (hasPoints) {
        count += lowerBound(pointTimes, bucketEnd) - lowerBound(pointTimes, bucketStart)
      }
      counts[i] = count
      if (count > maxCount) maxCount = count
    }

    return {
      mode: 'density',
      totalLanes: this.#totalLanes,
      totalVisible,
      bucketWidthPx: widthPx / bucketCount,
      counts,
      maxCount,
    }
  }
}
