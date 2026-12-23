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
