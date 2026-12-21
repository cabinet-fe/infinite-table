/** 无头测试辅助：记录调用的 Canvas 2D 上下文与可统计监听器的事件目标 */

export interface FakeTextCall {
  text: string
  x: number
  y: number
  fillStyle: string
  font: string
  maxWidth?: number
}

export interface FakeRectCall {
  x: number
  y: number
  width: number
  height: number
  fillStyle: string
  globalAlpha: number
}

export interface FakeFillCall {
  fillStyle: string
  /** 最近一次 moveTo 的纵坐标，用于区分不同行的填充 */
  moveToY: number | null
  globalAlpha: number
}

export interface FakeCanvas {
  ctx: CanvasRenderingContext2D
  texts: FakeTextCall[]
  rects: FakeRectCall[]
  fills: string[]
  fillCalls: FakeFillCall[]
  strokes: string[]
  ops: string[]
}

interface FakeState {
  fillStyle: string
  strokeStyle: string
  lineWidth: number
  globalAlpha: number
  font: string
  textAlign: string
  textBaseline: string
  lineDash: number[]
}

export function createFakeCanvas(): FakeCanvas {
  const texts: FakeTextCall[] = []
  const rects: FakeRectCall[] = []
  const fills: string[] = []
  const fillCalls: FakeFillCall[] = []
  const strokes: string[] = []
  const ops: string[] = []
  const stack: FakeState[] = []
  let lastMoveToY: number | null = null
  let state: FakeState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineDash: [],
  }
  const target: Record<string, unknown> = {
    get fillStyle() {
      return state.fillStyle
    },
    set fillStyle(value: unknown) {
      state.fillStyle = String(value)
    },
    get strokeStyle() {
      return state.strokeStyle
    },
    set strokeStyle(value: unknown) {
      state.strokeStyle = String(value)
    },
    get lineWidth() {
      return state.lineWidth
    },
    set lineWidth(value: unknown) {
      state.lineWidth = Number(value)
    },
    get globalAlpha() {
      return state.globalAlpha
    },
    set globalAlpha(value: unknown) {
      state.globalAlpha = Number(value)
    },
    get font() {
      return state.font
    },
    set font(value: unknown) {
      state.font = String(value)
    },
    get textAlign() {
      return state.textAlign
    },
    set textAlign(value: unknown) {
      state.textAlign = String(value)
    },
    get textBaseline() {
      return state.textBaseline
    },
    set textBaseline(value: unknown) {
      state.textBaseline = String(value)
    },
    save() {
      stack.push({ ...state, lineDash: [...state.lineDash] })
      ops.push('save')
    },
    restore() {
      const previous = stack.pop()
      if (previous) state = previous
      ops.push('restore')
    },
    clearRect(x: number, y: number, width: number, height: number) {
      ops.push(`clearRect:${x},${y},${width},${height}`)
    },
    fillRect(x: number, y: number, width: number, height: number) {
      rects.push({
        x,
        y,
        width,
        height,
        fillStyle: state.fillStyle,
        globalAlpha: state.globalAlpha,
      })
      ops.push('fillRect')
    },
    strokeRect(x: number, y: number, width: number, height: number) {
      ops.push(`strokeRect:${x},${y},${width},${height}`)
      strokes.push(state.strokeStyle)
    },
    beginPath() {
      lastMoveToY = null
      ops.push('beginPath')
    },
    closePath() {
      ops.push('closePath')
    },
    moveTo(x: number, y: number) {
      lastMoveToY = y
      ops.push(`moveTo:${x},${y}`)
    },
    lineTo(x: number, y: number) {
      ops.push(`lineTo:${x},${y}`)
    },
    quadraticCurveTo() {
      ops.push('quadraticCurveTo')
    },
    rect(x: number, y: number, width: number, height: number) {
      ops.push(`rect:${x},${y},${width},${height}`)
    },
    clip() {
      ops.push('clip')
    },
    fill() {
      fills.push(state.fillStyle)
      fillCalls.push({
        fillStyle: state.fillStyle,
        moveToY: lastMoveToY,
        globalAlpha: state.globalAlpha,
      })
      ops.push(`fill:${state.fillStyle}`)
    },
    stroke() {
      strokes.push(state.strokeStyle)
      ops.push(`stroke:${state.strokeStyle}`)
    },
    arc() {
      ops.push('arc')
    },
    setLineDash(segments: number[]) {
      state.lineDash = [...segments]
    },
    measureText(text: string) {
      return { width: String(text).length * 7 }
    },
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      texts.push({
        text: String(text),
        x,
        y,
        fillStyle: state.fillStyle,
        font: state.font,
        maxWidth,
      })
      ops.push(`fillText:${String(text)}`)
    },
  }
  return {
    ctx: target as unknown as CanvasRenderingContext2D,
    texts,
    rects,
    fills,
    fillCalls,
    strokes,
    ops,
  }
}

type Listener = (event: Event) => void

/** 可统计监听器数量的 EventTarget 替身，供生命周期与事件绑定测试 */
export class FakeEventTarget {
  private readonly listeners = new Map<string, Set<Listener>>()
  readonly style: { cursor: string } = { cursor: '' }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (!listener) return
    const fn: Listener =
      typeof listener === 'function'
        ? (listener as Listener)
        : (event) => listener.handleEvent(event)
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(fn)
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (!listener) return
    const set = this.listeners.get(type)
    if (!set) return
    const fn: Listener =
      typeof listener === 'function'
        ? (listener as Listener)
        : (event) => listener.handleEvent(event)
    set.delete(fn)
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0
  }

  totalListeners(): number {
    let total = 0
    for (const set of this.listeners.values()) total += set.size
    return total
  }

  dispatch(type: string, properties: Record<string, unknown> = {}): Event {
    const event = new Event(type, { cancelable: true })
    for (const [key, value] of Object.entries(properties)) {
      Object.defineProperty(event, key, { value, configurable: true })
    }
    const set = this.listeners.get(type)
    if (set) {
      for (const listener of Array.from(set)) listener(event)
    }
    return event
  }

  asEventTarget(): EventTarget {
    return this as unknown as EventTarget
  }
}
