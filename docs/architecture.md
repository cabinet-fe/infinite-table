# infinitable 架构总览与 docs/ 阅读地图

## 这是什么仓库

**infinitable** 是面向大规模数据的框架无关 canvas 表格与甘特引擎。`ListTable`、`PivotGrid` 和 `SheetGrid` 通过 `EngineAssembly` 共享渲染宿主、主题、绘制器和插件生命周期；独立甘特引擎 `GanttGrid` 不实现该协议，直接消费原生 Canvas 上下文，经 `infinitable/gantt` 单独发布。表格按可视窗口创建场景节点，按失效范围重绘。

仓库采用 Bun workspaces。`packages/` 下的九个内部包通过唯一公开包 `infinitable` 发布。`apps/print-form-designer`（打印表单设计器）与 `apps/smart-table`（多维数据台 DataDesk）是独立的 React + Hono + Bun SQLite 应用。`playground` 提供示例和性能基准，`website` 提供 VitePress 文档站。

## docs/ 阅读地图（本篇即索引）

从 [十包分层全景](#十包分层全景) 查依赖方向，从 [关键链路速查表](#关键链路速查表) 跟踪调用过程。各领域设计与调研资料见 [docs/ 全目录索引](#docs-全目录索引)。

## 业务与技术架构鸟瞰

| 能力域 | 内容 | 深入 |
| --- | --- | --- |
| 表格渲染 | 四层 canvas（ground/body/media/sky）、虚拟滚动窗口、行带增量失效、Excel 式文本溢出走廊 | [render-engine.md](./render-engine.md) · [grid-kernel.md](./grid-kernel.md) · [list-table-engine.md](./list-table-engine.md) |
| 交互 | 选区与外部回写、行列拖拽、冻结与合并、键盘导航、填充柄、编辑器、触控惯性和两种滚动条模式 | [grid-kernel.md](./grid-kernel.md) · [list-table-engine.md](./list-table-engine.md) |
| 排序/筛选 | 宿主负责数据排序与筛选，并将结果交给表格展示 | [list-table-engine.md](./list-table-engine.md) |
| 公式引擎 | 解析（Pratt）/ 求值（宿主注入 resolver）/ 49 内置函数 / 依赖图增量失效（affectedBy 传递闭包 + 易失函数）/ 引用平移；自定义函数走实例函数集（多工作簿隔离），全局注册为兜底；#CYCLE! 由宿主护栏产出 | [formulas.md](./formulas.md) |
| 电子表格 | `Sheet` 模型、可撤销命令、`FormulaEngine` 工作簿重算与 `SheetGrid` 适配，XLSX / CSV 读写走独立 IO 入口 | [sheet.md](./sheet.md) |
| 透视表 | 行维度树 × 列维度树 × 度量交叉聚合（PivotModel 状态机）；树形行头跨行合并 + 图标折叠 + 维度/度量动态勾选 + 双击下钻 | [pivot-engine.md](./pivot-engine.md) |
| 甘特引擎 | 独立 `infinitable/gantt` 子路径：UTC 工作日历/班次/节假日/调休、FS 依赖间隔、资源冲突策略与原子预览/提交；`GanttGrid` 左栏 DOM + 右侧 Canvas 共享帧快照，不走 `EngineAssembly`/打印协议 | [gantt.md](./gantt.md) |
| 引擎装配协议 | `EngineAssembly` 定义公共装配接口，`EngineCapabilities` 声明可选能力，协议插件实现 `EnginePlugin` | [engine-assembly-protocol.md](./engine-assembly-protocol.md) |
| 插件 | chart（Chart.js 按需动态分包 + 离屏出图）、print（headless 分页 + iframe 打印）、watermark（overlay 槽位平铺水印） | [print.md](./print.md) · [engine-assembly-protocol.md](./engine-assembly-protocol.md) |

库采用 TypeScript 和 ESM，构建、检查和测试使用 Vite+ 与 Vitest。发布由 Changesets 和 GitHub Actions 完成，禁止本地 publish。

### 场景走读（心智模型）

交互示例见 [playground 架构页数据](../playground/src/app/architecture-data.ts)。

| 场景 | 数据流 |
| --- | --- |
| 首屏 | 定位可视窗口 → 为窗口内单元格创建场景节点 → 分层合成 |
| 滚动 | `ScrollManager` 更新偏移 → 增量维护窗口 → 提交行带失效 → 帧末绘制 |
| 编辑公式 | 模型回写 → 依赖图标记受影响的单元格 → `FormulaEngine` 重算 → 网格局部刷新 |
| 水印 | 插件注册 overlay 绘制器 → sky 层按视口绘制 → 卸载时注销 |
| 打印 | 获取 `GridReadView` → 无头分页 → 生成 HTML → 预览或打印 |

## 十包分层全景

图中箭头指向依赖方所使用的包，虚线表示纯类型依赖。`infinitable` 在构建时整合九个内部包。

```mermaid
graph TD
    subgraph publish["发布层"]
        infinitable["infinitable<br/>主入口 + ./sheet、./sheet/io、./pivot、./gantt"]
    end
    subgraph domain["领域与插件层"]
        sheet["@infinitable/sheet<br/>电子表格核心：模型/命令/IO/SheetGrid"]
        pivot["@infinitable/pivot<br/>透视表引擎 PivotGrid"]
        gantt["@infinitable/gantt<br/>独立甘特引擎：GanttScheduler / GanttGrid<br/>不实现 EngineAssembly，不依赖 render/grid/table"]
        plugins["@infinitable/plugins<br/>官方插件 chart/print/watermark"]
    end
    subgraph engineLayer["引擎层"]
        table["@infinitable/table<br/>ListTable 引擎：实现 EngineAssembly<br/>并承载表格领域面 TableEngine"]
        formulas["@infinitable/formulas<br/>公式引擎（独立侧包，零表格语义）"]
    end
    subgraph kernel["内核层"]
        grid["@infinitable/grid<br/>共享网格内核：ScrollManager/前缀和/虚拟窗口/<br/>选区/共享边/主题投影/浮动层"]
    end
    subgraph contract["契约层"]
        protocol["@infinitable/protocol<br/>引擎装配与网格值类型"]
    end
    subgraph renderLayer["渲染层"]
        render["@infinitable/render<br/>通用 canvas 渲染工具包：场景树/分层canvas/<br/>三档失效/federated 事件/帧调度"]
    end

    grid --> render
    grid -.-> protocol
    protocol -. "仅类型依赖" .-> render
    table --> grid
    table --> render
    table -.-> protocol
    formulas --> catkit["@cat-kit/core（peerDep，$n 精确计算）"]
    sheet --> table
    sheet --> grid
    sheet --> formulas
    sheet -.-> protocol
    sheet --> hucre["hucre（xlsx/csv IO 映射）"]
    pivot --> table
    pivot --> grid
    pivot -.-> protocol
    pivot --> catkit
    plugins -.-> render
    plugins -.-> grid
    plugins -.-> protocol
    plugins --> chartjs["chart.js（动态分包，按需加载）"]
    infinitable --> render
    infinitable --> grid
    infinitable -.-> protocol
    infinitable --> table
    infinitable --> formulas
    infinitable --> plugins
    infinitable --> sheet
    infinitable --> pivot
    infinitable --> gantt
    infinitable --> catkit
```

### 分层带（自上而下 = 依赖方向自上向下）

| 层带 | 含义 |
| --- | --- |
| 发布层 | `infinitable` 统一导出公开 API，`@cat-kit/core` 作为 peer 依赖由消费方安装 |
| 领域与插件层 | sheet 与 pivot 复用表格引擎；gantt 为独立引擎，不依赖表格渲染栈与插件协议 |
| 引擎层 | table 实现表格能力，formulas 提供独立的公式计算 |
| 内核层 | grid 共享滚动、虚拟窗口、几何、选区、主题与插件管理 |
| 契约层 | protocol 定义引擎装配、数据能力与插件契约 |
| 渲染层 | 通用 canvas 绘制：场景树 / 分层画布 / 脏区重绘，不含任何表格语义 |

### 依赖方向铁律

| # | 铁律 | 说明 |
| --- | --- | --- |
| 1 | **render 是最底层、零第三方依赖、零表格语义** | 上游只有各包对它的依赖；对上只暴露 RenderHost **窄接口**（`createLayer / submitInvalidation / requestFrame / measure / resize / destroy` 六方法），场景内容读写一律经 `LayerHandle.root` 场景树 API |
| 2 | **grid 依赖 render 和 protocol** | 场景绘制使用 render 的公开接口，网格值类型和装配契约来自 protocol |
| 3 | **protocol 纯类型零运行时** | 仅引用 render 的类型。网格值类型与装配契约在 protocol 定义，各包按需具名转出 |
| 4 | **formulas 与 grid/table/render 互不依赖** | 由宿主提供求值上下文。formulas 的精确计算与 pivot 的十进制聚合都依赖 `@cat-kit/core` |
| 5 | **sheet/pivot 经 TableEngine 使用表格能力** | 两者均通过 table 的公共入口构造 `ListTable`，通过 grid 的 `PluginHost` 各自管理插件 |
| 6 | **gantt 独立于表格渲染栈与装配协议** | `GanttGrid` 不依赖 render/grid/table/protocol，不实现 `EngineAssembly`，不参与共享 `engine` chunk 或插件/打印协议；直接消费宿主注入的 Canvas 2D 上下文 |
| 7 | **包间消费统一走公共入口** | 禁止深导入和 `export *`。内部包都提供 `.`，sheet 额外提供 `./io`。内部入口的 `dev` 条件指向源码，`types` 与 `import` 指向构建产物 |
| 8 | **infinitable 统一发布** | 内部包列在 `devDependencies`。发布包的 `.`、`./sheet`、`./sheet/io`、`./pivot`、`./gantt` 均只有 `types` 和 `import` 两个条件，产物中的内部依赖已打包或改写为相对路径；`./gantt` 不并入 `engine` chunk |

## 四层 canvas 与失效模型鸟瞰

一句话：**所有像素从 render 出去，所有变化用「失效声明」表达**——内容方写场景树、变更处提交三档失效（region 局部脏区 / band 视口行带 / full 整层），失效队列帧内合并、FrameScheduler 收敛为一帧一次 flush，各层按建层时参数化的消费策略 drain 出重绘计划，逐脏区 `clearRect + clip + paintTree` 重画后浏览器合成上屏。下游从不直接触发绘制。

table 在其上叠四层 canvas（自底向上 L0→L3），全部由 grid 的**唯一 ScrollManager 状态机**驱动（六路滚动输入——滚轮/触控/内建滚动条/原生容器/惯性/scrollToCell——收口到同一夹取/广播/失效链路）：

```mermaid
graph TD
    subgraph canvasStack["四层 canvas（DOM 叠放自底向上）"]
        sky["L3 sky · 交互浮层（构造期恒建）<br/>选区 / 填充柄 / resize 线 / 滚动条 / overlay painter<br/>消费策略 always-full：重绘便宜直接整层"]
        media["L2 media · 媒体层（惰性建）<br/>图片格 / 图表格位图（cell 级 MediaCache LRU 双预算）<br/>消费策略 regions：逐脏区补画"]
        body["L1 body · 内容层（构造期恒建）<br/>单元格背景 / 网格线边框 / 滚动窗口场景 / 表头容器<br/>消费策略 regions：逐脏区补画"]
        ground["L0 ground · 衬底层（惰性建，默认无内容）<br/>underlay painter 预留位（衬底水印等）<br/>消费策略 band-full-only：不因局部脏区重绘"]
    end
    SM["ScrollManager（grid）· 唯一滚动源<br/>写入口仅 scrollTo/scrollBy · 广播 (state, delta) · 边界变化自愈"] -- "onScroll → 增量维护可视窗口<br/>→ 按滚动方向分层提交 band 失效" --> canvasStack
    INV["三档失效：region / band / full<br/>帧内合并（region 扩边归一 · band 只吸收完全包含者 · 超 8 条升级 full · full 吸收一切）"] -- "帧末按各层策略 drain" --> canvasStack
```

要点速记：滚动产出 **band**、交互/图片加载产出 **region**、无可信 bounds 必须提交 **full**（禁止猜小块）；同一份失效提交给不同消费策略的层，重绘结果不同；失效档名与层名均为通用 canvas 词汇，不含表格语义。机制细节见 [render-engine.md](./render-engine.md)（失效队列/帧调度/场景树/DPR）与 [grid-kernel.md](./grid-kernel.md)（ScrollManager/前缀和/虚拟窗口/二分命中）。

## 引擎装配协议鸟瞰

[`EngineAssembly`](../packages/protocol/src/engine.ts) 定义渲染宿主、视口尺寸、主题、绘制器注册、插件管理与销毁接口。插件通过 `capabilities` 探测 `gridRead`（只读视图）、`gridData`（数据读取与变更订阅）和 `writableGridData`（可写模型）。

| 接入方 | 实现 | 可用能力 |
| --- | --- | --- |
| `ListTable` | 实现 `TableEngine` 和 `GridReadView`，`TableEngine` 在装配接口上增加表格操作 | `gridRead`、`gridData`、`writableGridData` |
| `PivotGrid` | 实现 `EngineAssembly`，`PivotModel` 提供聚合结果，内部表格负责展示 | `gridRead` |
| `SheetGrid` | 实现 `EngineAssembly`，将 `Sheet` 模型接入内部表格，同步编辑、选区与视图 | `gridRead`、`gridData`、`writableGridData` |

三者各自持有 `PluginHost`。`use()` 返回卸载函数，`unuse()` 可按实例或名称卸载。卸载时先执行 `mount` 返回的清理函数，再调用可选的 `unmount`。销毁时按注册逆序卸载。

`GanttGrid` 不属于上述三类装配：它不实现 `EngineAssembly`，不提供 `capabilities`/`use`/打印协议，而使用自己的帧事件、主题、拖动与销毁接口，不能套用表格引擎的插件与打印说明。详见 [gantt.md](./gantt.md)。

| 分类 | 挂载方式 | 示例 |
| --- | --- | --- |
| 协议插件 | `EnginePlugin.mount(engine)` 接收当前引擎的 `EngineAssembly` | watermark 通过 `registerPainter` 绘制，print 可从 `capabilities.gridRead` 取数 |
| 领域面插件 | 宿主将组合模块返回的能力传入特定引擎 | chart 的 `resolveCellChart` 传入 `ListTableOptions` |
| 注册表插件 | 在相应注册表登记实现 | `EditorRegistry`、`registerFormulaFunction` 与实例函数集 |

`registerPainter({ id, slot, order, paint })` 返回独立注销函数。每个槽位按 `id` 替换同名绘制器，按 `order` 升序绘制，同序按注册先后排列。

插件接入见 [装配协议](./engine-assembly-protocol.md) 和 [接口清单](./plugin-interface-map.md)。

## 关键链路速查表

一链一行，细节指向对应深度文档。最高频的滚动主循环配时序图：

```mermaid
sequenceDiagram
    participant In as 滚轮/触控/滚动条/键盘
    participant SM as ScrollManager（grid）
    participant LT as ListTable（table）
    participant H as RenderHost（render）
    In->>SM: scrollTo / scrollBy（唯一写入口，夹取到边界）
    SM-->>LT: 广播 (state, delta)（零位移静默）
    LT->>LT: updateSceneWindow 增量维护可视窗口<br/>（摘除滚出 / 存活平移 / 补建滚入）
    LT->>H: submitInvalidation('body', band)（冻结角不重绘）
    LT->>H: submitInvalidation('media', band)（媒体层跟随）
    LT->>LT: 图片窗口化加载调度 + 浮动对象帧级跟随<br/>+ onScrollFrame 帧级广播
    H->>H: 失效队列帧内合并 + 帧调度收敛（同帧多次只登记一次）
    H->>H: 各层按消费策略 drain → clearRect + clip + paintTree 脏区重画
```

| 链路 | 一句话走向 | 深入 |
| --- | --- | --- |
| 滚动主循环 | 六路输入 → ScrollManager 唯一滚动源（夹取/静默/缩容自愈）→ table `onScroll` 增量维护可视窗口（只补建滚入行列、摘除滚出）→ 按方向分层提交 band 失效（冻结角不重绘）→ render 单帧收敛重绘 → 图片窗口化加载调度 + 浮动对象帧级跟随 + `onScrollFrame` 帧级广播 | [grid-kernel.md](./grid-kernel.md) · [list-table-engine.md](./list-table-engine.md) |
| 失效主循环 | 变更处提交三档失效 → InvalidationQueue 帧内合并（region 双包围盒 union + 扩边 10px；band 只吸收完全包含者、超 8 条升级 full；full 吸收一切）→ FrameScheduler 同帧多次提交只登记一次 → 各层按消费策略 drain → `clearRect + clip + paintTree` 脏区重画 → 合成上屏 | [render-engine.md](./render-engine.md) |
| chart 出图 | 将 `createChartPlugin()` 返回的 `resolveCellChart` 传入表格构造选项 → 按格解析声明 → 缓存未命中时按需加载 Chart.js 并离屏出图 → 位图写入 `MediaCache`。同格图片优先 | [engine-assembly-protocol.md](./engine-assembly-protocol.md) · [list-table-engine.md](./list-table-engine.md) |
| 水印上屏 | `createWatermarkPlugin` → `use()` 或构造时传入 `plugins` → `registerPainter` 注册到 `overlay` 槽位 → sky 层按视口绘制 | [engine-assembly-protocol.md](./engine-assembly-protocol.md) |
| 公式求值 | 宿主经 FormulaResolver 注入读格驱动 `evaluate`（纯函数无状态）；依赖图 `DependencyGraph` 是静态引用反向索引：value 变更经 `affectedBy` 传递闭包标脏，易失函数（RAND/NOW 等）随任意变更重算，循环由宿主护栏报 `#CYCLE!`（本包只保留错误码枚举） | [formulas.md](./formulas.md) |
| sheet 命令 → 重算 | 命令式编辑通过 `executeCommand`（产出 Mutation 差量补丁，undo/redo 双向回放）→ `recalcAfterCommand` 提取变更格 → FormulaEngine.recalc 标脏（闭包 + 易失集）→ `evaluateDirty` 拓扑递归求值（memo 每格一次）→ 派生补丁经 applyPatch 应用并并入同一 undo 单元 → cell-change → 引擎局部刷新 | [sheet.md](./sheet.md) · [formulas.md](./formulas.md) |
| pivot 装配与折叠 | 维度/度量勾选或折叠 → PivotModel rebuild（行序列 + 列序列 + 聚合矩阵 + 合并区四族）→ 一次 `batchUpdate` 原地落地引擎几何（setRowCount/setColCount/setFrozenColCount/setFrozenRowCount/setColWidth/setMergeCells）→ 清空选区；图标折叠后按新结构重放组高亮 | [pivot-engine.md](./pivot-engine.md) |
| 打印取数 | 优先使用 `options.source`，缺省时读取挂载引擎的 `capabilities.gridRead`，两者均缺失时抛错。`buildDocumentHtml` 按配置分页并生成页面 HTML | [print.md](./print.md) · [engine-assembly-protocol.md](./engine-assembly-protocol.md) |
| 发布打包 | `bun run build` 构建五个入口。render、grid、table 共用 `engine` chunk，formulas 独立，`./gantt` 独立成包不并入 `engine` chunk，Chart.js 动态加载，`@cat-kit/core` 外部化。`build-types.mjs` 装配类型树，`bun run check:exports` 校验导出、甘特独立产物与跨入口类身份 | [infinitable-package.md](./infinitable-package.md) |

## 各包速查表

各包主入口均为包内 `src/index.ts`。

| 包 | 一句话职责 | 典型场景 | 主入口 | 深度文档 |
| --- | --- | --- | --- | --- |
| `@infinitable/render` | 通用 canvas 渲染工具包：场景树 + 分层 canvas + 三档失效 + federated 事件 + 帧调度，零表格语义零第三方依赖 | 滚动时只有新行带重绘；选区拖动只有 sky 层在动；导出复用同一棵场景树离屏重放 | `src/index.ts` | [render-engine.md](./render-engine.md) |
| `@infinitable/grid` | 共享网格内核：ScrollManager 唯一滚动源、行列前缀和/虚拟窗口/二分命中、滚动条几何（canvas/原生双档）、触控惯性、共享边、cell-range、选区状态、浮动对象层、主题投影 | 任意引擎里 Home 跳首、触控甩动惯性、拖格子扩选——行为一致因为滚的是同一台机器；纯函数可脱离引擎搭自研网格 | `src/index.ts` | [grid-kernel.md](./grid-kernel.md) |
| `@infinitable/protocol` | 纯类型契约 `EngineAssembly`、`EngineCapabilities`、`GridReadView`、`EnginePlugin` 和网格值类型 | 跨引擎复用插件、探测数据能力 | `src/index.ts` | [engine-assembly-protocol.md](./engine-assembly-protocol.md) |
| `@infinitable/table` | ListTable 表格引擎：装配协议首个实现 + 表格领域面 TableEngine；四层画布场景、溢出走廊、取值三形态、编辑链路、填充柄、表头装配、媒体管线 | 10 万行首屏秒开（虚拟窗口 + 拉取取值）；点格编辑回写模型联动公式 | `src/index.ts` | [list-table-engine.md](./list-table-engine.md) |
| `@infinitable/formulas` | 纯函数式公式计算内核：A1 地址 + Pratt 解析 + 求值 + 49 内置函数 + 双路径注册 + 依赖图 + 容错扫描 + 引用平移 | 单测直接断言公式文本；sheet 里输入公式依赖图标脏驱动增量重算；独立复用到报表公式字段 | `src/index.ts` | [formulas.md](./formulas.md) |
| `@infinitable/plugins` | 协议插件 print、watermark 与图表组合模块 chart | 水印跨引擎；打印无头取数；图表格滚动滚回直贴、chart.js 不进主产物 | `src/index.ts` | [engine-assembly-protocol.md](./engine-assembly-protocol.md) · [print.md](./print.md) |
| `@infinitable/pivot` | 透视表领域引擎 PivotGrid：行维度树 × 列维度树 × 度量交叉聚合（PivotModel 状态机），渲染/滚动/选区全部经 TableEngine 复用 table，对外实现 EngineAssembly | 区域→城市行树 × 年→月列树 × 求和交叉展示；折叠只看汇总；双击格下钻明细 | `src/index.ts` | [pivot-engine.md](./pivot-engine.md) |
| `@infinitable/gantt` | 独立甘特引擎：UTC 工作日历排期、FS 依赖间隔、资源冲突策略与原子预览/提交；GanttGrid 左 DOM + 右 Canvas 共享帧，框架无关 | 项目/资源甘特计划、拖拽改期、冲突提示与自绘；不实现 EngineAssembly，不并入主入口 | `src/index.ts` | [gantt.md](./gantt.md) |
| `@infinitable/sheet` | 电子表格核心：sheet 模型/命令（可 undo）/IO（xlsx·csv 经 hucre）/SheetGrid 适配；FormulaEngine 组合 formulas 做图簿联动重算编排 | 改 A1 引用格一帧联动；插列公式引用自动平移；两工作簿同名自定义函数互不串扰 | `src/index.ts`、`src/io.ts` | [sheet.md](./sheet.md) |
| `infinitable` | 唯一 npm 发布包，主入口显式导出 render、grid、protocol、table、formulas、plugins 的公共 API | 电子表格、文件读写、透视表和甘特分别从 `./sheet`、`./sheet/io`、`./pivot`、`./gantt` 导入 | `src/index.ts`、`src/sheet.ts`、`src/sheet-io.ts`、`src/pivot.ts`、`src/gantt.ts` | [infinitable-package.md](./infinitable-package.md) |

## docs/ 全目录索引

### 新人入门路径（建议按序）

| 文档 | 一句话说明 | 建议读者 |
| --- | --- | --- |
| [architecture.md](./architecture.md)（本篇） | 全局鸟瞰与 docs/ 阅读地图：十包分层、四层画布与失效、装配协议、关键链路、全索引 | 所有人，第一站 |

### 按域深入（每域一篇，口径与代码逐标识符核对）

| 文档 | 一句话说明 | 建议读者 |
| --- | --- | --- |
| [render-engine.md](./render-engine.md) | 渲染工具包：三档失效与合并语义、各层消费策略、帧调度、场景树/命中、federated 事件、DPR 跟随、RenderHost 窄接口 | 所有想理解「像素从哪来」的人 |
| [grid-kernel.md](./grid-kernel.md) | 共享网格内核：ScrollManager 唯一滚动源、前缀和/虚拟窗口/二分命中、滚动条几何与原生档、触控惯性、共享边、cell-range/选区、浮动层、主题投影 | 引擎层开发、自研网格宿主 |
| [engine-assembly-protocol.md](./engine-assembly-protocol.md) | 装配协议：EngineAssembly 逐成员解剖、GridReadView、插件三分类判据、水印/print/chart/pivot 接入 | 写插件者、接入新引擎者 |
| [list-table-engine.md](./list-table-engine.md) | ListTable 引擎：装配生命周期、取值三形态、溢出走廊、填充柄、表头装配、编辑链路、交互、媒体管线、TableEngine 领域面 | 表格功能开发主力文档 |
| [formulas.md](./formulas.md) | 公式引擎：管线（文本→token→AST→值）、错误码体系、依赖图标脏闭包、49 内置函数、自定义函数双路径、宿主接线 | 公式/sheet 开发 |
| [sheet.md](./sheet.md) | 电子表格核心：命令驱动模型与重算、FormulaEngine 图簿联动、SheetGrid 协议面适配、xlsx IO 与 hucre 红线 | sheet/下游 ultra-ui 开发 |
| [pivot-engine.md](./pivot-engine.md) | 透视表引擎：PivotModel rebuild 管线与合并区四族、PivotGrid 装配/树格自绘/点击路由/EngineAssembly 装配、折叠与下钻交互 | 透视表开发 |
| [gantt.md](./gantt.md) | 独立甘特引擎：UTC 毫秒半开区间、日/小时/分钟精度、工作日历与交集、连续/中断、FS 依赖间隔、资源冲突策略、预览/提交失败、GanttGrid 帧快照/左栏 DOM/拖动/主题自绘与量测口径 | 甘特接入与调度开发 |
| [print.md](./print.md) | 打印插件：headless 分层、fitpage/fixrows 分页语义、PDF 导出契约（puppeteer recipe）、静默打印扩展点 | 打印/导出场景消费者 |
| [infinitable-package.md](./infinitable-package.md) | 发布包：入口与子路径解剖、共享 engine chunk 打包策略、类型树装配、check:exports 9 条守卫、发版流程 | 发版维护者、公共面把关者 |

### 红线与验收

| 文档 | 一句话说明 | 建议读者 |
| --- | --- | --- |
| [plugin-interface-map.md](./plugin-interface-map.md) | 插件化接口面验收红线：插件包零引擎内部 API，构造/实例方法/事件/主题/编辑器五分区映射表 | 写插件、扩公共面、做 review 的人——改导出面前必读 |

### 历史与调研（设计依据与来龙去脉）

| 文档 | 一句话说明 | 建议读者 |
| --- | --- | --- |
| [overflow-rendering-research.md](./overflow-rendering-research.md) | Luckysheet/Univer/x-spreadsheet 溢出实现调研 + Excel/WPS 桌面口径终判——现溢出走廊的设计依据 | 改溢出/文本渲染行为前 |
| [univer-research.md](./univer-research.md) | univer/ureport2 调研：插件机制、打印骨架、浮动图变换——print/watermark/浮动层取舍依据 | 改插件体系/打印链路前 |

## 周边文档导览

| 位置 | 是什么 | 何时用 |
| --- | --- | --- |
| [agent-docs](../agent-docs/index.md) | 面向 Agent 的 API 文档 | 按导出名定位用法，核对[公开面清单](../agent-docs/apis/exports.md) |
| [website](../website/index.md) | VitePress 指南、API 参考与交互示例 | 在根目录运行 `bun run docs:dev`、`bun run docs:build` 或 `bun run docs:preview` |
| [playground](../playground/package.json) | React 示例、架构页与 `bench.html` 性能基准 | 根目录运行 `bun run --filter @infinitable/playground dev`，浏览器冒烟用 `node playground/scripts/smoke.mjs`（依赖全局 `playwright-cli`） |
| [打印表单设计器](../apps/print-form-designer/package.json) | `SheetGrid` 驱动的表单设计、数据绑定与打印 | 查设计器如何连接数据源与打印插件 |
| [多维数据台](../apps/smart-table/DESIGN.md) | `ListTable` 和 `PivotGrid` 驱动的数据应用 | 查数据模型、派生视图、权限与分享 |

构建和验证命令见 [仓库 README](../README.md) 与 [根脚本](../package.json)。

## 如何贡献文档

新增包级文档使用 `docs/<域名>.md`（kebab-case）。开头说明职责和代码入口，附 `返回 [architecture.md](./architecture.md)` 链接。在「按域深入」表中添加链接并同步相关文档的互链。

按需说明分层、关键机制、示例、测试入口和边界。简短契约可参考 [print.md](./print.md)，详细机制可参考 [render-engine.md](./render-engine.md)。

- **示例必须核对公开导出面**：每个标识符逐一对照对应包 `src/index.ts` 显式导出（发布包对照 `packages/infinitable/src/*.ts` 与 `agent-docs/apis/exports.md`），**禁止发明 API**、禁止把 `@internal` 成员与未导出符号写进示例。
- **命令必须与实文核对**：引用 `package.json` scripts、README、CI 实文（如 `cd playground && bun run dev`、根 `bun run docs:dev`），不凭记忆写命令。
- **事实口径以代码为准**：包依赖、导出面、行为语义与 package.json / 源码漂移时，先核对再落笔；agent 索引文档（`.agents/docs/`）与 playground 架构页是辅助事实源，冲突以代码实文为准。
- 相对链接一律 `./xxx.md`（跨目录用 `../`）；口径变更（改名、迁包、能力边界变化）时同步更新本篇与相关深度文档，不留说谎链接。
