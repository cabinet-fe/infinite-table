/**
 * GanttGrid Canvas 绘制：只读帧快照与行索引查询结果，
 * 按时间窗密度分级绘制（像素桶分布 → 任务条 → 标签与依赖），
 * 并通过钩子保留自定义绘制与命中几何。
 */
import type { GanttTask, ScheduleConflict } from './types.js'
import type {
  GanttDependencyPainter,
  GanttDragPreview,
  GanttGridFrame,
  GanttGridFrameRow,
  GanttGridFrameStats,
  GanttMilestonePainter,
  GanttTaskBarPainter,
  GanttTaskColors,
  GanttTaskStyleResolver,
  GanttTaskVisualState,
  GanttTickPainter,
  GanttViewMode,
} from './gantt-types.js'
import type { GanttTheme } from './theme.js'
import type { GanttRow } from './row-layout.js'
import type { TaskDensityResult, TaskIndex, TaskQueryResult, TimeAxis } from './timeline.js'

const DAY_MS = 24 * 60 * 60 * 1000
const FONT = '12px sans-serif'
const FONT_SMALL = '11px sans-serif'
const FONT_BOLD = '600 12px sans-serif'

export interface GanttPainterRowData {
  item: GanttGridFrameRow
  index: TaskIndex | null
  result: TaskQueryResult | null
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
  related: GanttPainterRelated | null
  drag: GanttPainterDrag | null
  hooks: GanttPainterHooks
  options: GanttPainterOptions
  stats: GanttGridFrameStats
}

interface PositionedTask {
  task: GanttTask
  rowId: string
  lane: number
  x1: number
  x2: number
  yCenter: number
}

function positionKey(rowId: string, taskId: string): string {
  return `${rowId}\u0000${taskId}`
}

/** 自绘钩子只拿任务快照，避免回调篡改调度器共享内部任务 */
function snapshotHookTask(task: GanttTask): GanttTask {
  const copy: GanttTask = { ...task }
  if (task.segments) copy.segments = task.segments.map((segment) => ({ ...segment }))
  if (task.resourceIds) copy.resourceIds = [...task.resourceIds]
  if (task.predecessors) copy.predecessors = [...task.predecessors]
  return copy
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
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
  return low > 0 ? text.slice(0, low) + ellipsis : ellipsis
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

function resolveColors(
  state: GanttTaskVisualState,
  theme: GanttTheme,
  milestone: boolean,
): GanttTaskColors {
  if (milestone) {
    return {
      fill:
        state === 'related' ? theme.primarySoft : state === 'ghost' ? theme.ghost : theme.milestone,
      progressFill: state === 'related' ? theme.primary : theme.milestone,
      text: state === 'ghost' ? theme.mutedText : theme.text,
      border:
        state === 'selected'
          ? theme.selected
          : state === 'hovered'
            ? theme.hover
            : state === 'related'
              ? theme.primary
              : theme.warning,
    }
  }
  switch (state) {
    case 'hovered':
      return {
        fill: theme.hover,
        progressFill: theme.selected,
        text: theme.onPrimary,
        border: theme.selected,
      }
    case 'related':
      return {
        fill: theme.primarySoft,
        progressFill: theme.primary,
        text: theme.text,
        border: theme.primary,
      }
    case 'ghost':
      return {
        fill: theme.ghost,
        progressFill: theme.ghost,
        text: theme.mutedText,
        border: theme.ghost,
      }
    case 'preview':
      return {
        fill: theme.preview,
        progressFill: theme.preview,
        text: theme.onPrimary,
        border: theme.preview,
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

function isOverdue(task: GanttTask, now: number): boolean {
  if (task.deadline === undefined) return false
  if (task.end > task.deadline) return true
  return now > task.deadline && clamp01(task.progress ?? 0) < 1
}

function drawDefaultTaskBar(
  input: GanttPainterInput,
  info: {
    task: GanttTask
    x: number
    y: number
    width: number
    height: number
    state: GanttTaskVisualState
    colors: GanttTaskColors
  },
): void {
  const { ctx, axis, theme } = input
  const { task, x, y, height, state, colors } = info
  const width = Math.max(0, info.width)
  if (width <= 0) return
  const segmented = task.segments !== undefined && task.segments.length > 0
  const radius = Math.min(4, height / 2)
  const progress = clamp01(task.progress ?? 0)

  ctx.save()
  if (state === 'ghost') ctx.globalAlpha = 0.42

  if (segmented && task.segments) {
    let totalWork = 0
    for (const segment of task.segments) totalWork += Math.max(0, segment.end - segment.start)
    let remaining = progress * totalWork
    for (const segment of task.segments) {
      const segDuration = segment.end - segment.start
      if (segDuration <= 0) continue
      const segFullStartX = axis.timeToX(segment.start)
      const segFullEndX = axis.timeToX(segment.end)
      const segX1 = Math.max(x, segFullStartX)
      const segX2 = Math.min(x + width, segFullEndX)
      const segWidth = segX2 - segX1
      if (segWidth > 0.2) {
        const segRadius = Math.min(radius, segWidth / 2)
        roundRectPath(ctx, segX1, y, segWidth, height, segRadius)
        ctx.fillStyle = colors.fill
        ctx.fill()
        const completed = Math.min(segDuration, Math.max(0, remaining))
        if (completed > 0) {
          const progressEndX =
            segFullStartX + (segFullEndX - segFullStartX) * (completed / segDuration)
          const fillEnd = Math.min(segX2, progressEndX)
          if (fillEnd > segX1) {
            ctx.save()
            roundRectPath(ctx, segX1, y, segWidth, height, segRadius)
            ctx.clip()
            ctx.fillStyle = colors.progressFill
            ctx.fillRect(segX1, y, fillEnd - segX1, height)
            ctx.restore()
          }
        }
        roundRectPath(ctx, segX1, y, segWidth, height, segRadius)
        ctx.strokeStyle = colors.border
        ctx.lineWidth = state === 'selected' ? 1.6 : 1
        if (state === 'ghost') ctx.setLineDash([4, 3])
        ctx.stroke()
        ctx.setLineDash([])
      }
      remaining = Math.max(0, remaining - segDuration)
    }
  } else {
    roundRectPath(ctx, x, y, width, height, radius)
    ctx.fillStyle = colors.fill
    ctx.fill()
    if (progress > 0) {
      const fullStartX = axis.timeToX(task.start)
      const fullEndX = axis.timeToX(task.end)
      const progressEndX = fullStartX + (fullEndX - fullStartX) * progress
      const fillEnd = Math.min(x + width, progressEndX)
      if (fillEnd > x) {
        ctx.save()
        roundRectPath(ctx, x, y, width, height, radius)
        ctx.clip()
        ctx.fillStyle = colors.progressFill
        ctx.fillRect(x, y, fillEnd - x, height)
        ctx.restore()
      }
    }
    roundRectPath(ctx, x, y, width, height, radius)
    ctx.strokeStyle = colors.border
    ctx.lineWidth = state === 'selected' ? 1.8 : 1
    if (state === 'ghost') ctx.setLineDash([4, 3])
    ctx.stroke()
    ctx.setLineDash([])
    if (state === 'selected') {
      ctx.globalAlpha = 0.28
      roundRectPath(ctx, x - 1.5, y - 1.5, width + 3, height + 3, radius + 1.5)
      ctx.strokeStyle = theme.selected
      ctx.lineWidth = 2
      ctx.stroke()
    }
  }

  const overdue = isOverdue(task, input.frame.timeline.now)
  if (overdue) {
    roundRectPath(ctx, x, y, width, height, radius)
    ctx.strokeStyle = theme.danger
    ctx.lineWidth = 1.6
    ctx.stroke()
  }
  if (task.deadline !== undefined) {
    const deadlineX = axis.timeToX(task.deadline)
    if (deadlineX >= -2 && deadlineX <= axis.width + 2) {
      const color = overdue ? theme.danger : theme.deadline
      ctx.strokeStyle = color
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(deadlineX, y - 3)
      ctx.lineTo(deadlineX, y + height + 3)
      ctx.stroke()
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(deadlineX, y - 6)
      ctx.lineTo(deadlineX + 4, y - 2)
      ctx.lineTo(deadlineX, y + 1)
      ctx.lineTo(deadlineX - 4, y - 2)
      ctx.closePath()
      ctx.fill()
    }
  }

  if (width >= input.options.labelMinWidth && task.label.length > 0) {
    const text = truncateText(ctx, task.label, width - 10)
    if (text.length > 0) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, width, height)
      ctx.clip()
      ctx.font = FONT
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = colors.text
      ctx.fillText(text, x + 5, y + height / 2)
      ctx.restore()
      input.stats.labelCount++
    }
  }
  ctx.restore()
}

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
  },
): void {
  const { ctx, frame, theme, axis } = input
  const { task, x, y, radius, state, colors } = info
  const cx = x
  const cy = y + input.options.laneHeight / 2

  ctx.save()
  if (state === 'ghost') ctx.globalAlpha = 0.42
  ctx.beginPath()
  ctx.moveTo(cx, cy - radius)
  ctx.lineTo(cx + radius, cy)
  ctx.lineTo(cx, cy + radius)
  ctx.lineTo(cx - radius, cy)
  ctx.closePath()
  ctx.fillStyle = colors.fill
  ctx.fill()
  ctx.strokeStyle = colors.border
  ctx.lineWidth = state === 'selected' ? 2 : 1.3
  if (state === 'ghost') ctx.setLineDash([3, 2])
  ctx.stroke()
  ctx.setLineDash([])
  if (state === 'selected' || state === 'hovered') {
    ctx.globalAlpha = 0.3
    ctx.beginPath()
    ctx.moveTo(cx, cy - radius - 3)
    ctx.lineTo(cx + radius + 3, cy)
    ctx.lineTo(cx, cy + radius + 3)
    ctx.lineTo(cx - radius - 3, cy)
    ctx.closePath()
    ctx.strokeStyle = state === 'hovered' ? theme.hover : theme.selected
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  if (task.deadline !== undefined) {
    const dx = axis.timeToX(task.deadline)
    if (dx >= -2 && dx <= axis.width + 2) {
      const overdue = isOverdue(task, frame.timeline.now)
      ctx.strokeStyle = overdue ? theme.danger : theme.deadline
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(dx, cy - radius - 4)
      ctx.lineTo(dx, cy + radius + 4)
      ctx.stroke()
    }
  }
  if (task.label.length > 0 && state !== 'ghost') {
    const labelX = cx + radius + 6
    const maxWidth = axis.width - labelX - 4
    if (maxWidth >= 18) {
      const text = truncateText(ctx, task.label, maxWidth)
      if (text.length > 0) {
        ctx.font = FONT_SMALL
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

function writeStyle(
  colors: GanttTaskColors,
  style: ReturnType<GanttTaskStyleResolver> | undefined,
): GanttTaskColors {
  if (!style) return colors
  return {
    fill: style.fill ?? colors.fill,
    progressFill: style.progressFill ?? colors.progressFill,
    text: style.textColor ?? colors.text,
    border: style.borderColor ?? colors.border,
  }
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
  const majorTimes = new Set(majorTicks.map((tick) => tick.time))
  const handledTicks = new Set<string>()
  const tickKey = (tier: 'major' | 'minor', time: number): string => `${tier}:${time}`
  const halfHeader = Math.floor(headerHeight / 2)

  ctx.save()
  ctx.clearRect(0, 0, width, viewportHeight)
  ctx.fillStyle = theme.background
  ctx.fillRect(0, 0, width, viewportHeight)

  // ---- 表头：分级刻度 + 今天标记 + 拖动提示 ----
  if (headerHeight > 0) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, width, headerHeight)
    ctx.clip()
    ctx.fillStyle = theme.panel
    ctx.fillRect(0, 0, width, headerHeight)

    if (todayX !== null) {
      const dayStart = Math.floor(frame.timeline.now / DAY_MS) * DAY_MS
      const dayEnd = dayStart + DAY_MS
      const x1 = Math.max(0, axis.timeToX(dayStart))
      const x2 = Math.min(width, axis.timeToX(dayEnd))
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
      ctx.strokeStyle = theme.border
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(tick.x, 0)
      ctx.lineTo(tick.x, headerHeight)
      ctx.stroke()
      ctx.font = FONT_BOLD
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = theme.text
      const label = truncateText(ctx, tick.label, Math.max(0, width - tick.x - 6))
      const labelY = headerHeight >= 30 ? halfHeader / 2 : headerHeight / 2
      if (label.length > 0) ctx.fillText(label, tick.x + 6, labelY)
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
      ctx.strokeStyle = theme.gridLine
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(tick.x, Math.min(halfHeader, headerHeight))
      ctx.lineTo(tick.x, headerHeight)
      ctx.stroke()
      if (!majorTimes.has(tick.time) && headerHeight > 18) {
        ctx.font = FONT_SMALL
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
      ctx.font = FONT_BOLD
      const todayLabel = '今天'
      const tw = ctx.measureText(todayLabel).width
      const pillW = tw + 10
      let px = todayX + 6
      if (px + pillW > width - 2) px = todayX - pillW - 6
      if (px >= 2) {
        roundRectPath(ctx, px, 3, pillW, 16, 4)
        ctx.fillStyle = theme.today
        ctx.fill()
        ctx.fillStyle = theme.onPrimary
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(todayLabel, px + 5, 11)
      }
    }

    if (drag) {
      const preview = drag.preview
      const blocked = !preview.canCommit
      const banner =
        preview.message ??
        (blocked
          ? '当前提议不可提交'
          : preview.warnings.length > 0
            ? `提示：${preview.warnings.length} 处资源冲突`
            : null)
      if (banner) {
        ctx.font = FONT_BOLD
        const maxTextWidth = Math.max(20, Math.min(width - 20, width * 0.72) - 16)
        const text = truncateText(ctx, banner, maxTextWidth)
        if (text.length > 0) {
          const boxW = Math.min(width - 8, ctx.measureText(text).width + 16)
          const boxH = 20
          const bx = Math.max(4, width - boxW - 4)
          const by = 3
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
      }
    }
    ctx.restore()
  }

  // ---- 主体内容 ----
  // 轨道记录按行 + 任务区分：同一多资源任务在不同资源行可有不同 lane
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

  for (const rowData of input.rows) {
    const item = rowData.item
    if (!isRowInBody(item)) continue
    ctx.fillStyle = item.index % 2 === 0 ? theme.background : theme.panel
    ctx.fillRect(0, item.y, width, item.height)
    ctx.fillStyle = theme.gridLine
    ctx.fillRect(0, item.y + item.height - 1, width, 1)
  }

  if (todayX !== null) {
    const dayStart = Math.floor(frame.timeline.now / DAY_MS) * DAY_MS
    const dayEnd = dayStart + DAY_MS
    const x1 = Math.max(0, axis.timeToX(dayStart))
    const x2 = Math.min(width, axis.timeToX(dayEnd))
    if (x2 > x1) {
      ctx.fillStyle = theme.todayBackground
      ctx.fillRect(x1, headerHeight, x2 - x1, bodyHeight)
    }
  }

  for (const tick of minorTicks) {
    if (handledTicks.has(tickKey('minor', tick.time))) continue
    ctx.fillStyle = theme.gridLine
    ctx.fillRect(tick.x, headerHeight, 1, bodyHeight)
  }
  for (const tick of majorTicks) {
    if (handledTicks.has(tickKey('major', tick.time))) continue
    ctx.fillStyle = theme.border
    ctx.fillRect(tick.x, headerHeight, 1, bodyHeight)
  }

  // 逐行绘制任务或密集分布
  for (const rowData of input.rows) {
    const item = rowData.item
    if (!isRowInBody(item)) continue
    const result = rowData.result
    if (!result) continue

    if (result.mode === 'density') {
      drawDensityRow(ctx, item, result, theme, options, stats, headerHeight, viewportHeight)
      continue
    }

    for (const visible of result.tasks) {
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
      const selected = state === 'selected'
      const hovered = state === 'hovered'
      const related = state === 'related'
      const milestone = visible.milestone
      const style = hooks.taskStyle?.(snapshotHookTask(task), {
        rowId: item.id,
        row: item.row,
        rowIndex: item.index,
        selected,
        hovered,
        related,
        state,
      })
      const colors = writeStyle(resolveColors(state, theme, milestone), style)

      const positionedTask: PositionedTask = {
        task,
        rowId: item.id,
        lane: visible.lane,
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

      if (milestone) {
        stats.renderedMilestones++
        const info = {
          ctx,
          task: snapshotHookTask(task),
          rowId: item.id,
          row: item.row,
          rowIndex: item.index,
          lane: visible.lane,
          x: visible.x,
          y: laneTop,
          radius: Math.min(7, options.laneHeight / 2),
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
          lane: visible.lane,
          x: visible.x,
          y: laneTop,
          width: visible.width,
          height: options.laneHeight,
          state,
          colors,
          theme,
        }
        if (hooks.paintTaskBar?.(info) !== true) {
          drawDefaultTaskBar(input, {
            task,
            x: visible.x,
            y: laneTop,
            width: visible.width,
            height: options.laneHeight,
            state,
            colors,
          })
        }
      }
    }
  }

  // 依赖连线：收录里程碑；高亮按上下游方向判边，普通依赖仅在稀疏窗口出现
  const selectedId = input.selectedTaskId
  const upstream = input.related?.upstream ?? null
  const downstream = input.related?.downstream ?? null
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
          const points = dependencyPoints(
            pred.x2,
            pred.yCenter,
            entry.x1,
            entry.yCenter,
            options.laneHeight,
          )
          stats.dependencyCount++
          if (
            hooks.paintDependency?.({
              ctx,
              predecessor: snapshotHookTask(pred.task),
              successor: snapshotHookTask(task),
              points,
              highlighted,
              theme,
            }) === true
          ) {
            continue
          }
          ctx.save()
          ctx.strokeStyle = highlighted ? theme.highlight : theme.dependency
          ctx.fillStyle = highlighted ? theme.highlight : theme.dependency
          ctx.lineWidth = highlighted ? 2 : 1.2
          ctx.beginPath()
          ctx.moveTo(points[0]!.x, points[0]!.y)
          for (let i = 1; i < points.length; i++) ctx.lineTo(points[i]!.x, points[i]!.y)
          ctx.stroke()
          if (highlighted) {
            const start = points[0]!
            ctx.beginPath()
            ctx.arc(start.x, start.y, 2.5, 0, Math.PI * 2)
            ctx.fill()
          }
          const tip = points[points.length - 1]!
          const beforeTip = points[points.length - 2]!
          const dx = tip.x - beforeTip.x
          const dy = tip.y - beforeTip.y
          const len = Math.hypot(dx, dy) || 1
          const ux = dx / len
          const uy = dy / len
          const arrowSize = highlighted ? 6 : 5
          ctx.beginPath()
          ctx.moveTo(tip.x, tip.y)
          ctx.lineTo(tip.x - ux * arrowSize - uy * 3.2, tip.y - uy * arrowSize + ux * 3.2)
          ctx.lineTo(tip.x - ux * arrowSize + uy * 3.2, tip.y - uy * arrowSize - ux * 3.2)
          ctx.closePath()
          ctx.fill()
          ctx.restore()
        }
      }
    }
  }

  if (todayX !== null) {
    ctx.fillStyle = theme.today
    ctx.fillRect(todayX - 0.5, headerHeight, 1, bodyHeight)
  }

  // 拖动预览：冲突区间、联动任务与原位虚影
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
          0.38,
          true,
          false,
        )
      }
    }
    for (const change of preview.changes) {
      for (const row of rowsForTask(change.after, frame.view, frameRowById)) {
        const color = previewRowColor(preview, change.after.id, row.id, frame.view, theme)
        drawPreviewBar(
          ctx,
          change.after,
          row,
          laneFor(row.id, change.after.id),
          axis,
          width,
          options,
          color,
          0.55,
          true,
          true,
        )
      }
    }
  }

  ctx.restore()

  ctx.strokeStyle = theme.border
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, headerHeight - 0.5)
  ctx.lineTo(width, headerHeight - 0.5)
  ctx.stroke()
  ctx.restore()
}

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
  // 行高可能等于多 lane 总高（极大行），分布必须落在当前可见切片内
  const visibleTop = Math.max(item.y, headerHeight)
  const visibleBottom = Math.min(item.y + item.height, viewportHeight)
  if (visibleBottom <= visibleTop) return
  const top = visibleTop + options.rowPaddingY
  const bottom = visibleBottom - options.rowPaddingY
  const areaH = Math.max(4, bottom - top)
  const logMax = Math.log1p(result.maxCount)
  const bucketWidth = result.bucketWidthPx
  let nonEmpty = 0

  ctx.save()
  ctx.font = FONT_SMALL
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = theme.mutedText
  ctx.fillText(`密集 · ${result.totalVisible} 项`, 4, visibleTop + 2)
  ctx.restore()

  for (let i = 0; i < result.counts.length; i++) {
    const count = result.counts[i]!
    if (count === 0) continue
    const ratio = logMax > 0 ? Math.log1p(count) / logMax : 0
    const h = Math.max(1.5, areaH * ratio)
    ctx.save()
    ctx.globalAlpha = 0.35 + 0.65 * ratio
    ctx.fillStyle = ratio > 0.75 ? theme.densityStrong : theme.density
    ctx.fillRect(i * bucketWidth, bottom - h, Math.max(1, bucketWidth), h)
    ctx.restore()
    nonEmpty++
  }
  stats.densityBuckets += nonEmpty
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
      { x: x2 - 14, y: midY },
      { x: x2 - 14, y: y2 },
      { x: x2, y: y2 },
    ]
  }
  const routeX = Math.max(x1, x2) + 14
  return [
    { x: x1, y: y1 },
    { x: x1 + 10, y: y1 },
    { x: x1 + 10, y: (y1 + y2) / 2 },
    { x: routeX, y: (y1 + y2) / 2 },
    { x: routeX, y: y2 },
    { x: x2, y: y2 },
  ]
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
  color: string,
  alpha: number,
  dashed: boolean,
  progress: boolean,
): void {
  const laneTop = row.y + options.rowPaddingY + lane * (options.laneHeight + options.laneGap)
  const height = options.laneHeight
  const point = task.milestone === true || task.end === task.start
  ctx.save()
  if (point) {
    const x = axis.timeToX(task.start)
    if (x >= -10 && x <= viewWidth + 10) {
      const cy = laneTop + height / 2
      const radius = Math.min(7, height / 2)
      ctx.globalAlpha = alpha
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(x, cy - radius)
      ctx.lineTo(x + radius, cy)
      ctx.lineTo(x, cy + radius)
      ctx.lineTo(x - radius, cy)
      ctx.closePath()
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.strokeStyle = color
      ctx.lineWidth = 1.6
      if (dashed) ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.setLineDash([])
      if (progress) {
        ctx.beginPath()
        ctx.moveTo(x, cy - radius - 3)
        ctx.lineTo(x + radius + 3, cy)
        ctx.lineTo(x, cy + radius + 3)
        ctx.lineTo(x - radius - 3, cy)
        ctx.closePath()
        ctx.stroke()
      }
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
      const radius = Math.min(4, height / 2, segWidth / 2)
      ctx.globalAlpha = alpha
      roundRectPath(ctx, sx, laneTop, segWidth, height, radius)
      ctx.fillStyle = color
      ctx.fill()
      if (progress && segDuration > 0) {
        const completed = Math.min(segDuration, Math.max(0, remaining))
        if (completed > 0) {
          const progressEndX = rawX1 + (rawX2 - rawX1) * (completed / segDuration)
          const fillEnd = Math.min(ex, progressEndX)
          if (fillEnd > sx) {
            ctx.save()
            roundRectPath(ctx, sx, laneTop, segWidth, height, radius)
            ctx.clip()
            ctx.fillStyle = color
            ctx.fillRect(sx, laneTop, fillEnd - sx, height)
            ctx.restore()
          }
        }
      }
      ctx.globalAlpha = 1
      ctx.strokeStyle = color
      ctx.lineWidth = progress ? 1.8 : 1.2
      if (dashed) ctx.setLineDash([5, 3])
      roundRectPath(ctx, sx, laneTop, segWidth, height, radius)
      ctx.stroke()
      ctx.setLineDash([])
    }
    if (segDuration > 0) remaining = Math.max(0, remaining - segDuration)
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
  // 其他任务存在阻塞冲突时不把本任务所在行误标红
  if (preview.blockedConflicts.length > 0) return theme.preview
  return theme.danger
}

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
  const paintRow = (row: GanttGridFrameRow): void => {
    if (row.y + row.height <= headerHeight || row.y >= viewportHeight) return
    ctx.fillStyle = warn ? theme.warningBackground : theme.dangerBackground
    ctx.fillRect(x1, row.y, x2 - x1, row.height)
    ctx.strokeStyle = warn ? theme.warning : theme.danger
    ctx.lineWidth = 1.2
    ctx.strokeRect(x1 + 0.5, row.y + 0.5, Math.max(0, x2 - x1 - 1), Math.max(0, row.height - 1))
    if (x2 - x1 >= 30) {
      ctx.font = FONT_SMALL
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = warn ? theme.warning : theme.danger
      ctx.fillText('冲突', x1 + 4, row.y + 2)
    }
  }
  if (frame.view === 'resource') {
    // 资源视图只标记发生冲突的 resourceId 对应行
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
