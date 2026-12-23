# Tasks

## 1. 数据模型与工具

- [x] 1.1 `lib/progress.ts`：类型、校验/归一化、解析、活跃分支读取、计数与计划顺序、预览与结果文案
- [x] 1.2 `lib/progress-extension.ts`：隐藏扩展注册 `update_progress`，写入 `pi-web:progress` 条目
- [x] 1.3 `lib/rpc-manager.ts` 普通会话/side chat 加载扩展；`SESSION_TOOL_NAMES` 保留工具
- [x] 1.4 `lib/progress-extension.test.mjs`、`lib/progress.test.mjs` 全绿

## 2. 会话状态与路由

- [x] 2.1 wrapper 监听 `entry_appended` 发 `progress_update`，`get_state` 返回 `progress`
- [x] 2.2 快照与上下文路由把 `context.progress` 从活跃分支重建（side chat 只看自己的条目）
- [x] 2.3 `hooks/useAgentSession.ts` 维护 `progress` state，接住事件、状态读与 context 读
- [x] 2.4 `lib/progress-extension.integration.test.mjs`、`app/api/sessions/progress-route.test.mjs` 全绿

## 3. 原生面板与工具卡

- [x] 3.1 `components/ProgressPanel.tsx`：环形进度、按计划顺序的任务列表、收起展开、完成态、本地偏好
- [x] 3.2 `app/progress-panel.css`：主题 token、右上停靠、内部滚动、手机与降噪
- [x] 3.3 `ChatWindow` 右上角停靠区：面板在 toast 上方，面板 chat 不渲染
- [x] 3.4 `MessageView` 的 `update_progress` 工具卡显示计划顺序任务而非 JSON
- [x] 3.5 `lib/progress-copy.ts` 五种语言；`components/ProgressPanel.test.mjs` 与工具卡测试全绿

## 4. 文档与门禁

- [x] 4.1 `docs/agents/progress-panel.md` 与 `AGENTS.md` fork 条目
- [x] 4.2 14 条 `VERIFY` 逐条跑通
- [x] 4.3 14 条反证见证物（破坏一处 → 目标红 → 还原复绿）写入 `evidence/`
- [x] 4.4 `openspec` 账本 `--check` 退出 0，`fork/verify-scenarios.sh progress-panel` 全绿
- [x] 4.5 `tsc --noEmit`、`npm run lint` 通过；`npm test` 除既有基线失败（`a project .npmrc cannot send the web password to the registry it names`）外全绿
- [x] 4.6 真实页面验证：fixture 会话里 `update_progress` 工具卡与进度条目渲染面板，展开自然顺序/计数正确，收起并记住偏好，全部完成与清空状态正确，手机 zh-CN 宽度可读且位于输入框上方
