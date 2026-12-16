# Tasks

## 1. 环境与改动

- [x] 1.1 在 worktree 安装依赖（`npm ci --include=dev`），并确认基线 `node_modules/.bin/tsc --noEmit` 通过
- [x] 1.2 在 `components/SessionTree.tsx` 撤掉左侧状态槽，恢复标题对齐；右列改为等待输入 > 未读（非运行中）> 归属，运行行保留 `sr-only` 的运行标签
- [x] 1.3 在 `app/sidebar.css` 删除左列状态样式，为运行行添加 `::after` 循环高光与 `prefers-reduced-motion` 静态底，排除改名/确认行
- [x] 1.4 更新 `docs/agents/session-sidebar.md` 的 recent 行说明、对齐段落与 rows 规则，使文档与新行为一致
- [x] 1.5 更新 `components/SessionTree.test.mjs`：恢复无状态槽断言，新增高光循环、reduced-motion、优先级、归属保留、hover 保留高光与 accent 归属测试

## 2. 验证与见证物

- [x] 2.1 类型、lint 与全量 node 测试通过：`node_modules/.bin/tsc --noEmit`、`npm run lint`、全量 `node --experimental-strip-types --test`（`npm test` 包装器在本机有一例既有环境失败，`main` 同样复现）
- [x] 2.2 逐条执行 `specs/session-sidebar/spec.md` 的 9 条 VERIFY 单点命令，全部通过
- [x] 2.3 真实 UI 验证（暗色主题 + reduced-motion）：运行行循环高光、右列项目名/时间、标题 x=20、等待输入琥珀点、hover 保留高光、reduced-motion 静态底
- [x] 2.4 为 9 条 SCN 补齐 witness/evidence，`ledger.py --change sidebar-running-wash --check` 退出 0 且 `--judgments` 无残余风险条目；`openspec validate sidebar-running-wash --strict` 通过

## Workflow follow-up

- 验证通过后在 worktree 内 squash 成单个 commit，fast-forward 合并回 `main` 并清理 worktree 与分支。
