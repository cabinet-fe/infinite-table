---
'infinitable': minor
---

新增无头 / SSR 注入缝：`ListTable` 与渲染宿主对 `window` / `document` 的依赖都改为可注入的缺省值，无 DOM 环境可构造并出图

- `ListTableOptions.doc`：最小文档源 `CanvasDocSource`，层画布与测量画布经它创建；缺省回落 `globalThis.document`。
- `ListTableOptions.pointerEventHost`：滚动条拖拽、行列 resize 等画布外指针会话的事件宿主，缺省 `window`；无 `window` 的环境不挂接续，画布内的会话不受影响。
- `ListTableOptions.openCellLink`：单元格链接的默认打开实现，缺省 `window.open`。
- `ListTableOptions.resolveDevicePixelRatio`：dpr 读取源，构造与 resize 时经它读取；缺省 `window.devicePixelRatio`，无 `window` 回落 `1`。显式注入的 `hostOptions.dpr` 仍最优先。
- `RenderHostOptions.resolveEnvironmentDpr`：渲染宿主的环境 dpr 读取源，构造初值与运行期 DPR 跟随都经它取值。
- `createWatermarkPlugin` 新增可选第二参数（`WatermarkPluginOptions`），可注入离屏画布工厂 `canvasFactory`。

缺省行为不变。无 DOM 环境下显式 `createCanvas` 的缺省实现改为抛出明确错误，不再是 `ReferenceError`。新增转出类型 `CanvasDocSource` / `CanvasFactory` / `WatermarkPluginOptions`。
