# Tasks

## 1. 绑定 VERIFY 并确认当前实现全绿

- [x] 1.1 `npm ci --include=dev` 装好依赖（本 worktree 原本没有 `node_modules`，fish 会话的 `NODE_ENV` 会让默认 `npm ci` 只装生产依赖）
- [x] 1.2 13 条 `VERIFY` 命令逐条执行，全部通过
- [x] 1.3 `openspec validate git-history-panel --strict` 通过

## 2. 逐条反证并落见证物

- [x] 2.1 SCN-GIT-HISTORY-001 解析丢掉父提交
- [x] 2.2 SCN-GIT-HISTORY-002 忽略 `skip`
- [x] 2.3 SCN-GIT-HISTORY-003 关掉两处允许根校验（只关一处不够，见下）
- [x] 2.4 SCN-GIT-HISTORY-004 丢掉改名前的旧名
- [x] 2.5 SCN-GIT-HISTORY-005 忽略 `message=1`
- [x] 2.6 SCN-GIT-HISTORY-006 跳过哈希校验
- [x] 2.7 SCN-GIT-HISTORY-007 入边判定写死 false
- [x] 2.8 SCN-GIT-HISTORY-008 认领改成最高泳道
- [x] 2.9 SCN-GIT-HISTORY-009 丢弃跨页状态
- [x] 2.10 SCN-GIT-HISTORY-010 去掉整页列数归一化
- [x] 2.11 SCN-GIT-HISTORY-011 提交 diff 改读工作区
- [x] 2.12 SCN-GIT-HISTORY-012 分离头指针用字面量 HEAD
- [x] 2.13 SCN-GIT-HISTORY-013 去掉 `--first-parent`

每条都满足：目标测试红、还原后复绿，红只多出断言同一行为的测试。第一次做 2.3 时只关掉词法校验，测试仍绿，因为 `requireGitCwd` 还有一处规范化校验兜底，这是实测发现，已写进 design.md。

## 3. 门禁转绿

- [x] 3.1 `ledger.py --change git-history-panel --check` 退出 0（13/13 proven）
- [x] 3.2 `--judgments` 没有残余风险条目
- [x] 3.3 提交 openspec 产物到 fork 的 `main`

## 4. 接进同步循环

- [x] 4.1 `fork/verify-scenarios.sh`：抽出所有 `VERIFY` 行逐个执行，任何一条红退出 1
- [ ] 4.2 在同步流程里，merge 上游之后、部署之前调用它（等 `fork-sync` 落地后接上）
