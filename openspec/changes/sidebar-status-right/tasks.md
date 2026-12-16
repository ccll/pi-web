# Tasks

## 1. 环境与改动

- [x] 1.1 在 worktree 安装依赖（`npm ci --include=dev`），确认基线可构建
- [x] 1.2 在 `components/SessionTree.tsx` 恢复运行 spinner、未读蓝点、等待输入琥珀点，并把状态节点追加到右列归属之后；移除循环高光与 `sr-only` 替代标签
- [x] 1.3 在 `app/sidebar.css` 删除高光关键帧/规则与 reduced-motion 静态底，新增右列最右端 `.session-tree-status` 槽及 accent 规则，恢复运行行 hover/focus 保留右列的例外
- [x] 1.4 更新 `docs/agents/session-sidebar.md` 的 recent 行、accent 归属、右列结构与右列贴边描述
- [x] 1.5 更新 `components/SessionTree.test.mjs`：覆盖右列归属 + 最右状态槽、几何/对齐 CSS、优先级、未读/等待输入/运行形象、hover/focus 与改名/删除确认无状态

## 2. 验证与见证物

- [x] 2.1 类型、lint 与全量 node 测试通过：`node_modules/.bin/tsc --noEmit`、`npm run lint`、全量 `node --experimental-strip-types --test`
- [x] 2.2 逐条执行 `specs/session-sidebar/spec.md` 的 10 条 VERIFY 单点命令，全部通过
- [x] 2.3 真实 UI 验证（暗色主题 + reduced-motion）：spinner/未读圆点/等待输入点位于右列最右端，项目名/时间保留，标题 x=20，hover 保留运行状态，reduced-motion 停止 spinner
- [x] 2.4 为 10 条 SCN 补齐 witness/evidence，`ledger.py --change sidebar-status-right --check` 退出 0 且 `--judgments` 无残余风险条目；`openspec validate sidebar-status-right --strict` 通过
- [x] 2.5 在 worktree 内 squash 为单个 commit，fast-forward 合并回 `main`，并只部署到 4082 测试实例（4080 保持不动）

## Workflow follow-up

- 合并后清理 worktree 与分支；4082 部署完成后等待用户测试反馈。
