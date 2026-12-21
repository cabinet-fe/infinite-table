/**
 * GanttGrid Canvas 绘制：现代极简通透风格。
 *
 * - 严格父子双层时间轴表头（上层 sticky 贴左 + 下层精确对齐）与周末/非工作日底纹；
 * - 柔和双层进度任务条（双色 clip 文字、智能外置标签、相邻间隙、悬停把手、克制截止线）；
 * - 树形汇总括号条、圆角菱形里程碑、分层依赖连线与聚焦淡化；
 * - 拖拽预览、斜纹冲突区、磨砂胶囊密集模式与轻量细轨滚动指示器。
 */
import type { TimeRange, WorkingCalendar } from './calendar.js'
import type {
  GanttDependencyPainter,
  GanttDragPreview,
  GanttGridFrame,
  GanttGridFrameRow,
  GanttGridFrameStats,
  GanttMilestonePainter,
  GanttTaskBarPainter,
  GanttTaskColors,
  GanttTaskStyle,
  GanttTaskStyleResolver,
  GanttTaskVisualState,
  GanttTickPainter,
  GanttViewMode,
} from './gantt-types.js'
import type { GanttRow } from './row-layout.js'
import { isLightColor, mixColor, withAlpha, type GanttTheme } from './theme.js'
import {
  computeHeaderBands,
  type HeaderBandLayout,
  type TaskDensityResult,
  type TaskIndex,
  type TaskQueryResult,
  type TimeAxis,
} from './timeline.js'
import type { GanttTask, ScheduleConflict } from './types.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** 分组/父级汇总行聚合区间与加权进度 */
export interface GanttRowSummary {
  start: number
  end: number
  progress: number
  taskCount: number
}

export interface GanttPainterRowData {
  item: GanttGridFrameRow
  index: TaskIndex | null
  result: TaskQueryResult | null
  summary: GanttRowSummary | null
}

export interface GanttPainterRelated {
  upstream: ReadonlySet<string>
  downstream: ReadonlySet<string>
}

export interface GanttPainterDrag {
  preview: GanttDragPreview
  ghostIds: ReadonlySet<string>
}

export interface GanttPainterHooks {
  taskStyle?: GanttTaskStyleResolver
  paintTaskBar?: GanttTaskBarPainter
  paintMilestone?: GanttMilestonePainter
  paintDependency?: GanttDependencyPainter
  paintTick?: GanttTickPainter
}

export interface GanttPainterOptions {
  laneHeight: number
  laneGap: number
  rowPaddingY: number
  labelMinWidth: number
  dependencyLayer: boolean
}

export interface GanttPainterInput {
  ctx: CanvasRenderingContext2D
  frame: GanttGridFrame
  theme: GanttTheme
  axis: TimeAxis
  rows: readonly GanttPainterRowData[]
  getTask: (taskId: string) => GanttTask | undefined
  selectedTaskId: string | null
  hoveredTaskId: string | null
  hoveredRowId: string | null
  related: GanttPainterRelated | null
  drag: GanttPainterDrag | null
  calendars: readonly WorkingCalendar[]
  contentRange: TimeRange | null
  hooks: GanttPainterHooks
  options: GanttPainterOptions
  stats: GanttGridFrameStats
}

interface PositionedTask {
  task: GanttTask
  rowId: string
  lane: number
  milestone: boolean
  x1: number
  x2: number
  yCenter: number
}

interface TaskRenderEntry {
  item: GanttGridFrameRow
  task: GanttTask
  lane: number
  laneTop: number
  x: number
  width: number
  milestone: boolean
  state: GanttTaskVisualState
  colors: GanttTaskColors
  customStyle: GanttTaskStyle | null | undefined
  touchLeft: boolean
  touchRight: boolean
  nextLaneX: number
}

interface DependencyEdge {
  predecessor: GanttTask
  successor: GanttTask
  points: readonly { x: number; y: number }[]
  highlighted: boolean
}

function fontRegular(theme: GanttTheme, size: number): string {
  return `${size}px ${theme.fontFamily}`
}

function fontMedium(theme: GanttTheme, size: number): string {
  return `500 ${size}px ${theme.fontFamily}`
}

function fontSemiBold(theme: GanttTheme, size: number): string {
  return `600 ${size}px ${theme.fontFamily}`
}

function positionKey(rowId: string, taskId: string): string {
  return `${rowId}\u0000${taskId}`
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function snapHalf(value: number): number {
  return Math.floor(value) + 0.5
}

/** 自绘钩子只拿任务快照，避免回调篡改调度器共享内部任务 */
function snapshotHookTask(task: GanttTask): GanttTask {
  const copy: GanttTask = { ...task }
  if (task.segments) copy.segments = task.segments.map((segment) => ({ ...segment }))
  if (task.resourceIds) copy.resourceIds = [...task.resourceIds]
  if (task.predecessors) copy.predecessors = [...task.predecessors]
  return copy
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0 || text.length === 0) return ''
  if (ctx.measureText(text).width <= maxWidth) return text
  const ellipsis = '…'
  if (ctx.measureText(ellipsis).width > maxWidth) return ''
  let low = 0
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) low = mid
    else high = mid - 1
  }
  return low > 0 ? text.slice(0, low) + ellipsis : ''
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  if (r > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  if (r > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  if (r > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  if (r > 0) ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

/** 圆角菱形路径（里程碑使用） */
function roundedDiamondPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  cornerRadius: number,
): void {
  const r = Math.max(0, radius)
  const cr = Math.min(cornerRadius, r * 0.45)
  const top = { x: cx, y: cy - r }
  const right = { x: cx + r, y: cy }
  const bottom = { x: cx, y: cy + r }
  const left = { x: cx - r, y: cy }
  const vertices = [top, right, bottom, left]
  const sideLen = r * Math.SQRT2 || 1
  const t = cr / sideLen

  ctx.beginPath()
  for (let i = 0; i < 4; i++) {
    const prev = vertices[(i + 3) % 4]!
    const curr = vertices[i]!
    const next = vertices[(i + 1) % 4]!
    const sx = curr.x + (prev.x - curr.x) * t
    const sy = curr.y + (prev.y - curr.y) * t
    const ex = curr.x + (next.x - curr.x) * t
    const ey = curr.y + (next.y - curr.y) * t
    if (i === 0) ctx.moveTo(sx, sy)
    else ctx.lineTo(sx, sy)
    ctx.quadraticCurveTo(curr.x, curr.y, ex, ey)
  }
  ctx.closePath()
}

/** 构建单帧非工作日判定器：无日历默认 UTC 周六/周日为周末；有日历按全局日历交集判定 */
function createNonWorkingDayChecker(
  calendars: readonly WorkingCalendar[],
): (dayStartMs: number) => boolean {
  if (calendars.length === 0) {
    return (dayStartMs) => {
      const dow = new Date(dayStartMs).getUTCDay()
      return dow === 0 || dow === 6
    }
  }
  const weeklyChecks = calendars
    .filter((cal) => cal.type === 'weekly')
    .map((cal) => ({
      workingDays: new Set(cal.workingDays),
      holidays: new Set(cal.holidays ?? []),
      makeupWorkdays: new Set(cal.makeupWorkdays ?? []),
      hasShifts: cal.shifts.length > 0,
    }))
  const rangeChecks = calendars.filter((cal) => cal.type === 'ranges')

  return (dayStartMs) => {
    const date = new Date(dayStartMs)
    const dow = date.getUTCDay()
    let key: string | null = null
    for (const check of weeklyChecks) {
      if (!check.hasShifts) return true
      if (check.holidays.size > 0 || check.makeupWorkdays.size > 0) {
        key ??= date.toISOString().slice(0, 10)
        if (check.holidays.has(key)) return true
        if (check.makeupWorkdays.has(key)) continue
      }
      if (!check.workingDays.has(dow)) return true
    }
    if (rangeChecks.length > 0) {
      const dayEnd = dayStartMs + DAY_MS
      for (const cal of rangeChecks) {
        let hasWork = false
        for (const range of cal.ranges) {
          if (range.start < dayEnd && range.end > dayStartMs) {
            hasWork = true
            break
          }
        }
        if (!hasWork) return true
      }
    }
    return false
  }
}

function taskState(
  taskId: string,
  selectedTaskId: string | null,
  hoveredTaskId: string | null,
  related: GanttPainterRelated | null,
  ghost: boolean,
): GanttTaskVisualState {
  if (ghost) return 'ghost'
  if (selectedTaskId === taskId) return 'selected'
  if (hoveredTaskId === taskId) return 'hovered'
  if (related && (related.upstream.has(taskId) || related.downstream.has(taskId))) return 'related'
  return 'normal'
}

/** 保留语义主色，不再把关联任务粗暴改成空心蓝框 */
function resolveColors(
  state: GanttTaskVisualState,
  theme: GanttTheme,
  milestone: boolean,
): GanttTaskColors {
  if (milestone) {
    return {
      fill: state === 'ghost' ? theme.ghost : theme.milestone,
      progressFill: theme.milestone,
      text: state === 'ghost' ? theme.mutedText : theme.text,
      border:
        state === 'selected'
          ? theme.selected
          : state === 'related'
            ? theme.primary
            : theme.background,
    }
  }
  switch (state) {
    case 'ghost':
      return {
        fill: theme.ghost,
        progressFill: theme.ghost,
        text: theme.mutedText,
        border: theme.border,
      }
    case 'preview':
      return {
        fill: theme.preview,
        progressFill: theme.preview,
        text: theme.onPrimary,
        border: theme.selected,
      }
    case 'related':
      return {
        fill: theme.primary,
        progressFill: theme.selected,
        text: theme.onPrimary,
        border: theme.primary,
      }
    default:
      return {
        fill: theme.primary,
        progressFill: theme.selected,
        text: theme.onPrimary,
        border: theme.selected,
      }
  }
}

/** 根据表面亮度从当前主题派生高对比文字色，不回退硬编码色值 */
function resolveContrastText(surfaceColor: string, theme: GanttTheme): string {
  const lightSurface = isLightColor(surfaceColor)
  if (lightSurface) {
    if (!isLightColor(theme.text)) return theme.text
    if (!isLightColor(theme.onPrimary)) return theme.onPrimary
    if (!isLightColor(theme.background)) return theme.background
    return theme.text
  }
  if (isLightColor(theme.onPrimary)) return theme.onPrimary
  if (isLightColor(theme.text)) return theme.text
  if (isLightColor(theme.background)) return theme.background
  return theme.onPrimary
}

/** 从当前主题派生阴影基色 */
function shadowTone(theme: GanttTheme, alpha: number): string {
  const base = isLightColor(theme.background) ? theme.text : theme.background
  return withAlpha(base, alpha)
}

function writeStyle(
  colors: GanttTaskColors,
  style: GanttTaskStyle | null | undefined,
  theme: GanttTheme,
): GanttTaskColors {
  if (!style) return colors
  const fill = style.fill ?? colors.fill
  const deepenTarget = isLightColor(theme.background) ? theme.text : theme.background
  const progressFill =
    style.progressFill ??
    (style.fill !== undefined ? mixColor(style.fill, deepenTarget, 0.14) : colors.progressFill)
  const border = style.borderColor ?? (style.fill !== undefined ? style.fill : colors.border)
  return {
    fill,
    progressFill,
    text: style.textColor ?? colors.text,
    border,
  }
}

function isOverdue(task: GanttTask, now: number): boolean {
  if (task.deadline === undefined) return false
  if (task.end > task.deadline) return true
  return now > task.deadline && clamp01(task.progress ?? 0) < 1
}

function clearShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0
}

/** 绘制双层进度任务条：柔和淡底 + 饱和进度 + 双色裁剪文字 + 智能外置标签 + 悬停把手 */
function drawDefaultTaskBar(
  input: GanttPainterInput,
  entry: TaskRenderEntry,
  barHeightLimit: number,
): void {
  const { ctx, axis, theme, options } = input
  const { task, x, width: rawWidth, laneTop: y, state, colors, customStyle } = entry
  if (rawWidth <= 0) return

  // 仅与同泳道紧邻任务相接时微幅内缩，既避免粘连又不破坏单任务与时间轴的精确对齐
  const leftInset = rawWidth >= 10 && entry.touchLeft ? 1.5 : 0
  const rightInset = rawWidth >= 10 && entry.touchRight ? 1.5 : 0
  const drawX = x + leftInset
  const drawWidth = Math.max(1, rawWidth - leftInset - rightInset)

  const insetY = barHeightLimit >= 28 ? 2 : barHeightLimit >= 22 ? 1 : 0.5
  const barY = y + insetY
  const barHeight = Math.max(2, barHeightLimit - insetY * 2)
  const radius = Math.min(6, barHeight / 2)
  const progress = clamp01(task.progress ?? 0)
  const segmented = task.segments !== undefined && task.segments.length > 0
  const overdue =
    state !== 'ghost' && state !== 'preview' && isOverdue(task, input.frame.timeline.now)
  const dimmed = input.selectedTaskId !== null && state === 'normal'
  const masterAlpha = state === 'ghost' ? 0.55 : dimmed ? 0.28 : 1

  const trackColor = state === 'ghost' ? theme.ghost : overdue ? theme.danger : colors.fill
  const progressColor =
    state === 'ghost' ? theme.ghost : overdue ? theme.danger : colors.progressFill
  const borderColor = state === 'ghost' ? theme.border : overdue ? theme.danger : colors.border

  const trackAlpha = overdue ? 0.14 : state === 'hovered' ? 0.23 : 0.18
  const trackSurface = mixColor(trackColor, theme.background, 1 - trackAlpha)
  const trackContrast = resolveContrastText(trackSurface, theme)
  const defaultUnfilledText = overdue
    ? mixColor(theme.danger, trackContrast, isLightColor(trackSurface) ? 0.45 : 0.65)
    : mixColor(trackColor, trackContrast, isLightColor(trackSurface) ? 0.62 : 0.72)

  // 若显式指定了 taskStyle.textColor：尊重其颜色，同时避免浅底白字/暗底黑字隐形
  const customText = customStyle?.textColor
  const filledTextColor =
    customText ??
    (overdue ? resolveContrastText(theme.danger, theme) : resolveContrastText(progressColor, theme))
  const unfilledTextColor =
    customText !== undefined && isLightColor(customText) !== isLightColor(trackSurface)
      ? customText
      : defaultUnfilledText

  let primaryLabelBox: { x: number; width: number; progressEnd: number } | null = null

  const drawSingleBar = (barX: number, barW: number, fillEnd?: number): void => {
    const barR = Math.min(radius, barW / 2)

    // 1. 主题底色遮底，避免背景网格线、今日线与周末底纹透出任务条
    ctx.save()
    if (state === 'selected') {
      ctx.shadowColor = withAlpha(overdue ? theme.danger : theme.selected, 0.24)
      ctx.shadowBlur = 8
      ctx.shadowOffsetY = 2
    } else if (state === 'hovered') {
      ctx.shadowColor = shadowTone(theme, 0.16)
      ctx.shadowBlur = 6
      ctx.shadowOffsetY = 1
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = theme.background
    roundRectPath(ctx, barX, barY, barW, barHeight, barR)
    ctx.fill()
    clearShadow(ctx)
    ctx.restore()

    // 2. 未完成柔和淡底（track）
    ctx.save()
    ctx.globalAlpha = state === 'ghost' ? masterAlpha : masterAlpha * trackAlpha
    ctx.fillStyle = trackColor
    roundRectPath(ctx, barX, barY, barW, barHeight, barR)
    ctx.fill()
    ctx.restore()

    // 3. 已完成进度平滑裁剪填充（无多余白竖线）
    const progressEnd =
      fillEnd !== undefined && fillEnd > barX ? Math.min(barX + barW, fillEnd) : barX
    if (state !== 'ghost' && progressEnd > barX) {
      ctx.save()
      roundRectPath(ctx, barX, barY, barW, barHeight, barR)
      ctx.clip()
      ctx.globalAlpha = masterAlpha * (overdue ? 0.88 : 0.92)
      ctx.fillStyle = progressColor
      ctx.fillRect(barX, barY, progressEnd - barX, barHeight)
      ctx.restore()
    }

    // 4. 柔和同色系细边框
    if (barW >= 1.5) {
      ctx.save()
      ctx.globalAlpha =
        state === 'ghost'
          ? 0.8
          : masterAlpha *
            (state === 'selected'
              ? 0.95
              : state === 'related'
                ? 0.82
                : state === 'hovered'
                  ? 0.65
                  : overdue
                    ? 0.45
                    : 0.36)
      ctx.strokeStyle = borderColor
      ctx.lineWidth = state === 'related' ? 1.5 : 1
      if (state === 'ghost') ctx.setLineDash([4, 3])
      roundRectPath(
        ctx,
        barX + 0.5,
        barY + 0.5,
        Math.max(0, barW - 1),
        Math.max(0, barHeight - 1),
        Math.max(0, barR - 0.5),
      )
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()
    }

    if (!primaryLabelBox || barW > primaryLabelBox.width) {
      primaryLabelBox = { x: barX, width: barW, progressEnd }
    }
  }

  ctx.save()
  ctx.lineJoin = 'round'

  if (segmented && task.segments) {
    let totalWork = 0
    for (const segment of task.segments) totalWork += Math.max(0, segment.end - segment.start)
    let remaining = progress * totalWork
    for (const segment of task.segments) {
      const segDuration = segment.end - segment.start
      if (segDuration <= 0) continue
      const segFullStartX = axis.timeToX(segment.start)
      const segFullEndX = axis.timeToX(segment.end)
      const segX1 = Math.max(drawX, segFullStartX)
      const segX2 = Math.min(drawX + drawWidth, segFullEndX)
      const segWidth = segX2 - segX1
      if (segWidth > 0.2) {
        const completed = Math.min(segDuration, Math.max(0, remaining))
        let fillEnd: number | undefined
        if (completed > 0) {
          const progressEndX =
            segFullStartX + (segFullEndX - segFullStartX) * (completed / segDuration)
          const clippedEnd = Math.min(segX2, progressEndX)
          if (clippedEnd > segX1) fillEnd = clippedEnd
        }
        drawSingleBar(segX1, segWidth, fillEnd)
      }
      remaining = Math.max(0, remaining - segDuration)
    }
  } else {
    let fillEnd: number | undefined
    if (progress > 0) {
      const fullStartX = axis.timeToX(task.start)
      const fullEndX = axis.timeToX(task.end)
      const progressEndX = fullStartX + (fullEndX - fullStartX) * progress
      const clippedEnd = Math.min(drawX + drawWidth, progressEndX)
      if (clippedEnd > drawX) fillEnd = clippedEnd
    }
    drawSingleBar(drawX, drawWidth, fillEnd)
  }

  // 选中态 2px 清晰聚焦外环
  if (state === 'selected') {
    ctx.save()
    ctx.globalAlpha = 0.92
    ctx.strokeStyle = theme.selected
    ctx.lineWidth = 2
    roundRectPath(ctx, drawX - 1.5, barY - 1.5, drawWidth + 3, barHeight + 3, radius + 1.5)
    ctx.stroke()
    ctx.restore()
  }

  // Hover 态左右精巧缩放把手（2px × 10px 胶囊，距边缘 3px，与 12px 文本内边距留 7px 呼吸间距）
  if (state === 'hovered' && !segmented && drawWidth >= 28 && barHeight >= 14) {
    const handleH = Math.min(10, barHeight - 6)
    const handleY = barY + (barHeight - handleH) / 2
    const leftX = drawX + 3
    const rightX = drawX + drawWidth - 5
    const pEnd = primaryLabelBox ? (primaryLabelBox as { progressEnd: number }).progressEnd : drawX
    ctx.save()
    ctx.fillStyle =
      pEnd > leftX + 2 ? withAlpha(filledTextColor, 0.82) : withAlpha(unfilledTextColor, 0.45)
    roundRectPath(ctx, leftX, handleY, 2, handleH, 1)
    ctx.fill()
    ctx.fillStyle =
      pEnd > rightX + 1 ? withAlpha(filledTextColor, 0.82) : withAlpha(unfilledTextColor, 0.45)
    roundRectPath(ctx, rightX, handleY, 2, handleH, 1)
    ctx.fill()
    ctx.restore()
  }

  // 极克制截止线：严格限制在当前泳道高度内，绝不戳进上一行
  if (task.deadline !== undefined && state !== 'ghost') {
    const deadlineX = axis.timeToX(task.deadline)
    if (deadlineX >= -2 && deadlineX <= axis.width + 2) {
      const snappedX = snapHalf(deadlineX)
      const color = overdue ? theme.danger : theme.deadline
      ctx.save()
      ctx.globalAlpha = masterAlpha * 0.9
      ctx.strokeStyle = color
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(snappedX, barY)
      ctx.lineTo(snappedX, barY + barHeight)
      ctx.stroke()
      // 顶部微小倒三角（3px）
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(snappedX - 3, barY)
      ctx.lineTo(snappedX + 3, barY)
      ctx.lineTo(snappedX, barY + 3.5)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }

  // 智能标签：条内放得下完整标题则双色裁剪内绘；否则优先完整外置右侧，右侧被挡才回退条内截断
  if (task.label.length > 0 && state !== 'ghost') {
    const padX = 12
    ctx.font = fontMedium(theme, 12)
    const fullTextWidth = ctx.measureText(task.label).width
    const box: { x: number; width: number; progressEnd: number } = primaryLabelBox ?? {
      x: drawX,
      width: drawWidth,
      progressEnd: drawX,
    }
    const minInsideWidth = Math.max(options.labelMinWidth, 48)
    const fitsFullInside =
      box.width >= options.labelMinWidth && box.width >= fullTextWidth + padX * 2
    const allowOutside = options.dependencyLayer && options.labelMinWidth <= 120 && rawWidth >= 4
    const outsideX = drawX + drawWidth + 8
    const outsideRightLimit = Math.min(axis.width - 8, entry.nextLaneX - 8)
    const availableRightPx = outsideRightLimit - outsideX
    const canPlaceFullOutside = allowOutside && availableRightPx >= fullTextWidth

    const drawInsideLabel = (text: string): void => {
      const textX = box.x + padX
      const textY = barY + barHeight / 2
      const pEnd = box.progressEnd
      const boxRight = box.x + box.width

      ctx.save()
      ctx.globalAlpha = masterAlpha
      ctx.font = fontMedium(theme, 12)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      roundRectPath(ctx, box.x, barY, box.width, barHeight, Math.min(radius, box.width / 2))
      ctx.clip()

      if (pEnd <= box.x) {
        ctx.fillStyle = unfilledTextColor
        ctx.fillText(text, textX, textY)
      } else if (pEnd >= boxRight) {
        ctx.fillStyle = filledTextColor
        ctx.fillText(text, textX, textY)
      } else {
        // 0 < progress < 1：严格按进度边界分两段 clip 绘制，确保左右两段文字均高对比清晰
        ctx.save()
        ctx.beginPath()
        ctx.rect(box.x, barY, Math.max(0, pEnd - box.x), barHeight)
        ctx.clip()
        ctx.fillStyle = filledTextColor
        ctx.fillText(text, textX, textY)
        ctx.restore()

        ctx.save()
        ctx.beginPath()
        ctx.rect(pEnd, barY, Math.max(0, boxRight - pEnd), barHeight)
        ctx.clip()
        ctx.fillStyle = unfilledTextColor
        ctx.fillText(text, textX, textY)
        ctx.restore()
      }
      ctx.restore()
      input.stats.labelCount++
    }

    const drawOutsideLabel = (text: string): void => {
      ctx.save()
      ctx.globalAlpha = masterAlpha
      ctx.font = fontMedium(theme, 12)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = state === 'selected' ? theme.selected : theme.text
      ctx.fillText(text, outsideX, barY + barHeight / 2)
      ctx.restore()
      input.stats.labelCount++
    }

    if (fitsFullInside) {
      drawInsideLabel(task.label)
    } else if (canPlaceFullOutside) {
      drawOutsideLabel(task.label)
    } else if (box.width >= minInsideWidth) {
      const text = truncateText(ctx, task.label, box.width - padX * 2)
      if (text.length > 0) drawInsideLabel(text)
    } else if (allowOutside && availableRightPx >= 18) {
      const text = truncateText(ctx, task.label, availableRightPx)
      if (text.length > 0) drawOutsideLabel(text)
    }
  }

  ctx.restore()
}

/** 圆角菱形里程碑：暖琥珀填充 + 1.5px 白色防压线外描边 + 右侧清晰标签 */
function drawDefaultMilestone(
  input: GanttPainterInput,
  info: {
    task: GanttTask
    row: GanttRow
    x: number
    y: number
    radius: number
    state: GanttTaskVisualState
    colors: GanttTaskColors
    nextLaneX: number
  },
): void {
  const { ctx, frame, theme, axis } = input
  const { task, x, y, radius, state, colors, nextLaneX } = info
  const cx = x
  const cy = y + input.options.laneHeight / 2
  const dimmed = input.selectedTaskId !== null && state === 'normal'
  const masterAlpha = state === 'ghost' ? 0.45 : dimmed ? 0.28 : 1

  ctx.save()
  ctx.globalAlpha = masterAlpha

  if (state === 'selected') {
    ctx.shadowColor = withAlpha(theme.selected, 0.25)
    ctx.shadowBlur = 8
    ctx.shadowOffsetY = 2
  }
  roundedDiamondPath(ctx, cx, cy, radius, 2)
  ctx.fillStyle = colors.fill
  ctx.fill()
  clearShadow(ctx)

  // 1.5px 白色外描边防止网格线视觉切割菱形
  ctx.strokeStyle = state === 'ghost' ? theme.border : theme.background
  ctx.lineWidth = 1.5
  if (state === 'ghost') ctx.setLineDash([3, 2])
  ctx.stroke()
  ctx.setLineDash([])

  if (state === 'selected' || state === 'hovered' || state === 'related') {
    ctx.save()
    ctx.globalAlpha = state === 'selected' ? 0.95 : 0.7
    roundedDiamondPath(ctx, cx, cy, radius + 2.5, 2.5)
    ctx.strokeStyle =
      state === 'selected' ? theme.selected : state === 'related' ? theme.primary : theme.milestone
    ctx.lineWidth = state === 'selected' ? 2 : 1.5
    ctx.stroke()
    ctx.restore()
  }

  if (task.deadline !== undefined && state !== 'ghost') {
    const dx = axis.timeToX(task.deadline)
    if (dx >= -2 && dx <= axis.width + 2) {
      const overdue = isOverdue(task, frame.timeline.now)
      const snappedX = snapHalf(dx)
      ctx.strokeStyle = overdue ? theme.danger : theme.deadline
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(snappedX, y + 2)
      ctx.lineTo(snappedX, y + input.options.laneHeight - 2)
      ctx.stroke()
    }
  }

  if (task.label.length > 0 && state !== 'ghost') {
    const labelX = cx + radius + 8
    const maxWidth = Math.min(axis.width - 6, nextLaneX - 8) - labelX
    if (maxWidth >= 18) {
      ctx.font = fontMedium(theme, 12)
      const text = truncateText(ctx, task.label, maxWidth)
      if (text.length > 0) {
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = state === 'selected' ? theme.selected : theme.text
        ctx.fillText(text, labelX, cy)
        input.stats.labelCount++
      }
    }
  }
  ctx.restore()
}

/** 树形汇总括号条：克制 6px 轨道横条 + 柔和锚定小端耳 + 右侧淡灰进度百分比 */
function drawSummaryBar(
  ctx: CanvasRenderingContext2D,
  item: GanttGridFrameRow,
  summary: GanttRowSummary,
  axis: TimeAxis,
  width: number,
  theme: GanttTheme,
  dimmed: boolean,
): void {
  const rawX1 = axis.timeToX(summary.start)
  const rawX2 = axis.timeToX(summary.end)
  if (rawX2 < 0 || rawX1 > width) return

  const x1 = Math.max(0, rawX1)
  const x2 = Math.min(width, rawX2)
  const barW = x2 - x1
  if (barW <= 0.5) return

  const barH = 6
  const earH = 4
  const earW = Math.min(5, barW / 2)
  const topY = Math.round(item.y + (item.height - (barH + earH)) / 2)
  const showLeftEar = rawX1 >= -2 && barW >= 8
  const showRightEar = rawX2 <= width + 2 && barW >= 8
  const topR = Math.min(2.5, barW / 2)

  const traceBracket = (): void => {
    ctx.beginPath()
    ctx.moveTo(x1 + topR, topY)
    ctx.lineTo(x2 - topR, topY)
    if (topR > 0) ctx.quadraticCurveTo(x2, topY, x2, topY + topR)
    if (showRightEar) {
      ctx.lineTo(x2, topY + barH + earH)
      ctx.lineTo(x2 - earW, topY + barH)
    } else {
      ctx.lineTo(x2, topY + barH)
    }
    if (showLeftEar) {
      ctx.lineTo(x1 + earW, topY + barH)
      ctx.lineTo(x1, topY + barH + earH)
    } else {
      ctx.lineTo(x1, topY + barH)
    }
    ctx.lineTo(x1, topY + topR)
    if (topR > 0) ctx.quadraticCurveTo(x1, topY, x1 + topR, topY)
    ctx.closePath()
  }

  ctx.save()
  if (dimmed) ctx.globalAlpha = 0.28

  // 柔和轨道底身
  traceBracket()
  ctx.fillStyle = theme.summaryFill
  ctx.fill()

  // 左右精巧小端耳轻度加重锚定视觉边界
  const earAccent = mixColor(theme.summaryProgress, theme.summaryFill, 0.35)
  ctx.fillStyle = earAccent
  if (showLeftEar) {
    ctx.beginPath()
    ctx.moveTo(x1, topY + topR)
    ctx.lineTo(x1 + earW, topY + barH)
    ctx.lineTo(x1, topY + barH + earH)
    ctx.closePath()
    ctx.fill()
  }
  if (showRightEar) {
    ctx.beginPath()
    ctx.moveTo(x2, topY + topR)
    ctx.lineTo(x2, topY + barH + earH)
    ctx.lineTo(x2 - earW, topY + barH)
    ctx.closePath()
    ctx.fill()
  }

  // 裁剪进度填充
  const progress = clamp01(summary.progress)
  if (progress > 0) {
    const progressEndX = rawX1 + (rawX2 - rawX1) * progress
    const clippedEnd = Math.min(x2, progressEndX)
    if (clippedEnd > x1) {
      ctx.save()
      traceBracket()
      ctx.clip()
      ctx.fillStyle = theme.summaryProgress
      ctx.fillRect(x1, topY, clippedEnd - x1, barH + earH)
      ctx.restore()
    }
  }

  // 右侧淡灰进度百分比提示
  const pctLabel = `${Math.round(progress * 100)}%`
  const labelX = x2 + 8
  if (width - labelX >= 28) {
    ctx.font = fontRegular(theme, 11)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = theme.subtleText
    ctx.fillText(pctLabel, labelX, topY + barH / 2 + 1)
  }
  ctx.restore()
}

/** 严格父子双层表头（含上层 sticky、周末柔和文字与不压字的今天胶囊） */
function drawDualTierHeader(
  ctx: CanvasRenderingContext2D,
  frame: GanttGridFrame,
  axis: TimeAxis,
  theme: GanttTheme,
  bands: HeaderBandLayout,
  isNonWorkingDay: (dayStartMs: number) => boolean,
): void {
  const width = frame.timeline.width
  const headerHeight = frame.headerHeight
  const todayX = frame.timeline.todayX
  const todayDayStart = Math.floor(frame.timeline.now / DAY_MS) * DAY_MS
  const midY = Math.floor(headerHeight * 0.48)
  const lowerHeight = Math.max(0, headerHeight - midY)

  // 日级下层周末淡底纹
  if (bands.scale === 'day' && lowerHeight > 0) {
    ctx.fillStyle = theme.weekendBackground
    for (const seg of bands.lower) {
      if (!isNonWorkingDay(seg.start)) continue
      const x1 = Math.max(0, seg.x1)
      const x2 = Math.min(width, seg.x2)
      if (x2 > x1) ctx.fillRect(x1, midY, x2 - x1, lowerHeight)
    }
  }

  // 今日背景带
  if (todayX !== null) {
    const x1 = Math.max(0, axis.timeToX(todayDayStart))
    const x2 = Math.min(width, axis.timeToX(todayDayStart + DAY_MS))
    if (x2 > x1) {
      ctx.fillStyle = theme.todayBackground
      ctx.fillRect(x1, 0, x2 - x1, headerHeight)
    }
  }

  // 上层父级分组（sticky 贴左显示，平滑推离不重叠）
  ctx.font = fontSemiBold(theme, 11)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const upperTextY = midY / 2
  for (const seg of bands.upper) {
    if (seg.x1 > 0.5 && seg.x1 < width - 0.5) {
      const lineX = snapHalf(seg.x1)
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(lineX, 0)
      ctx.lineTo(lineX, midY)
      ctx.stroke()
    }
    const visX1 = Math.max(0, seg.x1)
    const visX2 = Math.min(width, seg.x2)
    const visW = visX2 - visX1
    if (visW < 18) continue

    ctx.save()
    ctx.beginPath()
    ctx.rect(visX1, 0, visW, midY)
    ctx.clip()
    const fullW = ctx.measureText(seg.label).width
    const label = visW >= fullW + 16 ? seg.label : truncateText(ctx, seg.label, visW - 12)
    if (label.length > 0) {
      const tw = label === seg.label ? fullW : ctx.measureText(label).width
      const desiredX = Math.max(seg.x1 + 8, 8)
      const maxX = Math.max(visX1 + 6, seg.x2 - tw - 8)
      const labelX = Math.min(desiredX, maxX)
      ctx.fillStyle = theme.text
      ctx.fillText(label, labelX, upperTextY)
    }
    ctx.restore()
  }

  // 上下两层 1px 像素对齐水平分隔线
  if (headerHeight >= 20) {
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, midY + 0.5)
    ctx.lineTo(width, midY + 0.5)
    ctx.stroke()
  }

  // 预先计算今日胶囊坐标，下层文字自动避让以保证零重叠
  let todayPill: { x: number; y: number; w: number; h: number } | null = null
  if (todayX !== null && lowerHeight >= 12) {
    ctx.font = fontSemiBold(theme, 10)
    const labelW = ctx.measureText('今天').width
    const pillW = Math.max(28, Math.ceil(labelW + 10))
    const pillH = Math.min(16, Math.max(12, lowerHeight - 4))
    const centerX =
      bands.scale === 'day'
        ? (axis.timeToX(todayDayStart) + axis.timeToX(todayDayStart + DAY_MS)) / 2
        : todayX
    const pillX = clamp(centerX - pillW / 2, 2, Math.max(2, width - pillW - 2))
    const pillY = midY + (lowerHeight - pillH) / 2
    todayPill = { x: pillX, y: pillY, w: pillW, h: pillH }
  }

  // 下层子级刻度（居中显示，自动跳过与今日胶囊碰撞的日期）
  if (lowerHeight > 8) {
    const lowerTextY = midY + lowerHeight / 2
    ctx.font = fontRegular(theme, 11)
    ctx.textBaseline = 'middle'
    for (const seg of bands.lower) {
      if (seg.x1 > 0.5 && seg.x1 < width - 0.5) {
        const lineX = snapHalf(seg.x1)
        ctx.strokeStyle = theme.gridLine
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(lineX, midY + 1)
        ctx.lineTo(lineX, headerHeight)
        ctx.stroke()
      }
      if (bands.scale === 'day' && todayPill && seg.start === todayDayStart) continue

      const cellW = seg.x2 - seg.x1
      if (cellW < 14) continue
      const centerX = (seg.x1 + seg.x2) / 2
      if (centerX < -cellW / 2 || centerX > width + cellW / 2) continue

      const text = truncateText(ctx, seg.label, cellW - 4)
      if (text.length === 0) continue
      const textW = ctx.measureText(text).width
      if (
        todayPill &&
        centerX + textW / 2 >= todayPill.x - 3 &&
        centerX - textW / 2 <= todayPill.x + todayPill.w + 3
      ) {
        continue
      }

      ctx.textAlign = 'center'
      ctx.fillStyle = seg.isDay && isNonWorkingDay(seg.start) ? theme.subtleText : theme.mutedText
      ctx.fillText(text, centerX, lowerTextY)
    }
  }

  // 今日圆角胶囊（文字色按 theme.today 亮度自动取高对比深/浅字）
  if (todayPill) {
    roundRectPath(ctx, todayPill.x, todayPill.y, todayPill.w, todayPill.h, todayPill.h / 2)
    ctx.fillStyle = theme.today
    ctx.fill()
    ctx.font = fontSemiBold(theme, 10)
    ctx.fillStyle = resolveContrastText(theme.today, theme)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('今天', todayPill.x + todayPill.w / 2, todayPill.y + todayPill.h / 2 + 0.5)
  }
}

/** 拖动状态提示胶囊（阻塞/警告） */
function drawDragBanner(
  ctx: CanvasRenderingContext2D,
  drag: GanttPainterDrag,
  width: number,
  headerHeight: number,
  theme: GanttTheme,
): void {
  const preview = drag.preview
  const blocked = !preview.canCommit
  const banner =
    preview.message ??
    (blocked
      ? '当前提议不可提交'
      : preview.warnings.length > 0
        ? `提示：${preview.warnings.length} 处资源冲突`
        : null)
  if (!banner) return

  ctx.font = fontSemiBold(theme, 11)
  const maxTextWidth = Math.max(20, Math.min(width - 20, width * 0.72) - 16)
  const text = truncateText(ctx, banner, maxTextWidth)
  if (text.length === 0) return

  const boxW = Math.min(width - 8, ctx.measureText(text).width + 16)
  const boxH = Math.min(20, Math.max(16, headerHeight - 6))
  const bx = Math.max(4, width - boxW - 6)
  const by = Math.max(2, Math.floor((Math.min(headerHeight, 24) - boxH) / 2))

  ctx.fillStyle = blocked
    ? theme.dangerBackground
    : preview.warnings.length > 0
      ? theme.warningBackground
      : theme.primarySoft
  roundRectPath(ctx, bx, by, boxW, boxH, 5)
  ctx.fill()
  ctx.strokeStyle = blocked
    ? theme.danger
    : preview.warnings.length > 0
      ? theme.warning
      : theme.selected
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = blocked
    ? theme.danger
    : preview.warnings.length > 0
      ? theme.warning
      : theme.selected
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, bx + 8, by + boxH / 2)
}

/** 主绘制入口：在同一份布局帧上绘画，并回填渲染统计 */
export function paintGantt(input: GanttPainterInput): void {
  const { ctx, frame, theme, axis, options, hooks, stats, drag } = input
  const width = frame.timeline.width
  const viewportHeight = frame.viewportHeight
  const headerHeight = frame.headerHeight
  const bodyHeight = frame.bodyHeight
  if (width <= 0 || viewportHeight <= 0) return

  const { majorTicks, minorTicks, todayX } = frame.timeline
  const todayDayStart = Math.floor(frame.timeline.now / DAY_MS) * DAY_MS
  const pxPerDay = axis.pxPerMs * DAY_MS
  const isNonWorkingDay = createNonWorkingDayChecker(input.calendars)
  const useDualHeader = hooks.paintTick === undefined
  const headerBands = useDualHeader ? computeHeaderBands(axis) : null

  const handledTicks = new Set<string>()
  const tickKey = (tier: 'major' | 'minor', time: number): string => `${tier}:${time}`

  ctx.save()
  ctx.clearRect(0, 0, width, viewportHeight)
  ctx.fillStyle = theme.background
  ctx.fillRect(0, 0, width, viewportHeight)

  // ---- 表头 ----
  if (headerHeight > 0) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, width, headerHeight)
    ctx.clip()
    ctx.fillStyle = theme.panel
    ctx.fillRect(0, 0, width, headerHeight)

    if (headerBands) {
      drawDualTierHeader(ctx, frame, axis, theme, headerBands, isNonWorkingDay)
    } else {
      // 保留 paintTick 自定义钩子兼容
      const halfHeader = Math.floor(headerHeight / 2)
      const majorTimes = new Set(majorTicks.map((tick) => tick.time))
      if (todayX !== null) {
        const x1 = Math.max(0, axis.timeToX(todayDayStart))
        const x2 = Math.min(width, axis.timeToX(todayDayStart + DAY_MS))
        if (x2 > x1) {
          ctx.fillStyle = theme.todayBackground
          ctx.fillRect(x1, 0, x2 - x1, headerHeight)
        }
      }
      for (const tick of majorTicks) {
        if (
          hooks.paintTick?.({
            ctx,
            tick,
            tier: 'major',
            x: tick.x,
            y: 0,
            width,
            height: headerHeight,
            headerHeight,
            theme,
          }) === true
        ) {
          handledTicks.add(tickKey('major', tick.time))
          continue
        }
        const lineX = snapHalf(tick.x)
        ctx.strokeStyle = theme.border
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(lineX, 0)
        ctx.lineTo(lineX, headerHeight)
        ctx.stroke()
        ctx.font = fontSemiBold(theme, 11)
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = theme.text
        const label = truncateText(ctx, tick.label, Math.max(0, width - tick.x - 6))
        if (label.length > 0) {
          ctx.fillText(label, tick.x + 6, headerHeight >= 30 ? halfHeader / 2 : headerHeight / 2)
        }
      }
      for (const tick of minorTicks) {
        if (
          hooks.paintTick?.({
            ctx,
            tick,
            tier: 'minor',
            x: tick.x,
            y: halfHeader,
            width,
            height: headerHeight - halfHeader,
            headerHeight,
            theme,
          }) === true
        ) {
          handledTicks.add(tickKey('minor', tick.time))
          continue
        }
        const lineX = snapHalf(tick.x)
        ctx.strokeStyle = theme.gridLine
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(lineX, halfHeader)
        ctx.lineTo(lineX, headerHeight)
        ctx.stroke()
        if (!majorTimes.has(tick.time) && headerHeight > 18) {
          ctx.font = fontRegular(theme, 11)
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.fillStyle = theme.mutedText
          const label = truncateText(ctx, tick.label, Math.max(0, width - tick.x - 5))
          if (label.length > 0) {
            ctx.fillText(label, tick.x + 5, (halfHeader + headerHeight) / 2)
          }
        }
      }
      if (todayX !== null) {
        ctx.font = fontSemiBold(theme, 10)
        const tw = ctx.measureText('今天').width
        const pillW = Math.max(28, Math.ceil(tw + 10))
        const pillH = 16
        const px = clamp(todayX - pillW / 2, 2, Math.max(2, width - pillW - 2))
        const py = Math.max(2, headerHeight - pillH - 3)
        roundRectPath(ctx, px, py, pillW, pillH, pillH / 2)
        ctx.fillStyle = theme.today
        ctx.fill()
        ctx.fillStyle = resolveContrastText(theme.today, theme)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('今天', px + pillW / 2, py + pillH / 2 + 0.5)
      }
    }

    if (drag) drawDragBanner(ctx, drag, width, headerHeight, theme)
    ctx.restore()
  }

  // ---- 主体内容 ----
  const rowPositions = new Map<string, Map<string, PositionedTask>>()
  const firstPosition = new Map<string, PositionedTask>()
  const drawnGhosts = new Set<string>()
  const frameRowById = new Map<string, GanttGridFrameRow>()
  for (const row of frame.rows) frameRowById.set(row.id, row)

  const isRowInBody = (row: GanttGridFrameRow): boolean =>
    row.y + row.height > headerHeight && row.y < viewportHeight

  ctx.save()
  ctx.beginPath()
  ctx.rect(0, headerHeight, width, Math.max(0, bodyHeight))
  ctx.clip()

  // 1. 周末/非工作日列底纹（pxPerDay >= 12）
  if (pxPerDay >= 12 && bodyHeight > 0) {
    ctx.fillStyle = theme.weekendBackground
    const firstDay = Math.floor(axis.start / DAY_MS) * DAY_MS
    for (let dayStart = firstDay; dayStart < axis.end; dayStart += DAY_MS) {
      if (!isNonWorkingDay(dayStart)) continue
      const x1 = Math.max(0, axis.timeToX(dayStart))
      const x2 = Math.min(width, axis.timeToX(dayStart + DAY_MS))
      if (x2 > x1) ctx.fillRect(x1, headerHeight, x2 - x1, bodyHeight)
    }
  }

  // 2. 今日背景带
  if (todayX !== null && bodyHeight > 0) {
    const x1 = Math.max(0, axis.timeToX(todayDayStart))
    const x2 = Math.min(width, axis.timeToX(todayDayStart + DAY_MS))
    if (x2 > x1) {
      ctx.fillStyle = theme.todayBackground
      ctx.fillRect(x1, headerHeight, x2 - x1, bodyHeight)
    }
  }

  // 3. 纵向网格线（像素对齐）
  if (headerBands) {
    ctx.fillStyle = theme.gridLine
    for (const seg of headerBands.lower) {
      if (seg.x1 <= 0.5 || seg.x1 >= width - 0.5) continue
      ctx.fillRect(Math.floor(seg.x1), headerHeight, 1, bodyHeight)
    }
    ctx.save()
    ctx.globalAlpha = 0.72
    ctx.fillStyle = theme.border
    for (const seg of headerBands.upper) {
      if (seg.x1 <= 0.5 || seg.x1 >= width - 0.5) continue
      ctx.fillRect(Math.floor(seg.x1), headerHeight, 1, bodyHeight)
    }
    ctx.restore()
  } else {
    for (const tick of minorTicks) {
      if (handledTicks.has(tickKey('minor', tick.time))) continue
      ctx.fillStyle = theme.gridLine
      ctx.fillRect(Math.floor(tick.x), headerHeight, 1, bodyHeight)
    }
    for (const tick of majorTicks) {
      if (handledTicks.has(tickKey('major', tick.time))) continue
      ctx.fillStyle = theme.border
      ctx.fillRect(Math.floor(tick.x), headerHeight, 1, bodyHeight)
    }
  }

  // 4. 极简行背景（无斑马纹，仅 hover 柔和底色 + 1px 淡灰水平分隔线）
  for (const rowData of input.rows) {
    const item = rowData.item
    if (!isRowInBody(item)) continue
    if (input.hoveredRowId === item.id) {
      ctx.fillStyle = theme.rowHover
      ctx.fillRect(0, item.y, width, item.height)
    }
    ctx.fillStyle = theme.gridLine
    ctx.fillRect(0, Math.floor(item.y + item.height) - 1, width, 1)
  }

  // 4.5. 今日 1px 精确对齐红线（置于网格背景之后、汇总条/任务条/依赖线之下，不劈开任务文字）
  if (todayX !== null && bodyHeight > 0) {
    ctx.fillStyle = theme.today
    ctx.fillRect(Math.floor(todayX), headerHeight, 1, bodyHeight)
  }

  // 5. 收集可见任务定位与同泳道邻接信息，同时绘制密集行与汇总条
  const taskEntries: TaskRenderEntry[] = []
  const summaryDimmed = input.selectedTaskId !== null
  for (const rowData of input.rows) {
    const item = rowData.item
    if (!isRowInBody(item)) continue
    const result = rowData.result
    if (!result) {
      if (rowData.summary) {
        drawSummaryBar(ctx, item, rowData.summary, axis, width, theme, summaryDimmed)
      }
      continue
    }

    if (result.mode === 'density') {
      drawDensityRow(ctx, item, result, theme, options, stats, headerHeight, viewportHeight)
      continue
    }

    // 按泳道记录顺序索引，便于 O(n) 判断相邻粘连与外置标签右边界
    const byLane = new Map<number, typeof result.tasks>()
    for (const visible of result.tasks) {
      let laneList = byLane.get(visible.lane)
      if (!laneList) {
        laneList = []
        byLane.set(visible.lane, laneList)
      }
      laneList.push(visible)
    }

    for (const laneList of byLane.values()) {
      for (let idx = 0; idx < laneList.length; idx++) {
        const visible = laneList[idx]!
        const prev = idx > 0 ? laneList[idx - 1]! : null
        const next = idx + 1 < laneList.length ? laneList[idx + 1]! : null
        const task = visible.task
        const laneTop =
          item.y + options.rowPaddingY + visible.lane * (options.laneHeight + options.laneGap)
        const yCenter = laneTop + options.laneHeight / 2
        const xStart = axis.timeToX(task.start)
        const xEnd = axis.timeToX(task.end)
        const ghost = drag !== null && drag.ghostIds.has(task.id)
        const state = taskState(
          task.id,
          input.selectedTaskId,
          input.hoveredTaskId,
          input.related,
          ghost,
        )
        const milestone = visible.milestone
        const customStyle = hooks.taskStyle?.(snapshotHookTask(task), {
          rowId: item.id,
          row: item.row,
          rowIndex: item.index,
          selected: state === 'selected',
          hovered: state === 'hovered',
          related: state === 'related',
          state,
        })
        const colors = writeStyle(resolveColors(state, theme, milestone), customStyle, theme)

        const positionedTask: PositionedTask = {
          task,
          rowId: item.id,
          lane: visible.lane,
          milestone,
          x1: xStart,
          x2: xEnd,
          yCenter,
        }
        let rowMap = rowPositions.get(item.id)
        if (!rowMap) {
          rowMap = new Map()
          rowPositions.set(item.id, rowMap)
        }
        rowMap.set(task.id, positionedTask)
        if (!firstPosition.has(task.id)) firstPosition.set(task.id, positionedTask)
        if (ghost) drawnGhosts.add(positionKey(item.id, task.id))

        const touchLeft =
          !milestone &&
          prev !== null &&
          !prev.milestone &&
          Math.abs(visible.x - (prev.x + prev.width)) < 2.5
        const touchRight =
          !milestone &&
          next !== null &&
          !next.milestone &&
          Math.abs(next.x - (visible.x + visible.width)) < 2.5
        const nextLaneX = next ? (next.milestone ? next.x - 8 : next.x) : Infinity

        taskEntries.push({
          item,
          task,
          lane: visible.lane,
          laneTop,
          x: visible.x,
          width: visible.width,
          milestone,
          state,
          colors,
          customStyle,
          touchLeft,
          touchRight,
          nextLaneX,
        })
      }
    }
  }

  // 6. 依赖边计算
  const selectedId = input.selectedTaskId
  const upstream = input.related?.upstream ?? null
  const downstream = input.related?.downstream ?? null
  const normalEdges: DependencyEdge[] = []
  const highlightedEdges: DependencyEdge[] = []

  if (rowPositions.size > 0 && (options.dependencyLayer || selectedId !== null)) {
    const drawnEdges = new Set<string>()
    for (const [rowId, rowMap] of rowPositions) {
      for (const entry of rowMap.values()) {
        const task = entry.task
        const predecessors = task.predecessors
        if (!predecessors || predecessors.length === 0) continue
        for (const predecessorId of predecessors) {
          const pred = rowMap.get(predecessorId) ?? firstPosition.get(predecessorId)
          if (!pred) continue
          const edgeKey = `${pred.rowId}\u0000${pred.task.id}\u0000${rowId}\u0000${task.id}`
          if (drawnEdges.has(edgeKey)) continue
          drawnEdges.add(edgeKey)
          const highlighted =
            selectedId !== null &&
            ((upstream !== null &&
              upstream.has(predecessorId) &&
              (task.id === selectedId || upstream.has(task.id))) ||
              (downstream !== null &&
                downstream.has(task.id) &&
                (predecessorId === selectedId || downstream.has(predecessorId))))
          if (!highlighted && !options.dependencyLayer) continue

          const startX = pred.milestone ? pred.x2 + 6 : pred.x2
          const endX = entry.milestone ? entry.x1 - 7.5 : entry.x1 - 1.5
          const points = dependencyPoints(
            startX,
            pred.yCenter,
            endX,
            entry.yCenter,
            options.laneHeight,
          )
          stats.dependencyCount++
          const edge: DependencyEdge = {
            predecessor: pred.task,
            successor: task,
            points,
            highlighted,
          }
          if (highlighted) highlightedEdges.push(edge)
          else normalEdges.push(edge)
        }
      }
    }
  }

  // 7. 普通依赖线在任务条下层绘制（静默浅灰、无白光晕毛刺）
  if (!hooks.paintDependency) {
    const dimNormal = selectedId !== null
    for (const edge of normalEdges) {
      drawDefaultDependency(ctx, edge.points, false, dimNormal, theme)
    }
  }

  // 8. 任务条与里程碑
  for (const entry of taskEntries) {
    const { item, task, lane, laneTop, state, colors, milestone } = entry
    if (milestone) {
      stats.renderedMilestones++
      const info = {
        ctx,
        task: snapshotHookTask(task),
        rowId: item.id,
        row: item.row,
        rowIndex: item.index,
        lane,
        x: entry.x,
        y: laneTop,
        radius: Math.min(6, options.laneHeight / 2),
        state,
        colors,
        theme,
      }
      if (hooks.paintMilestone?.(info) !== true) {
        drawDefaultMilestone(input, {
          task,
          row: item.row,
          x: info.x,
          y: info.y,
          radius: info.radius,
          state,
          colors,
          nextLaneX: entry.nextLaneX,
        })
      }
    } else {
      stats.renderedTasks++
      const info = {
        ctx,
        task: snapshotHookTask(task),
        rowId: item.id,
        row: item.row,
        rowIndex: item.index,
        lane,
        x: entry.x,
        y: laneTop,
        width: entry.width,
        height: options.laneHeight,
        state,
        colors,
        theme,
      }
      if (hooks.paintTaskBar?.(info) !== true) {
        drawDefaultTaskBar(input, entry, options.laneHeight)
      }
    }
  }

  // 9. 高亮依赖线提至任务条上层绘制；自定义钩子保持统一回调
  if (hooks.paintDependency) {
    for (const edge of [...normalEdges, ...highlightedEdges]) {
      if (
        hooks.paintDependency({
          ctx,
          predecessor: snapshotHookTask(edge.predecessor),
          successor: snapshotHookTask(edge.successor),
          points: edge.points,
          highlighted: edge.highlighted,
          theme,
        }) !== true
      ) {
        drawDefaultDependency(
          ctx,
          edge.points,
          edge.highlighted,
          selectedId !== null && !edge.highlighted,
          theme,
        )
      }
    }
  } else {
    for (const edge of highlightedEdges) {
      drawDefaultDependency(ctx, edge.points, true, false, theme)
    }
  }

  // 10. 拖动预览：斜纹冲突区、原位虚影、浮影预览条
  if (drag) {
    const preview = drag.preview
    for (const conflict of preview.conflicts) {
      drawConflict(
        ctx,
        conflict,
        frame,
        frameRowById,
        axis,
        width,
        headerHeight,
        viewportHeight,
        theme,
        input.getTask,
      )
    }

    const laneFor = (rowId: string, taskId: string): number =>
      rowPositions.get(rowId)?.get(taskId)?.lane ?? 0
    for (const taskId of drag.ghostIds) {
      const base = input.getTask(taskId)
      if (!base) continue
      for (const row of rowsForTask(base, frame.view, frameRowById)) {
        if (drawnGhosts.has(positionKey(row.id, taskId))) continue
        drawPreviewBar(
          ctx,
          base,
          row,
          laneFor(row.id, taskId),
          axis,
          width,
          options,
          theme.ghost,
          theme.border,
          false,
          theme,
        )
      }
    }
    for (const change of preview.changes) {
      for (const row of rowsForTask(change.after, frame.view, frameRowById)) {
        const fillColor = previewRowColor(preview, change.after.id, row.id, frame.view, theme)
        const strokeColor = fillColor === theme.danger ? theme.danger : theme.primary
        drawPreviewBar(
          ctx,
          change.after,
          row,
          laneFor(row.id, change.after.id),
          axis,
          width,
          options,
          fillColor,
          strokeColor,
          true,
          theme,
        )
      }
    }
  }

  // 11. 轻量细轨滚动指示器
  drawScrollIndicators(
    ctx,
    frame,
    axis,
    input.contentRange,
    width,
    headerHeight,
    viewportHeight,
    theme,
  )

  ctx.restore()

  // 表头底部分隔线 + 今日红线顶端圆点（绘在分隔线上，不被主体裁切）
  if (headerHeight > 0) {
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, headerHeight - 0.5)
    ctx.lineTo(width, headerHeight - 0.5)
    ctx.stroke()

    if (todayX !== null) {
      ctx.fillStyle = theme.today
      ctx.beginPath()
      ctx.arc(Math.floor(todayX) + 0.5, headerHeight, 3, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  ctx.restore()
}

/** 密集模式：像素桶分布柱 + 磨砂白胶囊统计角标（不与柱体重叠） */
function drawDensityRow(
  ctx: CanvasRenderingContext2D,
  item: GanttGridFrameRow,
  result: TaskDensityResult,
  theme: GanttTheme,
  options: GanttPainterOptions,
  stats: GanttGridFrameStats,
  headerHeight: number,
  viewportHeight: number,
): void {
  const visibleTop = Math.max(item.y, headerHeight)
  const visibleBottom = Math.min(item.y + item.height, viewportHeight)
  if (visibleBottom <= visibleTop) return
  const top = visibleTop + options.rowPaddingY
  const bottom = visibleBottom - options.rowPaddingY
  const areaH = Math.max(4, bottom - top)
  const logMax = Math.log1p(result.maxCount)
  const bucketWidth = result.bucketWidthPx
  let nonEmpty = 0

  for (let i = 0; i < result.counts.length; i++) {
    const count = result.counts[i]!
    if (count === 0) continue
    const ratio = logMax > 0 ? Math.log1p(count) / logMax : 0
    const h = Math.max(2, areaH * ratio)
    ctx.save()
    ctx.globalAlpha = 0.45 + 0.55 * ratio
    ctx.fillStyle = ratio > 0.75 ? theme.densityStrong : theme.density
    ctx.fillRect(i * bucketWidth, bottom - h, Math.max(1, bucketWidth), h)
    ctx.restore()
    nonEmpty++
  }
  stats.densityBuckets += nonEmpty

  // 半透明主题磨砂胶囊承托统计文本，浮于柱体上方确保浅/深色主题均清晰可读
  const badgeText = `密集 · ${result.totalVisible} 项`
  ctx.save()
  ctx.font = fontMedium(theme, 11)
  const tw = ctx.measureText(badgeText).width
  const pillW = tw + 12
  const pillH = 18
  const px = 6
  const py = visibleTop + 3
  roundRectPath(ctx, px, py, pillW, pillH, 9)
  ctx.fillStyle = withAlpha(theme.background, 0.9)
  ctx.fill()
  ctx.strokeStyle = theme.border
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = theme.mutedText
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(badgeText, px + 6, py + pillH / 2)
  ctx.restore()
}

function dependencyPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  laneHeight: number,
): { x: number; y: number }[] {
  if (x2 >= x1 + 18) {
    const outX = x1 + 10
    return [
      { x: x1, y: y1 },
      { x: outX, y: y1 },
      { x: outX, y: y2 },
      { x: x2, y: y2 },
    ]
  }
  if (y1 === y2) {
    const midY = y1 - laneHeight / 2 - 4
    return [
      { x: x1, y: y1 },
      { x: x1 + 10, y: y1 },
      { x: x1 + 10, y: midY },
      { x: x2 - 12, y: midY },
      { x: x2 - 12, y: y2 },
      { x: x2, y: y2 },
    ]
  }
  const midY = (y1 + y2) / 2
  const inX = x2 - 12
  return [
    { x: x1, y: y1 },
    { x: x1 + 10, y: y1 },
    { x: x1 + 10, y: midY },
    { x: inX, y: midY },
    { x: inX, y: y2 },
    { x: x2, y: y2 },
  ]
}

/** 沿正交折线走圆角转折，短边自动收小半径避免回折与越界 */
function traceRoundPolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly { x: number; y: number }[],
  radius: number,
): void {
  if (points.length === 0) return
  const first = points[0]!
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!
    const current = points[i]!
    const next = points[i + 1]!
    const inDx = current.x - prev.x
    const inDy = current.y - prev.y
    const outDx = next.x - current.x
    const outDy = next.y - current.y
    const inLen = Math.hypot(inDx, inDy)
    const outLen = Math.hypot(outDx, outDy)
    const cross = inDx * outDy - inDy * outDx
    if (inLen < 0.01 || outLen < 0.01 || Math.abs(cross) < 0.001) {
      ctx.lineTo(current.x, current.y)
      continue
    }
    const r = Math.min(radius, inLen / 2, outLen / 2)
    if (r <= 0.5) {
      ctx.lineTo(current.x, current.y)
      continue
    }
    const inUx = inDx / inLen
    const inUy = inDy / inLen
    const outUx = outDx / outLen
    const outUy = outDy / outLen
    ctx.lineTo(current.x - inUx * r, current.y - inUy * r)
    ctx.quadraticCurveTo(current.x, current.y, current.x + outUx * r, current.y + outUy * r)
  }
  const last = points[points.length - 1]!
  ctx.lineTo(last.x, last.y)
}

/** 默认依赖线：圆角正交、无白光晕、实心小三角箭头（落点留出间隙）与精致起点圆点 */
function drawDefaultDependency(
  ctx: CanvasRenderingContext2D,
  points: readonly { x: number; y: number }[],
  highlighted: boolean,
  dimmed: boolean,
  theme: GanttTheme,
): void {
  if (points.length < 2) return
  const color = highlighted ? theme.highlight : theme.dependency
  const tip = points[points.length - 1]!
  const beforeTip = points[points.length - 2]!
  const dx = tip.x - beforeTip.x
  const dy = tip.y - beforeTip.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const arrowLen = highlighted ? 6.5 : 5.5
  const arrowHalf = highlighted ? 3.5 : 3

  // 线身收口到箭头底边中点，避免圆头线帽穿透锐利箭尖
  const linePoints = points.slice()
  linePoints[linePoints.length - 1] = {
    x: tip.x - ux * (arrowLen * 0.7),
    y: tip.y - uy * (arrowLen * 0.7),
  }

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = highlighted ? 1 : dimmed ? 0.25 : 0.92
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = highlighted ? 2 : 1.25
  traceRoundPolyline(ctx, linePoints, 6)
  ctx.stroke()

  // 起点圆点
  const start = points[0]!
  ctx.beginPath()
  ctx.arc(start.x, start.y, highlighted ? 2.4 : 1.8, 0, Math.PI * 2)
  ctx.fill()

  // 实心三角箭头
  ctx.beginPath()
  ctx.moveTo(tip.x, tip.y)
  ctx.lineTo(tip.x - ux * arrowLen - uy * arrowHalf, tip.y - uy * arrowLen + ux * arrowHalf)
  ctx.lineTo(tip.x - ux * arrowLen + uy * arrowHalf, tip.y - uy * arrowLen - ux * arrowHalf)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function rowsForTask(
  task: GanttTask,
  view: GanttViewMode,
  frameRowById: ReadonlyMap<string, GanttGridFrameRow>,
): GanttGridFrameRow[] {
  if (view === 'project') {
    const row = frameRowById.get(task.projectId ?? task.id)
    return row ? [row] : []
  }
  const rows: GanttGridFrameRow[] = []
  for (const resourceId of task.resourceIds ?? []) {
    const row = frameRowById.get(resourceId)
    if (row) rows.push(row)
  }
  return rows
}

function drawPreviewBar(
  ctx: CanvasRenderingContext2D,
  task: GanttTask,
  row: GanttGridFrameRow,
  lane: number,
  axis: TimeAxis,
  viewWidth: number,
  options: GanttPainterOptions,
  fillColor: string,
  strokeColor: string,
  elevated: boolean,
  theme: GanttTheme,
): void {
  const laneTop = row.y + options.rowPaddingY + lane * (options.laneHeight + options.laneGap)
  const height = options.laneHeight
  const point = task.milestone === true || task.end === task.start
  ctx.save()

  if (point) {
    const x = axis.timeToX(task.start)
    if (x >= -10 && x <= viewWidth + 10) {
      const cy = laneTop + height / 2
      const radius = Math.min(6, height / 2)
      if (elevated) {
        ctx.shadowColor = shadowTone(theme, 0.2)
        ctx.shadowBlur = 8
        ctx.shadowOffsetY = 2
      }
      roundedDiamondPath(ctx, x, cy, radius, 2)
      ctx.fillStyle = fillColor
      ctx.fill()
      clearShadow(ctx)
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = 1.5
      ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.restore()
    return
  }

  const segments =
    task.segments && task.segments.length > 0
      ? task.segments
      : [{ start: task.start, end: task.end }]
  let totalWork = 0
  for (const segment of segments) totalWork += Math.max(0, segment.end - segment.start)
  let remaining = clamp01(task.progress ?? 0) * totalWork

  for (const segment of segments) {
    const segDuration = segment.end - segment.start
    const rawX1 = axis.timeToX(segment.start)
    const rawX2 = axis.timeToX(segment.end)
    const sx = Math.max(0, rawX1)
    const ex = Math.min(viewWidth, rawX2)
    const segWidth = ex - sx
    if (segWidth > 0.2) {
      const radius = Math.min(6, height / 2, segWidth / 2)
      if (elevated) {
        ctx.shadowColor = shadowTone(theme, 0.18)
        ctx.shadowBlur = 10
        ctx.shadowOffsetY = 3
      }
      roundRectPath(ctx, sx, laneTop, segWidth, height, radius)
      ctx.fillStyle = fillColor
      ctx.fill()
      clearShadow(ctx)

      if (elevated && segDuration > 0) {
        const completed = Math.min(segDuration, Math.max(0, remaining))
        if (completed > 0) {
          const progressEndX = rawX1 + (rawX2 - rawX1) * (completed / segDuration)
          const fillEnd = Math.min(ex, progressEndX)
          if (fillEnd > sx) {
            ctx.save()
            roundRectPath(ctx, sx, laneTop, segWidth, height, radius)
            ctx.clip()
            ctx.globalAlpha = 0.28
            ctx.fillStyle = strokeColor
            ctx.fillRect(sx, laneTop, fillEnd - sx, height)
            ctx.restore()
          }
        }
      }

      if (elevated) {
        // 柔和外光晕保留 preview 语义描边
        ctx.strokeStyle = fillColor
        ctx.lineWidth = 3
        roundRectPath(ctx, sx, laneTop, segWidth, height, radius)
        ctx.stroke()
      }
      ctx.strokeStyle = strokeColor
      ctx.lineWidth = elevated ? 1.5 : 1.2
      ctx.setLineDash([5, 3])
      roundRectPath(
        ctx,
        sx + 0.5,
        laneTop + 0.5,
        Math.max(0, segWidth - 1),
        Math.max(0, height - 1),
        Math.max(0, radius - 0.5),
      )
      ctx.stroke()
      ctx.setLineDash([])
    }
    if (segDuration > 0) remaining = Math.max(0, remaining - segDuration)
  }

  // 预览条若足够宽则轻度展示任务标题方便定位
  if (elevated && task.label.length > 0) {
    const sx = Math.max(0, axis.timeToX(task.start))
    const ex = Math.min(viewWidth, axis.timeToX(task.end))
    const w = ex - sx
    if (w >= 48) {
      ctx.font = fontMedium(theme, 11)
      const label = truncateText(ctx, task.label, w - 16)
      if (label.length > 0) {
        ctx.fillStyle = strokeColor
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, sx + 8, laneTop + height / 2)
      }
    }
  }
  ctx.restore()
}

function previewRowColor(
  preview: GanttDragPreview,
  taskId: string,
  rowId: string,
  view: GanttViewMode,
  theme: GanttTheme,
): string {
  if (preview.canCommit) return theme.preview
  const blocking = preview.blockedConflicts.filter(
    (conflict) => conflict.taskId === taskId || conflict.otherTaskId === taskId,
  )
  if (blocking.length > 0) {
    if (view === 'resource') {
      return blocking.some((conflict) => conflict.resourceId === rowId)
        ? theme.danger
        : theme.preview
    }
    return theme.danger
  }
  if (preview.blockedConflicts.length > 0) return theme.preview
  return theme.danger
}

/** 冲突区：淡色底 + 柔和 45° 斜纹 + 简洁语义标签 */
function drawConflict(
  ctx: CanvasRenderingContext2D,
  conflict: ScheduleConflict,
  frame: GanttGridFrame,
  frameRowById: ReadonlyMap<string, GanttGridFrameRow>,
  axis: TimeAxis,
  width: number,
  headerHeight: number,
  viewportHeight: number,
  theme: GanttTheme,
  getTask: (taskId: string) => GanttTask | undefined,
): void {
  const x1 = Math.max(0, axis.timeToX(conflict.range.start))
  const x2 = Math.min(width, axis.timeToX(conflict.range.end))
  if (x2 <= x1) return
  const warn = conflict.policy === 'warn'
  const accent = warn ? theme.warning : theme.danger
  const bg = warn ? theme.warningBackground : theme.dangerBackground

  const paintRow = (row: GanttGridFrameRow): void => {
    if (row.y + row.height <= headerHeight || row.y >= viewportHeight) return
    const rectW = x2 - x1
    ctx.save()
    ctx.fillStyle = bg
    ctx.fillRect(x1, row.y, rectW, row.height)

    // 柔和斜纹
    ctx.save()
    ctx.beginPath()
    ctx.rect(x1, row.y, rectW, row.height)
    ctx.clip()
    ctx.strokeStyle = withAlpha(accent, 0.22)
    ctx.lineWidth = 1
    ctx.beginPath()
    const step = 8
    for (let offset = -row.height; offset < rectW + row.height; offset += step) {
      ctx.moveTo(x1 + offset, row.y + row.height)
      ctx.lineTo(x1 + offset + row.height, row.y)
    }
    ctx.stroke()
    ctx.restore()

    ctx.strokeStyle = accent
    ctx.lineWidth = 1
    ctx.strokeRect(x1 + 0.5, row.y + 0.5, Math.max(0, rectW - 1), Math.max(0, row.height - 1))

    if (rectW >= 30) {
      ctx.font = fontSemiBold(theme, 10)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = accent
      ctx.fillText('冲突', x1 + 4, row.y + 3)
    }
    ctx.restore()
  }

  if (frame.view === 'resource') {
    const row = frameRowById.get(conflict.resourceId)
    if (row) paintRow(row)
    return
  }
  const seen = new Set<string>()
  for (const taskId of [conflict.taskId, conflict.otherTaskId]) {
    const task = getTask(taskId)
    if (!task) continue
    for (const row of rowsForTask(task, frame.view, frameRowById)) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      paintRow(row)
    }
  }
}

/** 轻量细轨滚动指示器：内容超出视口时在边缘显示克制的半透明圆角滑块 */
function drawScrollIndicators(
  ctx: CanvasRenderingContext2D,
  frame: GanttGridFrame,
  axis: TimeAxis,
  contentRange: TimeRange | null,
  width: number,
  headerHeight: number,
  viewportHeight: number,
  theme: GanttTheme,
): void {
  const thumbColor = withAlpha(theme.mutedText, 0.35)
  const thickness = 5
  const radius = 2.5

  // 纵向细轨滑块
  if (frame.totalHeight > frame.bodyHeight && frame.bodyHeight > 28 && frame.maxScrollTop > 0) {
    const trackLen = frame.bodyHeight - 10
    const thumbLen = Math.max(24, (frame.bodyHeight / frame.totalHeight) * trackLen)
    const ratio = clamp01(frame.scrollTop / frame.maxScrollTop)
    const thumbY = headerHeight + 5 + ratio * (trackLen - thumbLen)
    ctx.save()
    ctx.fillStyle = thumbColor
    roundRectPath(ctx, width - thickness - 2, thumbY, thickness, thumbLen, radius)
    ctx.fill()
    ctx.restore()
  }

  // 横向细轨滑块
  if (contentRange && width > 48) {
    const unionStart = Math.min(contentRange.start, axis.start)
    const unionEnd = Math.max(contentRange.end, axis.end)
    const unionSpan = unionEnd - unionStart
    const viewSpan = axis.spanMs
    if (unionSpan > viewSpan * 1.001) {
      const trackLen = width - 16
      const thumbLen = Math.max(28, (viewSpan / unionSpan) * trackLen)
      const scrollableSpan = unionSpan - viewSpan
      const ratio = scrollableSpan > 0 ? clamp01((axis.start - unionStart) / scrollableSpan) : 0
      const thumbX = 6 + ratio * (trackLen - thumbLen)
      ctx.save()
      ctx.fillStyle = thumbColor
      roundRectPath(ctx, thumbX, viewportHeight - thickness - 2, thumbLen, thickness, radius)
      ctx.fill()
      ctx.restore()
    }
  }
}
