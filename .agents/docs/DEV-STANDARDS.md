# 开发规范

## 命名

- 包名：`@infinitable/<name>`；目录 `packages/<name>`（render、grid、table、formulas、plugins、sheet、pivot、infinitable）
- 文件 kebab-case；类型/类 PascalCase；变量/函数 camelCase
- 测试文件 `*.test.ts`，统一放包内 `tests/` 目录（与 `src/` 平级、子目录结构镜像），禁止与源码混放

## 目录与代码结构

- 每个包 `src/index.ts` 为唯一公共入口，公共 API 从此处显式导出（禁止 `export *` 全量转售依赖——旧代码 `src/vrender.ts` 的教训）
- `packages/grid` 与 `packages/table` 禁止 import 任何 `@visactor/*`；渲染一律走 `@infinitable/render` 的窄接口
- 通用工具优先取 `@cat-kit/core`（原 `packages/utils` 空壳包已删，表格域专用工具出现时再议落地处）

## 代码风格

- 格式化与 lint：vite-plus 内置 oxfmt + oxlint，配置在仓库根
- TypeScript：新包 strict；注释与文档用中文

## 测试

- vitest（`bun run test` = `vp test run`，一律吃 workspace 源码不吃 dist）；单测放包内 `tests/` 目录，测试专用辅助（fake/stub）放 `tests/testing/`
- 测试环境默认 node（根配置统一声明）；需要 DOM 的测试文件在文件头加 `// @vitest-environment happy-dom`（happy-dom 比 jsdom 快，禁止改回全量 DOM 默认）
- 增量：`bun run test:changed`（按 git 改动映射受影响包；根级文件回退全量；纯文档改动跳过）
- 任务收尾：`bun run lint` 全过 + `bun run test:changed` 绿即可；全量 `bun run test` 不在收尾跑，留给发版前（`bun run release` 本地跑全量回归含性能基准；release.yml 发布链跑除性能基准外的测试）
- 性能基准回归并入统一测试入口：`playground/src/bench/headless.test.ts`（浏览器入口仍是 `bench.html`），未达标即测试失败，性能回归不许进 main
- 渲染相关行为用浏览器冒烟验证：`node playground/scripts/smoke.mjs`（构建 + preview + 页内断言，依赖全局 playwright-cli）
- 类型检查走 `bun run check`（vp check：oxfmt + oxlint + tsgolint 三合一）；`tsc -b` 仅在 build 链产出 d.ts

## 内部库检索

- 写代码或查阅内部库 API（`@veltra/*`、`@cat-kit/*`、`@meta/*`）前，用 docs-search 技能检索，禁止凭训练数据猜测

## 明确禁止

- cooking `spec.md` 缺少可被 `spec-files.mjs parse` 通过的「影响文件」章节
- 引入任何 `@visactor/vrender*` / `@visactor/vutils` 等旧引擎依赖（新代码零 vrender）
- `export *` 转售依赖包公共 API
