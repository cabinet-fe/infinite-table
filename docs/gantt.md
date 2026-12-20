# 甘特引擎（infinitable/gantt）

[packages/gantt](../packages/gantt) 提供框架无关的甘特排期与视图引擎，经发布包 `infinitable/gantt` 单独导出，不并入主入口，也不复用 `EngineAssembly`、共享 `engine` chunk 或插件/打印协议。`GanttScheduler` 持有排期基准并提供预览/提交，`GanttGrid` 在宿主注入的原生 Canvas 上下文上绘制右侧时间轴，并输出左栏帧行快照。代码入口见 [scheduler.ts](../packages/gantt/src/scheduler.ts)、[gantt-grid.ts](../packages/gantt/src/gantt-grid.ts)，完整导出面见 [API 导出清单](../agent-docs/apis/exports.md)。

返回 [architecture.md](./architecture.md)

## 时间、精度与分段

- 所有时间点为 UTC epoch 毫秒，区间一律为半开区间 `[start, end)`；日历日期为 UTC 日期 `YYYY-MM-DD`。普通任务须 `start < end`；里程碑（`milestone: true`）允许 `start === end`，`progress` 取 `0–1`。
- `TimePrecision` 为 `'day' | 'hour' | 'minute'`，毫秒步长见 `TIME_PRECISION_MS`。调度器 `precision` 控制排期对齐（新改的 `start` 向下取整、`end` 向上取整）与依赖传导；`GanttGrid` 拖动另用 `editPrecision`（默认 `'day'`）吸附。`TimeAxis` 的显示刻度按像素密度在分钟/小时/日/月/季/年间自动切换，独立于排期精度。
- `segments` 可显式给出实际工作分段（UTC 半开区间，升序、不重叠且覆盖任务 `start`/`end`）；未给出时按连续区间 `[start, end)` 计算，冲突检测只检查实际工作分段。

## 工作日历与共同可用时间

`WorkingCalendar` 有两种形态：

- `WeeklyCalendar`：`workingDays`（`1` 周一 … `6` 周六、`0` 周日）、`shifts`（相对当日 UTC 00:00 的毫秒偏移半开区间，相邻或重叠班次自动合并；用两段班次留出午休）、`holidays`（UTC 日期 `YYYY-MM-DD`，优先级高于调休和工作周）、`makeupWorkdays`（覆盖工作周的调休工作日）。
- `RangeCalendar`：直接给出 UTC 半开可用区间 `ranges`，可无序、重叠或相邻，计算前归一化。

任务可用时间是全局 `calendars` 与其 `resourceIds` 对应资源 `calendar` 的共同交集；未提供任何日历时按自然时间 24/7 排。默认连续排期要求**单个**可用段容纳全部工时，否则跳到后续可用段；任务设置 `interruptible: true` 时允许被不可用时段打断，按可用段累计工时并写回 `segments`。`scheduleWork(start, duration, calendars, interruptible?)` 可直接复用这套逻辑；搜索范围上限为 `MAX_SEARCH_MS`（从 `start` 起 10 年），无解返回 `null`，输入不被修改。调度器 `searchRangeMs` 默认 `MAX_SEARCH_MS`、不能超过它，可收紧。

```ts
import { scheduleWork, type WeeklyCalendar } from 'infinitable/gantt'

const HOUR = 60 * 60 * 1000
const workday: WeeklyCalendar = {
  type: 'weekly',
  workingDays: [1, 2, 3, 4, 5],
  shifts: [
    { start: 9 * HOUR, end: 12 * HOUR },
    { start: 13 * HOUR, end: 18 * HOUR },
  ],
  holidays: ['2026-01-01'],
  makeupWorkdays: ['2026-01-04'],
}
const day = Date.UTC(2026, 0, 5) // 周一 UTC 00:00
const continuous = scheduleWork(day, 2 * HOUR, [workday]) // 09:00–11:00
const split = scheduleWork(day, 4 * HOUR, [workday], true) // 09:00–12:00 + 13:00–14:00
```

## 依赖间隔与资源冲突

- **依赖**：`predecessors` 为完成到开始（FS）前置，后继开始不得早于前置结束。调整前置后按 `gapMode` 传导下游：`minimal`（默认）只在前置结束晚于后继原开始时，才把后继推迟到不早于前置结束的最早可用时间；前置结束仍不晚于后继原开始（原间隔尚有余量）时后继保持不动。`preserve` 先保留基准中前置结束到后继开始的原间隔再顺延。依赖成环返回 `dependency-cycle`，编辑目标早于前置结束返回 `predecessor-constraint`，传导超过步数上限返回 `propagation-limit`。
- **资源冲突策略**：按 `GanttResource.policy` 逐资源判定，缺省 `warn`，同一资源上的重叠区间精确报告到 `ScheduleConflict.range`。
  - `forbid`：禁止冲突，直接阻塞且不可提交（`forbid-conflict`），优先于其他资源的 `warn`/`avoid` 处理。
  - `avoid`：自动避让。本次编辑任务保持提议位置，冲突方（双方都不是本次编辑目标时，较晚开始的一方；同刻则构造顺序靠后者）向后找空档并继续传导其下游；搜索范围内找不到则返回 `no-feasible-time` 并阻塞整个预览。
  - `warn`：仅进入 `warnings`，不阻塞提交。

所有阻塞原因都会令 `preview.canCommit = false`，预览与提交都不做部分应用。

## 预览与提交

`scheduler.preview(edit)` 基于当前基准计算差量，不修改基准；`TaskEdit` 支持仅 `start`（移动并保持原工时/中断策略重新排入日历）、仅 `end`（保持起点按日历换算工期）、仅 `duration`（保持起点设新工期）、`start + end`、`start + duration`，其中 `end` 与 `duration` 不能同时给出。返回的 `SchedulePreview` 包含深拷贝的 `changes`（`before`/`after`）、`conflicts`、`warnings`、`blockedConflicts`、`canCommit` 与 `reasons`（原因码含 `dependency-cycle`、`predecessor-constraint`、`propagation-limit`、`forbid-conflict`、`no-feasible-time`）。缺少任务、参数非法（如 `end < start`、负工期、里程碑非零工期）会抛 `RangeError`。

`scheduler.commit(preview)` 只接受当前调度器生成、版本未过期且 `canCommit === true` 的预览：传入其他对象、过期版本或不可提交预览会抛错，且不修改任何任务；成功时一次性原子应用全部变更并返回 `TaskChange[]`。空变更提交返回 `[]` 且不递增 `revision`，有实际变更时 `revision` 递增一次。

```ts
import { GanttScheduler } from 'infinitable/gantt'

const DAY = 24 * 60 * 60 * 1000
const t0 = Date.UTC(2026, 0, 5)
const scheduler = new GanttScheduler({
  tasks: [
    { id: 'a', label: '设计', start: t0, end: t0 + 2 * DAY },
    { id: 'b', label: '评审', start: t0 + 2 * DAY, end: t0 + 3 * DAY, predecessors: ['a'] },
  ],
})
const preview = scheduler.preview({ taskId: 'a', start: t0 + DAY })
if (!preview.canCommit) throw new Error(preview.reasons[0]?.message ?? '不可提交')
const changes = scheduler.commit(preview) // 原子应用；已有 GanttGrid 时随后调用 grid.refresh()
```

## GanttGrid 接入

`GanttGrid` 不创建也不拥有 DOM：`ctx`（宿主已按 DPR 设置画布尺寸与 `setTransform`）用于绘制右侧时间轴，`width`/`height` 为 CSS 像素口径；`eventTarget`（通常是 canvas）绑定指针与滚轮，`keyTarget` 绑定 Esc 取消拖动。构造即同步绘制首帧并触发 `frame`；`render()` 可同步出帧，`requestRender()` 经 rAF（或注入的 `scheduleFrame`/`cancelFrame`）合并帧，`getFrame()` 取最近帧。未传 `ctx` 时仍可产出帧快照并用于无头布局/命中测试。

宿主页面需先提供 `#gantt` 容器，并用 flex 让左侧行栏与右侧时间轴画布并排（容器宽 220 + 720、高 360 与下方示例一致）：

```html
<div id="gantt" style="display:flex;align-items:flex-start;width:940px;height:360px"></div>
```

```ts
import {
  GanttGrid,
  GanttScheduler,
  type GanttGridFrame,
  type GanttTask,
} from 'infinitable/gantt'

const DAY = 24 * 60 * 60 * 1000
const base = Date.UTC(2026, 0, 5)
const tasks: GanttTask[] = [
  { id: 'a', label: '需求', projectId: 'a', start: base, end: base + 2 * DAY, progress: 0.5 },
  {
    id: 'b',
    label: '设计',
    projectId: 'b',
    start: base + 2 * DAY,
    end: base + 4 * DAY,
    predecessors: ['a'],
  },
]
const scheduler = new GanttScheduler({ tasks })
const rows = [
  { id: 'phase', label: '阶段一' },
  { id: 'a', label: '需求', parentId: 'phase' },
  { id: 'b', label: '设计', parentId: 'phase' },
]

const width = 720
const height = 360
const headerHeight = 44
const host = document.querySelector<HTMLDivElement>('#gantt')!
const left = document.createElement('div')
left.style.cssText = `position:relative;flex:0 0 220px;width:220px;height:${height}px;overflow:hidden`
const leftBody = document.createElement('div')
leftBody.style.cssText = 'position:absolute;inset:0;overflow:hidden'
left.append(leftBody)

const canvas = document.createElement('canvas')
canvas.style.cssText = `display:block;flex:none;width:${width}px;height:${height}px`
const dpr = window.devicePixelRatio || 1
canvas.width = Math.round(width * dpr)
canvas.height = Math.round(height * dpr)
const ctx = canvas.getContext('2d')!
ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
host.append(left, canvas)

const grid = new GanttGrid({
  scheduler,
  rows,
  ctx,
  width,
  height,
  headerHeight,
  rowHeight: 32,
  viewRange: { start: base - DAY, end: base + 5 * DAY },
  eventTarget: canvas,
  keyTarget: window,
  // 左栏测量回传高度：群组标题 48px，任务行 32px
  measureLeftRow: (row) => (row.expandable ? 48 : 32),
})

// 左栏 DOM 只渲染 frame.rows（可见区 + overscan），y/height 与右画布同帧
const rowNodes = new Map<string, HTMLDivElement>()
const renderLeft = (frame: GanttGridFrame): void => {
  const alive = new Set(frame.rows.map((row) => row.id))
  for (const [id, node] of rowNodes) {
    if (!alive.has(id)) {
      node.remove()
      rowNodes.delete(id)
    }
  }
  for (const row of frame.rows) {
    let node = rowNodes.get(row.id)
    if (!node) {
      node = document.createElement('div')
      node.style.cssText = 'position:absolute;left:0;right:0;top:0;overflow:hidden'
      node.dataset.rowId = row.id
      leftBody.append(node)
      rowNodes.set(row.id, node)
    }
    node.style.transform = `translateY(${row.y}px)`
    node.style.height = `${row.height}px`
    node.style.paddingLeft = `${row.depth * 16}px`
    node.textContent = `${row.expandable ? (row.expanded ? '▾' : '▸') : ' '} ${row.row.label}`
  }
}

const offFrame = grid.on('frame', renderLeft)
renderLeft(grid.getFrame())
const onLeftClick = (event: MouseEvent): void => {
  const rowId = (event.target as HTMLElement | null)?.dataset.rowId
  if (rowId) grid.toggleExpanded(rowId) // 可展开行返回 true，下一帧 rows 更新
}
left.addEventListener('click', onLeftClick)

const status = document.createElement('p')
host.after(status)
grid.on('dragpreview', (preview) => {
  status.textContent = preview
    ? (preview.message ?? preview.error ?? (preview.canCommit ? '可提交' : '不可提交'))
    : ''
})
grid.on('commit', (changes) => {
  status.textContent = `已提交 ${changes.length} 项任务`
})

// 卸载时调用（如组件 cleanup）：销毁 grid、解绑监听并移除示例创建的 DOM 与状态提示；不删除宿主 #gantt
const disposeGantt = (): void => {
  offFrame()
  left.removeEventListener('click', onLeftClick)
  grid.destroy()
  left.remove()
  canvas.remove()
  rowNodes.clear()
  status.textContent = ''
  status.remove()
}
```

- **同帧左栏与回传高度**：`frame.rows` 仅含可见窗口与 `overscan` 缓冲行，每行提供 `index/id/depth/row/expandable/expanded/top/y/height/bottom/visible/taskCount`；`y` 已包含 `headerHeight` 并扣除 `scrollTop`，宿主直接用它做 `translateY`、用 `height` 设行高即可与右画布对齐。`measureLeftRow(row)` 在渲染时按帧行回调，返回像素高度写入左侧行高（返回 `null`/`undefined` 清除）；最终行高取左侧高度、右侧任务 lane 自然高度与 `minRowHeight` 的最大值，上方行高变化时布局保持可见锚点并修正 `scrollTop`；也可用 `setLeftRowHeight(id, px | null)` 显式覆盖。构造已完成首帧，订阅后应立即用 `grid.getFrame()` 渲染初始左栏。
- **展开收起与视图**：显式行用 `parentId` 组成树（父缺失按根行处理）；`setExpanded(id, expanded)`、`toggleExpanded(id)` 仅对含子行的可展开行生效（否则返回 `false`），`isExpanded`/`isExpandable` 查询，`collapsedIds` 可设初始折叠；折叠子树不再出现在 `frame.rows`。`view: 'project' | 'resource'` 分别按项目/资源行展示，同一任务可出现在多个资源行；自动派生项目行以 `task.projectId ?? task.id` 为行 id 与标签，派生行原样传回 `setRows` 仍保持任务归属；`setView`/`setRows`/`setResources` 切换后共享同一调度器并保留滚动位置。窗口尺寸变化时先改画布 backing store 与 `ctx` 变换，再调用 `setViewportSize({ width, height, headerHeight? })`。
- **时间轴交互**：`handleWheel` 及绑定事件中，Ctrl/⌘ + 滚轮以指针为锚缩放，Shift/横向滚动平移时间轴，纵向滚动行；还有 `setTimeRange`、`panByPx`、`panByMs`、`zoomAt` 等直接 API。
- **拖动与事件**：指针在任务条主体按下为 `move`，任务条足够宽时贴近首尾 6px 为 `resize-start`/`resize-end`，表头拖动平移时间轴。每次 `updateDrag(time)` 基于拖动开始基准调用 `scheduler.preview` 并发出 `dragpreview`；松手 `endDrag(true)` 仅在 `canCommit`、有实际变更且调度器版本未变时提交并发出 `commit`，结果见 `GanttDragEndResult`；`endDrag(false)`、Esc（配置 `keyTarget`）或 `cancelDrag()` 取消且不改基准。不可提交、提交抛错或预览过期时 `endDrag` 返回 `committed: false` 与 `message`，不发出 `commit`。无指针场景可直接调用 `beginDrag({ taskId, mode, originTime })`、`updateDrag`、`endDrag`；`selection`、`hover` 事件携带任务 id 或 `null`，`getRelatedTaskIds()` 返回所选任务的传递上下游。外部直接调用 `scheduler.commit` 后，对已有 `GanttGrid` 调用 `refresh()` 重读基准。
- **生命周期**：`destroy()` 解绑 `eventTarget`/`keyTarget` 的所有监听、取消尚未执行的帧与当前拖动、清空事件监听；销毁后变更方法不再生效，无最近帧时 `render()` 抛错。`GanttGrid` 不拥有宿主 DOM，左栏、画布及宿主的 `ResizeObserver`/定时器等需一并清理。

### 品牌色与自绘

```ts
import { GanttGrid, createGanttTheme } from 'infinitable/gantt'

const theme = createGanttTheme({
  primary: '#0f766e',
  onPrimary: '#ffffff',
  primarySoft: '#ccfbf1',
  hover: '#0d9488',
})
const grid = new GanttGrid({
  scheduler,
  ctx,
  theme,
  taskStyle: (task) =>
    task.id === 'a' ? { fill: '#f59e0b', progressFill: '#d97706', textColor: '#1f2937' } : null,
  paintTaskBar: ({ ctx, task, x, y, width, height, colors }) => {
    if (task.id !== 'a') return false // 返回 true 才完全接管；false/void 走默认绘制
    ctx.fillStyle = colors.fill
    ctx.fillRect(x, y, width, height)
    return true
  },
})
grid.setTheme({ primary: '#2563eb' }) // 合并到当前主题并请求重绘
```

`theme`/`setTheme` 覆盖 `GanttTheme` 语义 token：`primary`/`onPrimary`/`primarySoft`/`selected`/`hover`（任务与交互）、`background`/`panel`/`border`/`gridLine`/`text`/`mutedText`、`dependency`/`highlight`、`today`/`todayBackground`、`danger`/`dangerBackground`/`warning`/`warningBackground`、`deadline`、`milestone`、`ghost`/`preview`、`density`/`densityStrong`。`taskStyle(task, context)` 逐任务覆写 `fill`/`progressFill`/`textColor`/`borderColor`，`context.state` 为 `normal | selected | hovered | related | ghost | preview`。自绘钩子 `paintTaskBar`/`paintMilestone`/`paintDependency`/`paintTick` 收到默认坐标、裁剪宽度、解析颜色与主题，返回 `true` 完全接管该元素绘制，其余返回值继续默认绘制；命中几何保持不变。

## Playground 与量测

在 `playground/` 执行 `bun run dev`：

- `#/gantt`：项目/人员设备视图演示，左侧仅按 `frame` 挂载帧窗口行（虚拟 DOM），右侧 Canvas 与拖拽/冲突/选区反馈共用同一帧快照。
- `/gantt-bench.html?scenario=flat-100k&autorun=1`：独立量测页，本地默认 `flat-100k`；页面按钮或 URL 参数切换 `scenario=flat-1m`（100 万扁平任务）与 `scenario=dense-100k`（单行 10 万密集任务），`autorun=0` 仅加载不自动运行。另支持 `preview=0|1`、`chain=N`（上限 4096）、`frames=N`、`warmup=N`。
- **口径与适用范围**：固定种子、固定 90 天时间窗、固定“今天”、`hour` 排期精度、20% 依赖密度与固定视口。`firstScreenMs` 不含数据生成（`dataPrepMs` 单列），由调度器构造、`GanttGrid` 初始化（含右画布首帧）与左栏首帧/对齐读回组成；`firstPresentedMs` 另含到下一次 rAF。交互指标来自真实 rAF 连续流（`rafIntervalMs`、`interactionToFrameMs`、`applyCallMs`），不是定时器伪造帧率；`leftNodes` 只计帧窗口行节点（不含表头）；对齐/锚定缩放按页内容差自检（0.75px / 0.01px）；预览是单次冷启动 `scheduler.preview`（局部与连锁，不提交）；`heap` 仅在暴露 `performance.memory` 的 Chromium 可用，粒度粗且不强制 GC。报告只代表当前机器、浏览器与 DPR 下当次采样，不是跨机或竞品对比，也不构成性能保证。
