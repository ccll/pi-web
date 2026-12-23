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

- [x] 3.1 `components/ProgressPanel.tsx`：环形进度、按计划顺序的任务列表、展开/标题栏/圆球三态；标题区（无展开箭头）切换展开/标题栏，最右侧进度环按钮一键进圆球，圆球为 30px 圆圈（与面板上/右边相切）包裹同一 14px 进度环且点击恢复原状态并记住浏览器偏好
- [x] 3.2 `app/progress-panel.css`：主题 token、桌面右上停靠列（与消息列留 20px 空隙）与自适应宽度换行、移动端悬浮、30px 相切圆球、降噪
- [x] 3.3 `ChatWindow`：桌面停靠在消息区右侧同层列、移动端右上角停靠区在 toast 上方，面板 chat 不渲染
- [x] 3.4 `MessageView` 的 `update_progress` 工具卡显示计划顺序任务而非 JSON
- [x] 3.5 `lib/progress-copy.ts` 五种语言；`components/ProgressPanel.test.mjs`、`components/ChatWindow.progress-panel.test.mjs` 与工具卡测试全绿

## 4. 文档与门禁

- [x] 4.1 `docs/agents/progress-panel.md` 与 `AGENTS.md` fork 条目
- [x] 4.2 17 条 `VERIFY` 逐条跑通
- [x] 4.3 17 条反证见证物（破坏一处 → 目标红 → 还原复绿）写入 `evidence/`
- [x] 4.4 `openspec` 账本 `--check` 退出 0，`fork/verify-scenarios.sh progress-panel` 全绿
- [x] 4.5 `tsc --noEmit`、`npm run lint` 通过；`npm test` 除既有基线失败（`a project .npmrc cannot send the web password to the registry it names`）外全绿
- [x] 4.6 真实页面验证：fixture 会话里 `update_progress` 工具卡与进度条目渲染面板；桌面右上停靠列不覆盖消息、与输入区列居中对齐且随列宽缩小换行，移动端保持悬浮且宽度为半屏；标题区点击在展开/标题栏间切换，最右侧进度环按钮一键进入圆球，30px 圆球与面板上/右边相切且内部 14px 进度环与标题栏进度环尺寸位置一致（桌面与移动端），无展开箭头与缩放图标，消息与面板间距 20px，圆球恢复最小化前状态并持久化；全部完成与清空状态正确

## 5. 激活率与运行时提醒

- [x] 5.1 `lib/progress-extension.ts`：重写 description/guidelines（3+ 动作或数分钟阈值；跳过琐碎/问答；首次调用前建表并标当前 `in_progress`；可先列已知步骤再修订；完成即标、禁止批量）；`lib/progress.ts` 增加任务表块与提醒/压缩文案 helper
- [x] 5.2 `lib/progress-extension.ts` 运行时提醒：`tool_result` 计数（顶层非 `update_progress`）达 8 次时追加 `<progress-reminder>`（无表催建、有未完成表回显完整任务表），成功 `update_progress` 与 `agent_start` 重置，全完成不提醒，保留 `structuredContent`；`session_compact`/`context` 压缩后一次性注入当前完整任务表，`session_compact_failed` 清标记；`createProgressExtension({ reminders: false })` 关闭提醒
- [x] 5.3 `lib/rpc-manager.ts`：普通会话传入 `reminders: !isSideChat`，侧聊仍注册工具但不提醒
- [x] 5.4 测试：`lib/progress-extension.test.mjs` 新指引与禁用提醒/压缩失败单元测试；`lib/progress-extension.integration.test.mjs` 无表 8 次提醒、陈旧表 8 次回显完整列表与更新重置、压缩成功/下一次请求注入（不写入 transcript）
- [x] 5.5 文档与 OpenSpec：`docs/agents/progress-panel.md`、spec 场景 SCN-PROGRESS-018–022、design.md 与 proposal.md
- [x] 5.6 门禁：22 条 `VERIFY` 逐条通过并生成 SCN-018–022 见证物（5 条反证），`ledger.py --check` 退出 0，`fork/verify-scenarios.sh progress-panel` 全绿；`tsc --noEmit`、`npm run lint` 全绿；全量 `npm test` 4464 项，仅 3 项与 main 基线相同的环境失败（`lib/plugin-updates.test.mjs` 的 npm registry 用例、fish 下 `lib/terminal-manager.test.mjs` 2 项），其余 4454 通过
- [x] 5.7 真实会话验证（dev server + 默认模型）：多步建 Node 项目任务在首个 `write` 前建立进度表并在步骤切换更新到全部完成；10 个文件逐个 `read` 的单目标调查任务在首个 `read` 前建表并在读取阶段更新（第 8 次 read 触发一次陈旧提醒后正常更新）；12 条独立 `echo` 机械任务未建表，第 8 次 bash 结果里出现一次 `No progress list yet` 提醒；侧聊不提醒由 `reminders: false` 单测覆盖；合并回 main
