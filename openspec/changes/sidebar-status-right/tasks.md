# Tasks

## 1. 环境与改动

- [x] 1.1 在 worktree 安装依赖（`npm ci --include=dev`），确认基线可构建
- [x] 1.2 在 `components/SessionTree.tsx` 恢复运行 spinner、未读蓝点、等待输入琥珀点，把状态槽移到行末并排在操作之后；链接/按钮内保留 `sr-only` 标签，可见槽 `aria-hidden="true"`；右列 `.session-tree-meta` 只保留归属
- [x] 1.3 在 `app/sidebar.css` 让 `.session-tree-status` 作为行末独立槽（`margin-left: 5px`、右对齐），移除 `.session-tree-meta` 的 gap 与运行行 hover/focus 保留右列的例外，保留 `.is-running` accent 与 reduced-motion 规则
- [x] 1.4 更新 `docs/agents/session-sidebar.md`：recent 行、右列归属、状态槽在操作之后、sr-only 标签、hover/focus 只隐藏归属、行最右项贴边
- [x] 1.5 更新 `components/SessionTree.test.mjs`：DOM 顺序（含选中行 `项目名 ⋯ spinner`）、右列归属 + 行末状态槽、优先级、三种状态形象、hover/focus 不隐藏状态、accent 归属与改名/删除确认无状态
- [x] 1.6 悬停/聚焦时恢复运行行保留右列归属（运行行无归档快捷按钮，避免项目名消失却无按钮替换），并补 CSS/文档/测试

## 2. 验证与见证物

- [x] 2.1 类型、lint 与全量 node 测试通过：`node_modules/.bin/tsc --noEmit`、`npm run lint`、全量 `node --experimental-strip-types --test`
- [x] 2.2 逐条执行 `specs/session-sidebar/spec.md` 的 10 条 VERIFY 单点命令，全部通过
- [x] 2.3 真实 UI 验证（暗色主题）：选中运行行顺序为 `项目名 ⋯ spinner`（spinner 在 ⋯ 右侧贴行最右端），悬停运行行保留 `项目名 ⋯ spinner`，悬停非运行行显示 `操作 状态`，未读/等待输入同样在操作之后，标题 x=20
- [x] 2.4 为 10 条 SCN 更新 witness/evidence，`ledger.py --change sidebar-status-right --check` 退出 0 且 `--judgments` 无残余风险条目；`openspec validate sidebar-status-right --strict` 通过
- [x] 2.5 在 worktree 内 squash 为单个 commit，fast-forward 合并回 `main`
- [x] 2.6 将修复同步部署到 4082 与 4080（4080 空闲后切换）

## Workflow follow-up

- 合并后清理 worktree 与分支；4082 部署完成后等待用户测试反馈。
