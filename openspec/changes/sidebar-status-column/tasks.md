# Tasks

## 1. 环境与规格门禁

- [x] 1.1 在 worktree 安装依赖（`npm ci --include=dev`），并确认基线 `node_modules/.bin/tsc --noEmit` 通过
- [x] 1.2 运行 `openspec validate sidebar-status-column --strict` 通过，并按 openspec-checks 的 `ledger.py --change sidebar-status-column` 记录初始三态表（脚本不存在时在回复里说明）

## 2. 状态左列与归属右列

- [x] 2.1 在 `components/SessionTree.tsx` 拆出状态节点与左侧状态槽：按等待输入 > 运行中 > 未读只选一个状态，作为 `.session-tree-main` 首子项渲染进始终存在的 12px 槽，保持状态标签在链接的 accessible name 内；改名与删除确认分支不渲染状态槽。更新/新增测试，验证 `node --experimental-strip-types --test --test-name-pattern "one status fills the left slot: awaiting over running over unread" components/SessionTree.test.mjs`、`node --experimental-strip-types --test --test-name-pattern "rename and delete-confirm rows show no status indicator" components/SessionTree.test.mjs` 通过（对应 SCN-SIDEBAR-006、SCN-SIDEBAR-005）
- [x] 2.2 在 `components/SessionTree.tsx` 把右列 `meta` 改成纯归属列：pinned、recent 渲染项目名，group、archive 渲染时间，移除 `metaState`/`metaTitle` 单选分支，tooltip 保持含项目名。更新旧断言并新增测试，验证 `node --experimental-strip-types --test --test-name-pattern "a recent row keeps its project name under every status" components/SessionTree.test.mjs`、`node --experimental-strip-types --test --test-name-pattern "a pinned row keeps its project name under every status" components/SessionTree.test.mjs`、`node --experimental-strip-types --test --test-name-pattern "a group row keeps its time while running" components/SessionTree.test.mjs` 通过（对应 SCN-SIDEBAR-001/002/003）
- [x] 2.3 在 `app/sidebar.css` 实现左侧几何：行左内边距 5px、状态槽 12px、槽与标题间距 3px，标题仍从 20px 文本列起排，状态图标在槽内居中且桌面与手机布局一致。扩展现有对齐测试并新增测试，验证 `node --experimental-strip-types --test --test-name-pattern "a status sits in the chevron column and the title keeps the text column" components/SessionTree.test.mjs` 通过（对应 SCN-SIDEBAR-004）
- [x] 2.4 在 `app/sidebar.css` 把运行中 accent 移到左侧状态类，项目名/时间保持 `--text-dim`；删除 `.session-tree-meta.is-running` 与运行行 hover/focus 保留 meta 的例外（含 `@supports` 的 `focus-within` 回退），保留手机布局规则。更新/新增测试，验证 `node --experimental-strip-types --test --test-name-pattern "the running accent belongs to the spinner, not the context label" components/SessionTree.test.mjs`、`node --experimental-strip-types --test --test-name-pattern "hover and focus hide the right column and keep the status" components/SessionTree.test.mjs` 通过（对应 SCN-SIDEBAR-007/008）
- [x] 2.5 更新 `docs/agents/session-sidebar.md` 的 recent 行说明、rows 规则与两条对齐线段落，使其描述左侧状态槽与右侧纯归属列；验证 `node --experimental-strip-types --test lib/agent-docs.test.mjs` 通过

## 3. 全局验证与见证物

- [x] 3.1 类型、lint 与完整测试门禁：`node_modules/.bin/tsc --noEmit`、`npm run lint` 通过；全量 node `--test` 4357 条通过（`npm test` 包装器在本机因注入 `npm_config_registry` 有 1 例既有失败，`main` 同样复现）
- [x] 3.2 逐条执行 `specs/session-sidebar/spec.md` 的 8 条 VERIFY 单点命令，全部通过
- [x] 3.3 真实 UI 验证：用 `npm run dev`（30141）检查 pinned、recent、group、archive 在桌面与手机宽度下的默认、hover、focus 与选中态，确认状态在左列、项目名/时间始终在右列、标题对齐且 accent 不染项目名
- [x] 3.4 按 openspec-checks 为 8 条 SCN 补齐 witness/evidence，`ledger.py --change sidebar-status-column --check` 退出 0 且 `--judgments` 无残余风险条目；`openspec validate sidebar-status-column --strict` 通过

## Workflow follow-up

- 验证通过后按 fork 纪律在 worktree 内 rebase `main`、squash 成单个最终 commit（`fix(sidebar): ...`），再 fast-forward 合并回 `main` 并清理 worktree 与分支。
- 合并后按 OpenSpec 流程归档该 change。
