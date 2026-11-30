---
title: RenderHost 渲染引擎
description: infinitable 自研 canvas 渲染引擎：createRenderHost 创建宿主（四层 canvas ground/body/media/sky）、SceneNode 场景树、三档失效 Invalidation（region/band/full）与层失效消费策略 LayerConsumption、LayerHandle 层句柄、federated 事件系统与 DPR 跟随；dashedLine/roundRectPath 命令式路径助手（手动虚线分段与 arc 拼圆角矩形，窄 ctx 接口）。ListTable 经 RenderHost 窄接口提交渲染。
aliases: [RenderHost, 渲染引擎, SceneNode, 场景树, canvas 引擎]
keywords: [createRenderHost, RenderHostOptions, RenderHost, SceneNode, SceneEvent, LayerHandle, LayerKind, LayerOpts, LayerConsumption, Invalidation, submitInvalidation, requestFrame, measure, ground, body, media, sky, pickable, getGlobalBounds, dashedLine, roundRectPath, DashPattern, 虚线, 圆角矩形, 分层 canvas, 失效, 脏区]
---

# RenderHost 渲染引擎

`infinitable`（render 层）导出自研 canvas 渲染引擎：`createRenderHost` 是 `RenderHost` 窄接口的唯一实现入口（四层 canvas 按 ground→body→media→sky 自底向上叠放、帧调度收敛、DPR 跟随），`SceneNode` 是场景树节点（paint 绘制 + federated 事件冒泡），`LayerHandle` 是单层操作入口（三档失效 `Invalidation`：region/band/full，各层消费策略经建层参数 `LayerOpts.consumption` 注入）。`ListTable` 内部经该引擎提交渲染；宿主注入自建场景（水印 painter、自绘 overlay）或测试离屏渲染时直接使用本层 API。

## 快速上手

```ts
import { createRenderHost, SceneNode } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#stage')!
container.style.position = 'relative' // 各层 canvas 以绝对定位叠放

const host = createRenderHost({
  width: 800,
  height: 600,
  container, // 缺省为离屏模式（测试/预渲染，不上屏）
})

// 建层（同 kind 重复调用幂等返回同一句柄）
const layer = host.createLayer({ kind: 'body' })

// 场景树挂内容
class RectNode extends SceneNode {
  override paint(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#2e6adb'
    ctx.fillRect(0, 0, this.width, this.height)
  }
}
const rect = new RectNode({ x: 40, y: 40, width: 120, height: 60 })
layer.root.appendChild(rect)

// 提交失效（下一帧收敛重绘）
layer.invalidate({ type: 'region', region: { x: 40, y: 40, width: 120, height: 60 } })
// => 画布上出现蓝色矩形

host.destroy() // 取消挂起帧、解绑事件、从容器移除各层 canvas
```

## API 签名

```ts
export interface Region {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

/** 四层 canvas 的层标识，自底向上 ground → body → media → sky */
export type LayerKind = 'ground' | 'body' | 'media' | 'sky'

export interface LayerOpts {
  kind: LayerKind
  /** 该层失效消费策略（缺省 'regions'，语义见 LayerConsumption） */
  consumption?: LayerConsumption
}

/**
 * 层失效消费策略（建层时经 LayerOpts.consumption 注入，帧末按该策略把失效队列收敛为重绘计划）：
 * - 'band-full-only'：仅响应 band/full 档，region 档被忽略（背景类内容不因局部脏区重绘）
 * - 'regions'：band 与 region 档逐脏区增量补画
 * - 'always-full'：响应一切失效但整层重画（重绘便宜的内容层）
 */
export type LayerConsumption = 'band-full-only' | 'regions' | 'always-full'

/**
 * 三档失效：
 * - region：局部矩形脏区（可带旧包围盒，用于内容移动/缩放后的双包围盒重绘）
 * - band：条带脏区（视口全宽的一条横带，滚动窗口滑动的典型产物）
 * - full：整层重绘（无可靠 bounds 时必须用 full，禁止猜小块）
 */
export type Invalidation =
  | { type: 'region'; region: Region; prevRegion?: Region }
  | { type: 'band'; region: Region }
  | { type: 'full' }

/** 帧任务：在下一个渲染帧执行一次 */
export type FrameTask = () => void

/** 引擎使用的 2D 上下文最小子集（结构化类型，真实 CanvasRenderingContext2D 天然满足） */
export interface RenderContext {
  fillStyle: string | CanvasGradient | CanvasPattern
  strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  font: string
  shadowColor?: string
  shadowBlur?: number
  save(): void
  restore(): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  translate(x: number, y: number): void
  rotate?(rad: number): void
  beginPath(): void
  rect(x: number, y: number, width: number, height: number): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void
  arc(
    x: number, y: number, radius: number,
    startAngle: number, endAngle: number, counterclockwise?: boolean,
  ): void
  closePath(): void
  stroke(): void
  fill(): void
  clip(): void
  clearRect(x: number, y: number, width: number, height: number): void
  fillRect(x: number, y: number, width: number, height: number): void
  fillText(text: string, x: number, y: number): void
  drawImage(image: RenderImageSource, dx: number, dy: number): void
  drawImage(image: RenderImageSource, dx: number, dy: number, dw: number, dh: number): void
  drawImage(
    image: RenderImageSource,
    sx: number, sy: number, sw: number, sh: number,
    dx: number, dy: number, dw: number, dh: number,
  ): void
  measureText(text: string): {
    width: number
    actualBoundingBoxAscent?: number
    actualBoundingBoxDescent?: number
  }
}

/** drawImage 接受的位图源 */
export type RenderImageSource = RenderCanvas | CanvasImageSource

/** 引擎使用的 canvas 最小子集 */
export interface RenderCanvas {
  width: number
  height: number
  getContext(contextId: '2d'): RenderContext | null
}

/** 层句柄：持层方对单层 canvas 的全部操作入口 */
export interface LayerHandle {
  readonly kind: LayerKind
  /** 该层场景树根节点（尺寸与层一致） */
  readonly root: SceneNode
  /** 该层画布（上屏模式下即容器中的 canvas 元素） */
  readonly canvasElement: RenderCanvas
  /** 调整层尺寸并整层失效 */
  setSize(width: number, height: number, dpr?: number): void
  /** 对本层声明三档失效 */
  invalidate(inv: Invalidation): void
}

/** 渲染宿主窄接口 */
export interface RenderHost {
  createLayer(opts: LayerOpts): LayerHandle
  submitInvalidation(kind: LayerKind, inv: Invalidation): void
  requestFrame(task: FrameTask): void
  measure(text: string, font: string): Size
  resize(width: number, height: number, dpr?: number): void
  destroy(): void
}

export interface RenderHostOptions {
  width: number
  height: number
  /** 设备像素比（缺省取运行环境 window.devicePixelRatio，无 window 环境回落 1） */
  dpr?: number
  /** 环境 dpr 读取源（0.4.0 起）：构造初值与运行期 DPR 跟随都经它取值；缺省 window.devicePixelRatio（无 window 回落 1），无 window 环境注入固定值驱动像素相关路径 */
  resolveEnvironmentDpr?: () => number
  /** 上屏容器：各层 canvas 以绝对定位叠放进去；缺省为离屏模式 */
  container?: HTMLElement
  /** 事件源：提供后启用事件系统（缺省取 container） */
  eventsTarget?: EventTargetLike
  /** canvas 工厂（缺省 document.createElement('canvas')，测试可注入假画布；无 DOM 环境必须注入） */
  createCanvas?: CanvasFactory
  /** 帧调度（缺省 rAF，测试可注入同步执行） */
  scheduleFrame?: FrameScheduleFn
  cancelFrame?: FrameCancelFn
  /** 文本测量覆盖（缺省用测量画布） */
  measureText?: (text: string, font: string) => Size
}

/** 创建渲染宿主（RenderHost 窄接口的唯一实现入口） */
export function createRenderHost(options: RenderHostOptions): RenderHost

export interface SceneNodeInit {
  x?: number
  y?: number
  width?: number
  height?: number
  /** 缺省 true */
  visible?: boolean
  /** 缺省 true；false 时命中测试穿透本节点（子节点仍可被命中） */
  pickable?: boolean
}

export type SceneEventListener = (event: SceneEvent) => void

export class SceneNode {
  x: number
  y: number
  width: number
  height: number
  visible: boolean
  pickable: boolean
  parent: SceneNode | null
  readonly children: SceneNode[]
  constructor(init?: SceneNodeInit)
  appendChild(child: SceneNode): void
  removeChild(child: SceneNode): void
  removeFromParent(): void
  /** 批量摘除子节点：predicate 命中的全部摘除，O(children) 单趟，相对顺序不变 */
  removeChildren(predicate: (child: SceneNode) => boolean): SceneNode[]
  /** 全局（层）坐标下的包围盒 */
  getGlobalBounds(): Region
  /** 绘制内容覆盖的局部包围盒（脏区剔除判定用；缺省即自身包围盒） */
  paintedBounds(): Region
  /** 绘制自身内容（ctx 已平移到本节点局部原点）；子类覆盖 */
  paint(ctx: RenderContext): void
  on(type: SceneEventType, listener: SceneEventListener): () => void
  off(type: SceneEventType, listener: SceneEventListener): void
  handleEvent(event: SceneEvent): void
}

export type SceneEventType =
  | 'pointerdown'
  | 'pointermove'
  | 'pointerup'
  | 'keydown'
  | 'keyup'
  | 'contextmenu'
  | 'touchstart'
  | 'touchmove'
  | 'touchend'
  | 'touchcancel'

export interface SceneEvent {
  readonly type: SceneEventType
  /** 命中节点；键盘事件不命中，为 null */
  readonly target: SceneNode | null
  /** 层坐标（CSS 像素）；键盘事件为 0 */
  readonly x: number
  readonly y: number
  readonly deltaX: number
  readonly deltaY: number
  readonly key: string | undefined
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  /** 指针按键（0 主键 / 1 中键 / 2 次键）；键盘/触摸为 undefined（按主键处理） */
  readonly button?: number
  /** 原始 DOM 事件（最小结构，类型 DomEventLike 未导出；需要时调 preventDefault?.()） */
  readonly originalEvent: DomEventLike
}

// ---- 命令式路径助手（不经场景树、直接在 2D 上下文铺路径；@infinitable/render 包
// 公共面与 infinitable 主入口均可导入。纯函数零 DOM，不含表格语义）----

/** 虚线图案（段长 + 间隔，px）：RenderContext 无 setLineDash，按图案手动分段铺路径 */
export interface DashPattern {
  /** 实线段长（px） */
  dash: number
  /** 间隔长（px） */
  gap: number
}

/** 虚线铺设的最小路径接口（结构化子类型：RenderContext 及宿主窄上下文天然满足） */
export interface DashLineContext {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
}

/** 圆角矩形路径构造的最小路径接口 */
export interface RoundRectPathContext {
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void
  closePath(): void
}

/**
 * 手动虚线段：从 (x1,y1) 到 (x2,y2) 按 pattern 推进（水平/垂直/斜线通用，沿单位向量
 * 按 dash+gap 步进）。每段 moveTo 起点 + lineTo 段尾；末段不足一个完整段时夹取到线段
 * 终点；零长度线不产生任何调用。本函数只铺路径：beginPath / 描边样式 / stroke 由调用方编排。
 */
export function dashedLine(
  ctx: DashLineContext,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  pattern: DashPattern,
): void

/**
 * 圆角矩形路径：用 arc 拼四角（RenderContext 无 roundRect）。自带 beginPath 与 closePath
 * 构造一条闭合路径（顺时针：四边直线 + 四角 90° 圆弧），调用方随后 fill 或 stroke；
 * radius 超出半宽/半高时夹取到较短半边（退化为胶囊形）。
 */
export function roundRectPath(
  ctx: RoundRectPathContext,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void
```

## 参数说明

`RenderHostOptions`：

| 参数 | 类型 | 默认 | 必填 | 约束 |
| --- | --- | --- | :---: | --- |
| `width` / `height` | `number` | — | 是 | 视口尺寸（CSS 像素） |
| `dpr` | `number` | 环境值 | 否 | 无 window 环境（headless/离屏）回落 1；运行期 DPR 变化（浏览器缩放/跨屏）宿主自动跟随：以新 dpr 重设全部已建层物理尺寸并整层重绘，实例不重建 |
| `container` | `HTMLElement` | 离屏 | 否 | 各层 canvas 绝对定位叠放（DOM 按 LAYER_ORDER 声明 z 序插入，惰性建层叠放不变）；容器须 position 非 static |
| `eventsTarget` | 结构类型（未导出，`EventTargetLike`：`addEventListener` / `removeEventListener`，可选 `getBoundingClientRect`；真实 `HTMLElement` 天然满足） | `container` | 否 | 提供后启用 federated 事件系统（缺省取 `container`；两者皆缺则不建事件系统） |
| `createCanvas` | `() => RenderCanvas` | DOM canvas | 否 | 测试注入假画布 |
| `scheduleFrame`/`cancelFrame` | 帧调度函数 | rAF | 否 | 测试注入同步执行 |
| `measureText` | `(text, font) => Size` | 测量画布 | 否 | 文本测量覆盖 |

`SceneNodeInit`：全部可选；`pickable: false` 的节点命中穿透（子节点仍可命中）。

`LayerOpts`：`consumption` 缺省 `'regions'`（band 与 region 档逐脏区增量补画）；`'band-full-only'` 仅响应 band/full 档、忽略 region 档（背景类内容层）；`'always-full'` 响应一切失效但整层重画（重绘便宜的内容层）。消费策略随首次建层注入并固定，同 kind 幂等建层时后传的 `consumption` 被忽略。

`Invalidation` 三档选择规则：有可靠脏区用 `region`（带 `prevRegion` 覆盖移动前后双包围盒）；滚动窗口滑动产生的条带用 `band`；无可靠 bounds 必须 `full`（禁止猜小块）。

`dashedLine` / `roundRectPath` 参数全部必填（无默认值）；`ctx` 是窄接口（结构化子类型）：传引擎 `RenderContext`、原生 `CanvasRenderingContext2D` 或只声明用到的成员的宿主自备对象均可，测试可注入录制调用的假上下文按调用序列断言。`dashedLine` 的 `pattern` 约束：`dash`/`gap` 取正数，步进 = `dash + gap`；`roundRectPath` 的 `radius` 超 `min(width, height) / 2` 时夹取到较短半边。

## 方法与事件

`createRenderHost(options): RenderHost`：

- `createLayer(opts)` — 同 kind 重复调用幂等返回同一句柄，消费策略经 `opts.consumption` 随首次建层注入（缺省 `'regions'`）；层集合变化使事件系统层根缓存失效。
- `submitInvalidation(kind, inv)` — 等价 `createLayer({ kind }).invalidate(inv)`；同帧内多次失效经 Set 去重，下一帧收敛一次重绘（帧末各层按 ground→body→media→sky 顺序消费重绘计划，上屏模式由浏览器合成）。
- `requestFrame(task)` — 同一任务在同一帧内只执行一次。
- `measure(text, font): Size` — 文本测量（CSS 像素）；height 取 actualBoundingBox 之和。
- `resize(width, height, dpr?)` — 原地重设已建层尺寸（含 CSS 尺寸）并整层失效。
- `destroy()` — 幂等；取消挂起帧、解绑事件、从容器移除各层 canvas。

`SceneNode`：

- 绘制序：父节点 `paint` 后按 `children` 顺序绘制子节点；节点坐标为父坐标系局部坐标，层坐标 = 累加祖先偏移。
- `paintedBounds()` — 绘制超出自身几何的节点（如向邻格溢出的文本格）覆盖此方法把溢出段并入，防脏区剔除漏画。
- `on(type, listener)` / `off` — 订阅 / 退订场景事件（`on` 返回退订函数）；事件经 EventSystem 命中后从命中节点沿 parent 链逐级 `handleEvent` 冒泡到层根（0.4.0 起 `SceneEvent` 没有 `stopPropagation`，冒泡不可中断），未命中与键盘事件从最顶层场景根开始派发。
- `removeChildren(predicate)` — 单趟 O(children) 批量摘除，返回被摘除节点（parent 已置空）。

`SceneEvent` 事件类型集：`pointerdown`/`pointermove`/`pointerup`/`keydown`/`keyup`/`contextmenu`/`touchstart`/`touchmove`/`touchend`/`touchcancel`（0.4.0 起不派发 `click`/`dblclick`/`wheel`）；`x`/`y` 为层坐标，`deltaX`/`deltaY`/`key`/`shiftKey`/`ctrlKey`/`metaKey`/`button` 取自原始 DOM 事件（缺省 `0` / `false` / `undefined`），`originalEvent.preventDefault?.()` 阻止浏览器默认行为。

## 典型示例

### 离屏渲染（无 DOM 上屏，测试/预渲染）

```ts
import { createRenderHost, SceneNode, type RenderContext } from 'infinitable'

const host = createRenderHost({ width: 200, height: 100, dpr: 1 }) // 无 container：离屏
const layer = host.createLayer({ kind: 'body' })

class TextNode extends SceneNode {
  // paint 只收引擎窄上下文 RenderContext（子类覆盖不得声明更窄的结构类型，否则类型不兼容）
  override paint(ctx: RenderContext): void {
    ctx.fillStyle = '#1f2329'
    ctx.font = '12px sans-serif'
    ctx.fillText('离屏渲染', 8, 20)
  }
}
layer.root.appendChild(new TextNode({ width: 200, height: 100 }))
host.submitInvalidation('body', { type: 'full' })
// canvasElement 可经 layer.canvasElement 取走位图做断言或上传
```

### 场景事件（指针按下命中节点）

```ts
import { createRenderHost, SceneNode } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#stage')!
container.style.position = 'relative'
const host = createRenderHost({ width: 400, height: 300, container })
const layer = host.createLayer({ kind: 'body' })

const card = new SceneNode({ x: 20, y: 20, width: 100, height: 50 })
layer.root.appendChild(card)

const off = card.on('pointerdown', (event) => {
  console.log('按下了卡片', event.x, event.y, event.button) // x/y 为层坐标；button 0 主键
  event.originalEvent.preventDefault?.() // 需要时阻止浏览器默认行为
})
// off() 退订
```

### 同帧多次失效收敛

```ts
import { createRenderHost } from 'infinitable'

const host = createRenderHost({ width: 800, height: 600, container: document.querySelector<HTMLElement>('#stage')! })
const layer = host.createLayer({ kind: 'body' })

// 同帧提交三段 region 失效 + 一次 full：full 覆盖一切，帧末只整层重绘一次
layer.invalidate({ type: 'region', region: { x: 0, y: 0, width: 10, height: 10 } })
layer.invalidate({ type: 'region', region: { x: 20, y: 0, width: 10, height: 10 } })
layer.invalidate({ type: 'band', region: { x: 0, y: 100, width: 800, height: 32 } })
layer.invalidate({ type: 'full' })
```

### 路径助手（虚线参考线 + 圆角矩形，overlay 自绘）

```ts
import { dashedLine, roundRectPath, type DashPattern } from '@infinitable/render'
import { createRenderHost, SceneNode } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#stage')!
container.style.position = 'relative'
const host = createRenderHost({ width: 400, height: 200, container })
const layer = host.createLayer({ kind: 'sky' })

class GuideNode extends SceneNode {
  override paint(ctx: CanvasRenderingContext2D): void {
    // 虚线参考线：dashedLine 只铺路径，beginPath / 描边样式 / stroke 由调用方编排
    ctx.beginPath()
    ctx.strokeStyle = '#f5556a'
    ctx.lineWidth = 1
    const pattern: DashPattern = { dash: 4, gap: 3 }
    dashedLine(ctx, 10, 20, 390, 20, pattern) // 每段 moveTo 起点 + lineTo 段尾
    ctx.stroke() // => 20px 高处一条 dash 4 / gap 3 的红色水平虚线

    // 圆角矩形：roundRectPath 自带 beginPath/closePath 构造闭合路径，随后 fill 或 stroke
    roundRectPath(ctx, 20, 40, 120, 32, 8)
    ctx.fillStyle = 'rgba(46, 106, 219, 0.12)'
    ctx.fill() // => 8px 圆角的半透明蓝底圆角矩形
  }
}
layer.root.appendChild(new GuideNode({ width: 400, height: 200 }))
host.submitInvalidation('sky', { type: 'full' })
```

## 注意事项

> [!WARNING]
> - 本引擎是「失效驱动 + 场景树」模型，不是保留模式图形库也不是 SVG DOM：`paint` 在每次重绘帧调用，节点内不要持有跨帧可变绘制状态。
> - 无可靠脏区时必须用 `{ type: 'full' }`，禁止猜小块导致残影。
> - 容器不传即离屏模式：canvas 不挂 DOM、无事件系统（`eventsTarget` 缺省取 container）。
> - `SceneNode.paint` 的 ctx 已平移到本节点局部原点（且已按 dpr 缩放），坐标计算用格内局部坐标即可。
> - 运行期 DPR 变化宿主自动跟随（window resize + matchMedia resolution 双通道，读取源为 `resolveEnvironmentDpr`，0.4.0 起可注入）；显式 `resize(w, h, dpr)` 传 dpr 才更新内部 dpr。
> - 无 DOM 环境（0.4.0 起）：不注入 `createCanvas` 时缺省实现读 `globalThis.document`，无 DOM 抛出明确错误（不再是 `ReferenceError`）——离屏/无头场景注入 `createCanvas` 工厂或表格侧 `ListTableOptions.doc` 文档源。
> - `ListTable` 的整层绘制器经 `table.registerPainter({ id, slot, order, paint })` 注册（0.4.0 起，返回注销函数），不直接操作 host 建层。
> - `dashedLine`/`roundRectPath` 从 `@infinitable/render` 包公共面与 `infinitable` 主入口均可导入（本轮起主入口已转出）。
> - 引擎 `RenderContext` 没有 `setLineDash` 与 `roundRect`：虚线与圆角矩形一律用 `dashedLine`/`roundRectPath` 铺路径，本引擎上下文上不存在这两个 canvas 原生成员。

## 常见问题

### 画布内容空白/只有一层有内容

原因：离屏模式（未传 `container`）或容器 position 为 static（绝对定位 canvas 叠到容器外）。修复：传入定位容器。

```ts
import { createRenderHost } from 'infinitable'

const container = document.querySelector<HTMLDivElement>('#stage')!
container.style.position = 'relative' // 修复：绝对定位的层 canvas 以容器为包含块
const host = createRenderHost({ width: 800, height: 600, container })
```

### 高分屏（Retina）上画面模糊

原因：显式传了 `dpr: 1` 覆盖了环境值。修复：不传 dpr（缺省取 `window.devicePixelRatio`），或传真实设备像素比。

```ts
import { createRenderHost } from 'infinitable'

const host = createRenderHost({
  width: 800,
  height: 600,
  container: document.querySelector<HTMLElement>('#stage')!,
  // dpr: window.devicePixelRatio  // 需要锁定时显式传；缺省即环境值
})
```
