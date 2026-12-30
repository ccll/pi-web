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
- [x] 4.6 真实页面验证：fixture 会话里 `update_progress` 工具卡与进度条目渲染面板；桌面右上停靠列不覆盖消息、与输入区列居中对齐且随列宽缩小换行，移动端保持悬浮且宽度为半屏；标题区点击在展开/标题栏间切换，最右侧进度环按钮一键进入圆球，38px 圆球与面板上/右边相切且内部 21px 进度环与标题栏进度环尺寸位置一致（桌面与移动端），无展开箭头与缩放图标，消息与面板间距 20px，圆球恢复最小化前状态并持久化；全部完成与清空状态正确

## 5. 激活率与运行时提醒

- [x] 5.1 `lib/progress-extension.ts`：重写 description/guidelines（3+ 动作或数分钟阈值；跳过琐碎/问答；首次调用前建表并标当前 `in_progress`；可先列已知步骤再修订；完成即标、禁止批量）；`lib/progress.ts` 增加任务表块与提醒/压缩文案 helper
- [x] 5.2 `lib/progress-extension.ts` 运行时提醒：`tool_result` 计数（顶层非 `update_progress`）达 8 次时追加 `<progress-reminder>`（无表催建、有未完成表回显完整任务表），成功 `update_progress` 与 `agent_start` 重置，全完成不提醒，保留 `structuredContent`；`session_compact`/`context` 压缩后一次性注入当前完整任务表，`session_compact_failed` 清标记；`createProgressExtension({ reminders: false })` 关闭提醒
- [x] 5.3 `lib/rpc-manager.ts`：普通会话传入 `reminders: !isSideChat`，侧聊仍注册工具但不提醒
- [x] 5.4 测试：`lib/progress-extension.test.mjs` 新指引与禁用提醒/压缩失败单元测试；`lib/progress-extension.integration.test.mjs` 无表 8 次提醒、陈旧表 8 次回显完整列表与更新重置、压缩成功/下一次请求注入（不写入 transcript）
- [x] 5.5 文档与 OpenSpec：`docs/agents/progress-panel.md`、spec 场景 SCN-PROGRESS-018–022、design.md 与 proposal.md
- [x] 5.6 门禁：22 条 `VERIFY` 逐条通过并生成 SCN-018–022 见证物（5 条反证），`ledger.py --check` 退出 0，`fork/verify-scenarios.sh progress-panel` 全绿；`tsc --noEmit`、`npm run lint` 全绿；全量 `npm test` 4464 项，仅 3 项与 main 基线相同的环境失败（`lib/plugin-updates.test.mjs` 的 npm registry 用例、fish 下 `lib/terminal-manager.test.mjs` 2 项），其余 4454 通过
- [x] 5.7 真实会话验证（dev server + 默认模型）：多步建 Node 项目任务在首个 `write` 前建立进度表并在步骤切换更新到全部完成；10 个文件逐个 `read` 的单目标调查任务在首个 `read` 前建表并在读取阶段更新（第 8 次 read 触发一次陈旧提醒后正常更新）；12 条独立 `echo` 机械任务未建表，第 8 次 bash 结果里出现一次 `No progress list yet` 提醒；侧聊不提醒由 `reminders: false` 单测覆盖；合并回 main

## 6. 圆环当前任务份额、呼吸兜底与 1.5 倍放大

- [x] 6.1 `components/ProgressPanel.tsx`：圆环按精确比例绘制已完成实心弧与从完成弧末端开始的进行中合计弧（`stroke-dashoffset`，零份额不绘制）；`PROGRESS_RING_MIN_ACTIVE_SHARE = 0.1` 以下改为整环呼吸；进度条同步已完成填充与进行中呼吸段；过渡只在 `.is-active` 下启用，任务完成且无下一进行中任务时直接落到新完成比例而不回弹
- [x] 6.2 `app/progress-panel.css`：圆环 21px（1.5 倍）、标题栏 36px、环按钮 26px（`top/right 5px`，中心距上/右 19px）、toggle 右内边距 35px、圆球 38px（相切上/右且共享中心）、折叠停靠列 58px；新增 active slice/meter 呼吸 keyframes（0.35↔1），静态透明度 0.55；`prefers-reduced-motion` 关闭两种环呼吸、进度条 active 呼吸和过渡并保留 0.55 区分
- [x] 6.3 `components/ProgressPanel.test.mjs`、`components/ChatWindow.progress-panel.test.mjs`：更新 21px/36px/26px/38px/58px 几何与类名断言，新增 SCN-023（4 任务 50%+25%、并行合计、完成后 75%、进度条同步与过渡门控）和 SCN-024（10% 临界切片、1/11 与 5% 整环兜底、进度条 active 仍呼吸、reduced-motion 静态 0.55）
- [x] 6.4 文档与 OpenSpec：`docs/agents/progress-panel.md`、`design.md`、`proposal.md`、`spec.md` 更新并新增 SCN-PROGRESS-023/024；见证物 `evidence/SCN-PROGRESS-023.json`（删除 `stroke-dashoffset`，仅目标测试红）与 `SCN-PROGRESS-024.json`（阈值 0.1→0.2，仅目标测试红）；`ledger.py --change progress-panel --check` 24/24 proven，`bash fork/verify-scenarios.sh progress-panel` 24/24 green
- [x] 6.5 门禁：`tsc --noEmit`、`npm run lint` 通过；全量 `npm test` 4471 项，4461 通过，仅 3 项与 main 基线相同的环境失败（`lib/plugin-updates.test.mjs` 的 npm registry 用例、fish 下 `lib/terminal-manager.test.mjs` 2 项）
- [x] 6.6 真实页面验证（dev server + Playwright，高转录 fixture）：4 任务计划（2 完成、1 进行中、1 待办）环形进度为 50% 实心弧加 25% 呼吸切片，进度条 50% 填充加 left 50%/width 25% 呼吸段；20 任务计划 5% 份额使用整环呼吸且进行中弧与进度条 active 段仍绘制；标题栏高 36px、环 21px、按钮 26px；最小化 38px 圆球贴齐面板上/右且环中心与标题栏环按钮中心重合（1199,85）；移动端同为 36px/21px/38px；全部完成仅对勾无弧；`prefers-reduced-motion` 下无动画且 active 保持 0.55；临时 fixture 与 dev server 已清理

## 7. 主任务层级、历史与滚动

- [x] 7.1 `lib/progress.ts`：数据模型升到 version 2（`mainTask`、`tasks`、`history`，历史项只有标题/完成状态/计数且上限 100）；`nextProgressState` 折叠已完成主任务、未完成改标题视为编辑、同标题不归档、空 tasks 无 mainTask 清空；`parseProgressState` 迁移 version 1（summary→标题回退）；`progressIsComplete`、预览/结果/列表文案带主任务；更新工具指引与提醒文案
- [x] 7.2 `lib/progress-extension.ts`：schema 增加 `mainTask`（可选，空表清空时省略）与更新指引；`execute` 从 `ctx.sessionManager.getBranch()` 读取上一状态并折叠历史，写入 version 2 条目或清空条目；提醒按主任务完成判定
- [x] 7.3 `components/ProgressPanel.tsx`、`app/progress-panel.css`：标题栏始终显示当前主任务标题，全部完成时计数区显示全部完成文案；展开列表当前主任务行下缩进子任务、历史主任务单行最新在前；清理 summary 样式并补主任务/历史样式；沿用面板最大高度与主体 `overflow-y: auto`
- [x] 7.4 `components/MessageView.tsx`、`hooks/useAgentSession.ts`：工具卡显示主任务行与子任务预览/展开；进度边界解析改用 `parsed ?? null`
- [x] 7.5 测试与场景：`lib/progress.test.mjs`、`lib/progress-extension.test.mjs`、`lib/progress-extension.integration.test.mjs`、`components/ProgressPanel.test.mjs`、`components/MessageView.test.mjs`、`app/api/sessions/progress-route.test.mjs` 更新并新增 SCN-PROGRESS-025–030；见证物写入 `evidence/`（含 SCN-PROGRESS-020 刷新）
- [x] 7.6 文档与门禁：`docs/agents/progress-panel.md`、`design.md`、`proposal.md` 更新；`tsc --noEmit`、`npm run lint`、`npm test`、`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check` 全绿

## 8. 主任务时间线视觉整理

- [x] 8.1 `components/ProgressPanel.tsx`：主任务列表按历史顺序排列（历史在前、当前主任务最后）；主任务左侧改为折叠/展开箭头（`ProgressMainChevron`，历史折叠、当前展开，移除主任务绿勾）；子任务完成图标改为淡色单线细勾
- [x] 8.2 `app/progress-panel.css`：去掉子任务缩进的 `border-left` 竖线；历史列表移到当前主任务上方并去掉顶部边线、加分隔线；调整箭头样式、淡色完成勾、1px 进度条轨道；移除 `.progress-task-icon-fill`
- [x] 8.3 测试与场景：新增 SCN-PROGRESS-031（时间线顺序、折叠/展开箭头、无竖线与无实心绿勾），更新 SCN-PROGRESS-009/011/026 与 `components/ProgressPanel.test.mjs`、证物 `SCN-PROGRESS-026/031`
- [x] 8.4 文档：`docs/agents/progress-panel.md`、`design.md`、`proposal.md` 更新；`tsc --noEmit`、`npm run lint`、`npm test`、`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check` 全绿；4082 实例部署验证

## 9. 字体与紧凑间距

- [x] 9.1 `app/progress-panel.css`：主任务与历史主任务标题 `font-weight: 700`；子任务标题字号 10.5px、行高 1.3；行内边距收到 2px 5px、列表 gap 0、body padding 收紧；当前进行中子任务移除粗体、背景色与高亮边框（仅保留正文色与 accent 旋转环）
- [x] 9.2 测试与场景：SCN-PROGRESS-031 断言主任务粗体、子任务小一号、紧凑间距与进行中子任务无粗体/背景/边框；`components/ProgressPanel.test.mjs` 更新；`spec.md`/`design.md`/`proposal.md` 同步
- [x] 9.3 门禁与验证：`tsc --noEmit`、`npm run lint`、`npm test`、`fork/verify-scenarios.sh progress-panel`、`ledger.py --check` 全绿；真实页面验证并部署 4082

## 10. 恢复子任务绿勾与对齐

- [x] 10.1 `components/ProgressPanel.tsx`、`app/progress-panel.css`：子任务完成图标恢复为原来的绿色圆形勾（`--success` + `.progress-task-icon-fill` 实心圆 + 细勾）；子任务列表缩进从 11px 调到 18px，使绿勾左缘与父任务标题文字左缘在 5px 内边距 + 12px 箭头 + 6px gap 下对齐；其余未要求的样式不再改动
- [x] 10.2 测试与场景：`components/ProgressPanel.test.mjs` 断言恢复 `.progress-task-icon-fill` 绿勾与 18px 对齐缩进；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面位置验证后部署 4082

## 11. 去掉历史与当前之间的分隔线

- [x] 11.1 `app/progress-panel.css`：`.progress-history-list + .progress-main-task` 移除 `border-top`，只保留小间距；`components/ProgressPanel.test.mjs` 断言没有分隔线；`spec.md`/`docs/agents/progress-panel.md` 同步

## 12. 子任务状态图标尺寸与对齐

- [x] 12.1 `components/ProgressPanel.tsx`：旋转环圆心半径 5.2→5.95、点半径 1.5→1.6，使可视外径 11.33px 接近绿勾 11.48px；`app/progress-panel.css`：待办空心圆 11.5px、`margin-top: 1.25px`、`margin-left: 0.25px`，与 12px 旋转/完成图标共用行内中心 y=7px
- [x] 12.2 测试与场景：`components/ProgressPanel.test.mjs` 断言三种图标外径一致与圆心对齐；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署

## 13. 统一主任务行距

- [x] 13.1 `app/progress-panel.css`：`.progress-tasks` gap 2px→0，`.progress-history-list` margin-bottom 1px→0，移除 `.progress-history-list + .progress-main-task` 的额外 margin/padding；历史行与当前主任务行统一为 2px 5px 行内边距，行心间距一致
- [x] 13.2 测试与场景：`components/ProgressPanel.test.mjs` 断言 gap 0、无额外间距规则；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面间距验证后部署

## 14. 主任务常规字重与历史主任务绿勾

- [x] 14.1 `components/ProgressPanel.tsx`：历史主任务行左侧改为 `ProgressStatusIcon status="completed"`（原来的绿色圆形勾），移除历史折叠箭头与 `data-progress-history-expanded`；当前主任务保留展开箭头（`ProgressMainChevron` 简化为仅展开态）
- [x] 14.2 `app/progress-panel.css`：`.progress-main-title` 与 `.progress-history-title` 的 `font-weight` 700→400
- [x] 14.3 测试与场景：`components/ProgressPanel.test.mjs` 断言历史行绿勾（含 `.progress-task-icon-fill`）、当前行展开箭头、主任务常规字重 400；SCN-PROGRESS-009/026/031 与 SCN-026/031 见证物刷新；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步
- [x] 14.4 门禁与验证：`tsc --noEmit`、`npm run lint`、`npm test`、`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check` 全绿；真实页面验证并部署 4082/4080

## 15. 标题文字常规字重

- [x] 15.1 `app/progress-panel.css`：`.progress-panel-title` `font-weight` 650→400；`spec.md`/`design.md` 同步；`components/ProgressPanel.test.mjs` 断言标题栏常规字重 400；门禁与真实页面验证后部署

## 16. 当前主任务完成后文字变淡

- [x] 16.1 `components/ProgressPanel.tsx`：`.progress-main-task` 增加 `data-progress-main-complete`（`progressIsComplete` 为真：主任务 completed 或全部子任务 completed）
- [x] 16.2 `app/progress-panel.css`：新增 `.progress-main-task[data-progress-main-complete="true"] .progress-main-title { color: color-mix(in srgb, var(--text-dim) 60%, transparent); }`，展开箭头颜色不变
- [x] 16.3 测试与场景：`components/ProgressPanel.test.mjs` 断言完成态属性与 60% 淡色规则、未完成态无属性；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 17. 当前主任务完成后左侧改绿勾

- [x] 17.1 `components/ProgressPanel.tsx`：当前主任务完成（`progressIsComplete`）时主任务行左侧由 `ProgressMainChevron` 改为 `ProgressStatusIcon status="completed"`（绿色圆形勾），子任务列表继续展开在其下
- [x] 17.2 测试与场景：`components/ProgressPanel.test.mjs` 断言完成态当前主任务行绿勾（含 `.progress-task-icon-fill`）且无展开箭头、子任务仍渲染；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 18. 仅最小化圆球允许半透明

- [x] 18.1 `app/progress-panel.css`：`.progress-panel` 基础透明度 0.7→1；透明度规则限定为 `.progress-panel.is-minimized`（静止 0.7，hover/focus-within 1），展开态与标题栏态不再半透明；桌面停靠列保持始终不透明
- [x] 18.2 测试与说明：`components/ChatWindow.progress-panel.test.mjs` 断言三态透明度规则；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 19. 移动端面板宽度放宽到 75%

- [x] 19.1 `app/progress-panel.css`：`@media (max-width: 640px)` 下 `.progress-panel` 宽度 `min(280px, 50vw)` → `min(280px, 75vw)`；桌面端停靠列宽度不变
- [x] 19.2 测试与说明：`components/ChatWindow.progress-panel.test.mjs`、`components/ProgressPanel.test.mjs` 断言 75vw；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 20. 完成态淡色比例、面板高度上限/自动滚动、转圈外径

- [x] 20.1 `app/progress-panel.css`：完成态文字（完成子任务、历史主任务、完成态当前主任务标题）`color-mix(... var(--text-dim) 60% ...)` → `80%`；面板 `max-height` 改为 `min(420px, calc(var(--chat-scroll-height, 100dvh) / 2))`，移动端 `min(340px, calc(var(--chat-scroll-height, 100dvh) / 2))`
- [x] 20.2 `components/ChatWindow.tsx`：在测量滚动容器的 `ResizeObserver` 中把 `container.clientHeight` 写入聊天根 `--chat-scroll-height`（清理时移除）
- [x] 20.3 `components/ProgressPanel.tsx`：进行中旋转环外径参数 `5.95`→`6.0667`（可视外径 11.5px 与空心圆一致）；面板主体加 `bodyRef`，任务状态 key 或模式变化时 `body.scrollTop = body.scrollHeight` 自动滚到最新任务区域
- [x] 20.4 测试与说明：`ProgressPanel.test.mjs`/`ChatWindow.progress-panel.test.mjs` 断言 80% 淡色、高度上限、自动滚动源码结构与转圈外径 11.5px；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 21. 进度环与进度条配色：完成绿、进行中蓝

- [x] 21.1 `app/globals.css`：新增 `--progress-active`（`:root` `#245bce`，`html.dark` `#60a5fa`），与 `--success` 同属主题 token
- [x] 21.2 `app/progress-panel.css`：`.progress-panel-ring-fill` stroke `var(--success)`，`.progress-panel-ring-active` stroke `var(--progress-active)`；`.progress-panel-meter-fill` background `var(--success)`，`.progress-panel-meter-active` background `var(--progress-active)`；环/完成勾保持 `--success`
- [x] 21.3 测试与说明：`components/ProgressPanel.test.mjs` 断言完成弧/填充取 `--success`、进行中切片/段取 `--progress-active` 及浅深主题 token；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 22. 扩大进度圈点击热区到右上角区域

- [x] 22.1 `app/progress-panel.css`：`.progress-panel-minimize` 尺寸由 26px（`top:5px/right:5px`）扩大为 38px（`top:-1px/right:-1px`）贴齐面板外右上角，圆心仍距上/右 19px；38×38 角内任意点击触发最小化；`::before` inset 6px 保持原 26px 悬停/聚焦底座与焦点环
- [x] 22.2 测试与说明：`components/ProgressPanel.test.mjs` 断言 38px 热区与 26px 伪元素底座；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面点击验证后部署 4082/4080

## 23. 面板右上角交互高亮提示线

- [x] 23.1 `app/progress-panel.css`：`.progress-panel` 加 `position: relative`；新增 `.progress-panel::after` 30×30 右上角提示线（`border-top/right: 2px solid var(--progress-active)`、`border-top-right-radius: 11px`、位于面板边框内侧、`pointer-events:none`，悬停/聚焦角落按钮时 `opacity` 0.85→1）；`.progress-panel.is-minimized::after { display: none; }`
- [x] 23.2 测试与说明：`components/ProgressPanel.test.mjs` 断言提示线规则与最小化隐藏；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面视觉/点击验证后部署 4082/4080

## 24. 右上角提示改短白色双向圆弧

- [x] 24.1 `app/progress-panel.css`：`.progress-panel` 改为 `overflow: visible`，`.progress-panel-header` 加 `border-radius: 11px 11px 0 0` 保持悬停背景圆角；`.progress-panel::after` 由 30px 内嵌蓝色直线+圆弧改为 13px 白色纯圆角弧（`top:-2px; right:-2px; width:13px; height:13px; border:2px solid #fff; border-top-right-radius:13px`），内半径 11px、外半径 13px 与面板 12px 圆角同心，向内和向外各 1px、整体仍 2px 粗；悬停/聚焦 0.85→1，最小化隐藏
- [x] 24.2 测试与说明：`components/ProgressPanel.test.mjs` 更新 `overflow: visible`、header 圆角、白色 13px 弧线断言；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面视觉/点击验证后部署 4082/4080

## 25. 调暗右上角提示弧线

- [x] 25.1 `app/progress-panel.css`：`.progress-panel::after` 静止 `opacity` 0.85→0.5，悬停/聚焦 1→0.8，白色 2px 双向弧线几何不变
- [x] 25.2 测试与说明：`components/ProgressPanel.test.mjs` 更新透明度断言；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面验证后部署 4082/4080

## 26. 右上角提示亮度降到框线略亮、低于进度环

- [x] 26.1 `app/progress-panel.css`：`.progress-panel::after` 静止 `opacity` 0.5→0.25，悬停/聚焦 0.8→0.35，保持白色 2px 双向圆弧几何
- [x] 26.2 测试与说明：`components/ProgressPanel.test.mjs` 更新透明度断言；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与真实页面亮度验证后部署 4082/4080

## 27. 去掉右上角高亮提示线

- [x] 27.1 `app/progress-panel.css`：移除 `.progress-panel::after`（含最小化隐藏与悬停/聚焦透明度规则）；`.progress-panel` 恢复 `overflow: hidden` 并移除仅为提示线添加的 `position: relative`；`.progress-panel-header` 移除 `border-radius: 11px 11px 0 0`；第 23–26 节的提示线实现与说明全部回退
- [x] 27.2 测试与说明：`components/ProgressPanel.test.mjs` 恢复 `overflow: hidden`、移除提示线断言并确认无 `.progress-panel::after` 规则；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步移除提示线说明；门禁与真实页面验证后部署 4082/4080

## 28. agent settle 自动收尾未完成计划

- [x] 28.1 `lib/progress.ts`：新增 `completeProgressOnSettle`，主任务未完成且没有 `pending` 子任务时把 `in_progress` 子任务与主任务标为 `completed`，主任务已 `completed` 但仍有未完成子任务时补齐为 `completed`，保留标题、计划顺序、历史并更新 `updatedAt`
- [x] 28.2 `lib/progress-extension.ts`：`agent_before_settle` 在 outcome 为 `completed` 时返回 boundary custom entry 追加收尾进度条目，经 `entry_appended` 推送 `progress_update`；有 `pending` 子任务、无进度、中止/出错或 `reminders: false` 时不追加
- [x] 28.3 测试与说明：`lib/progress.test.mjs`、`lib/progress-extension.test.mjs`、`lib/progress-extension.integration.test.mjs` 新增收尾与跳过用例并更新受影响的集成断言；`spec.md` 新增 SCN-PROGRESS-032；`design.md`、`proposal.md`、`docs/agents/progress-panel.md` 同步；`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check`、`tsc --noEmit`、`npm run lint` 全绿

## 29. 完成态与子任务一致性

- [x] 29.1 `lib/progress.ts`：`progressIsComplete` 有子任务时只看全部子任务 `completed`，无子任务时才看主任务状态；`validateProgressInput` 拒绝 mainTask 标 `completed` 但仍有未完成子任务的调用；`nextProgressState` 对旧的不一致状态按未完成处理（改标题不归档）
- [x] 29.2 测试与说明：`lib/progress.test.mjs`、`lib/progress-extension.test.mjs`、`components/ProgressPanel.test.mjs` 新增不一致状态与校验用例；`spec.md` 新增 SCN-PROGRESS-034 并更新任务模型/校验/显示要求；`design.md`、`proposal.md`、`docs/agents/progress-panel.md` 同步；`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check`、`tsc --noEmit`、`npm run lint` 全绿

## 30. 任务行可点击跳到执行区间起点

- [x] 30.1 `lib/progress.ts`：新增 wire-only `ProgressAnchors`（`mainTask` / 对齐的 `tasks[]` / 对齐的 `history[]`）与 `readSessionProgressWithAnchors`；从活跃分支回放进度快照，取开始任务的 `update_progress` 调用之后第一条可渲染消息（无后续回退调用消息）作为区间起点，完成延续进行中起点、历史归档保留旧主任务起点、未完成改名保留起点、新主任务清空旧子任务锚点、settle 收尾保留锚点、清空重置；`parseProgressState` 保留合法 anchors 并忽略非法 anchors
- [x] 30.2 `lib/agent-session-wrapper.ts`、`app/api/sessions/[id]/route.ts`、`app/api/sessions/[id]/context/route.ts`：`progress_update`、`get_state`、快照与上下文路由的 `progress` 带 anchors；持久化进度条目不含 anchors
- [x] 30.3 `components/ProgressPanel.tsx`、`app/progress-panel.css`：`ProgressTaskList` 接受 `onOpenAnchor`，历史主任务/已完成/进行中子任务/当前主任务行在有锚点时渲染 `.progress-row-link` 按钮与 `data-progress-anchor`，待办与工具卡保持纯文本；`.progress-row-link` 撑满行宽、无边框，悬停标题下划线、聚焦 outline
- [x] 30.4 `components/ChatWindow.tsx`：桌面与移动面板接 `jumpToProgressAnchor`；已加载锚点扩大渲染窗口并挂起跳转，未加载锚点顺序翻页直到命中并带 AbortController/loadingOlderRef 防并发，布局副作用展开折叠 Process details、`scrollToMessage` 滚动闪高亮，找不到保持视图不变
- [x] 30.5 测试与说明：`lib/progress.test.mjs`、`app/api/sessions/progress-route.test.mjs`、`lib/progress-extension.integration.test.mjs`、`components/ProgressPanel.test.mjs`、`components/ChatWindow.progress-panel.test.mjs` 新增/更新锚点与跳转断言；`spec.md` 新增 SCN-PROGRESS-035–038，同步 `design.md`、`proposal.md`、`README.md`、`docs/agents/progress-panel.md`；`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check`、`tsc --noEmit`、`npm run lint` 全绿并完成真实页面验证

## 31. 批量完成锚点与子代理委派提醒

- [x] 31.1 `lib/progress.ts`：`readSessionProgressWithAnchors` 跟踪上一快照的工作窗口起点；从未观测到 `in_progress` 就转为 `completed` 的任务回退到上一快照的区间起点（仅无上一快照或无标记时回退当前完成调用 marker）；新增 `progressSubagentStartedReminderText` / `progressSubagentFinishedReminderText`，回显当前完整计划并要求立即更新
- [x] 31.2 `lib/progress-extension.ts`：description 与 guidelines 增加 `Agent` 子代理委派规则（委派前标 `in_progress`、子代理完成/回报后立即更新、禁止把委派子任务留到最后一次性补标）；`tool_result` 对顶层 `details.kind === "pi-web-subagent"` 结果追加定向 `<progress-reminder>`（终态提示立即更新、`Agent` 非终态提示先标 `in_progress`），保留 `structuredContent` 并重置普通提醒计数；计划完成/不存在、嵌套调用与 `reminders: false` 不追加
- [x] 31.3 测试与说明：`lib/progress.test.mjs` 新增 `batched completions anchor at the previous work window's start`，`lib/progress-extension.test.mjs` 新增 `subagent guidance asks for progress updates around delegation` 与 `a subagent result reminds the model to update an open plan`，`app/api/sessions/progress-route.test.mjs` 更新批量子任务锚点断言；`spec.md` 新增 SCN-PROGRESS-039–040 并更新锚点要求，同步 `design.md`、`proposal.md`、`docs/agents/progress-panel.md`；用真实会话验证旧批量任务锚点从最终完成调用回退到上一工作窗口起点；门禁、证据与 4082 部署全绿

## 32. 完成调用消息携带工作工具调用时批量任务锚定到该消息

- [x] 32.1 `lib/progress.ts`：抽出 `assistantToolCallNames` 供 `assistantHasProgressCall` 与 `assistantHasNonProgressToolCall` 复用；`readSessionProgressWithAnchors` 对从未观测到 `in_progress` 的完成任务，在完成 marker 消息除 `update_progress` 外还有其它工具调用时取 marker，否则保持回退上一快照工作窗口起点（无上一快照或无标记仍回退 marker）
- [x] 32.2 测试与说明：`lib/progress.test.mjs` 的批量锚点测试改名为 `batched completions anchor at the work window or the completing marker` 并新增 marker 携带工作工具调用的用例；`spec.md` 更新锚点要求与 SCN-PROGRESS-040，同步 `design.md`、`README.md`、`docs/agents/progress-panel.md`；用真实会话验证最后一条 `提交并快进合并到 main` 从 bg_run 消息改锚到 commit 调用消息；`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check`、`tsc --noEmit`、`npm run lint`、`npm test` 全绿

## 33. 主任务与历史行锚定到触发用户消息

- [x] 33.1 `lib/progress.ts`：新增 `triggeringUserMessageId` 在活跃分支上向前取当前进度快照之前最近一条 user 消息；`readSessionProgressWithAnchors` 的当前主任务与归档历史行改用该触发用户消息（创建快照无用户消息时回退到原执行区间起点），未完成改名与同标题后续快照保留原触发，新主任务归档旧触发并取新触发，清空重置；`ProgressAnchors` 注释同步主任务/历史含义，子任务区间起点规则不变
- [x] 33.2 测试与说明：`lib/progress.test.mjs` 新增 `main task and history anchors point at the triggering user message`（多用户消息、归档、改名、无用户回退）并更新锚点断言；`lib/progress-extension.integration.test.mjs`、`app/api/sessions/progress-route.test.mjs` 更新主任务/历史锚点为触发用户消息；`spec.md` 更新锚点要求与 SCN-PROGRESS-035/036/040 并新增 SCN-PROGRESS-041，同步 `design.md`、`proposal.md`、`README.md`、`docs/agents/progress-panel.md`；真实会话验证当前主任务锚到用户消息 `3a6c3a08`（隐藏滚动条反而让我更疑惑…）、历史主任务锚到 `37993adc`（git history面板中的diff view里…）；`fork/verify-scenarios.sh progress-panel`、`ledger.py --change progress-panel --check`、`tsc --noEmit`、`npm run lint`、`npm test` 全绿

## 34. 当前主任务与待办子任务改为虚线空心圆

- [x] 34.1 `components/ProgressPanel.tsx`：移除 `ProgressMainChevron`；当前主任务未完成时左侧改用 `ProgressStatusIcon status="pending"`（与待办子任务相同的空心圆），完成时仍为绿色圆形勾
- [x] 34.2 `app/progress-panel.css`：`.progress-task-dot` 边框由实线改为 1.5px 虚线的空心圆；移除 `.progress-main-chevron` 样式；主任务行圆点补 `margin-right: 0.25px` 占满 12px 图标列，保持主任务标题与 18px 缩进子任务图标左缘对齐
- [x] 34.3 测试与场景：`components/ProgressPanel.test.mjs` 断言主任务未完成时显示 `.progress-task-dot`、待办与主任务圆点为 `border: 1.5px dashed`、无展开箭头；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后部署 4082/4080

## 35. 主任务实线空心圆与待办子任务虚线空心圆

- [x] 35.1 `app/progress-panel.css`：`.progress-task-dot` 保持待办子任务的 1.5px 虚线空心圆；`.progress-main-row .progress-task-dot` 覆盖 `border-style: solid`，使未完成主任务显示实线空心圆
- [x] 35.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办圆点为虚线、主任务行圆点为实线且无展开箭头；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后部署 4082/4080

## 36. 待办虚线圆改为 SVG 均匀 8 段虚线环

- [x] 36.1 `components/ProgressPanel.tsx`：`ProgressStatusIcon` 的待办/主任务空心圆改为 12px SVG 环（`r=6.6667`、`stroke-width=2`），待办子任务默认带 8 段 `stroke-dasharray="2.2 3.036"`，主任务行 `pendingRing="solid"` 不带 dasharray；移除 CSS 虚线边框
- [x] 36.2 `app/progress-panel.css`：移除 `.progress-task-dot` 边框与 `.progress-main-row .progress-task-dot` 覆盖；新增 `.progress-task-dot` 12px SVG 环尺寸/颜色与 `.progress-task-dot-ring` 描边样式，外径 11.5px、中心 y=7px 不变
- [x] 36.3 测试与场景：`components/ProgressPanel.test.mjs` 断言待办 SVG 环带 `stroke-dasharray="2.2 3.036"`、主任务行 SVG 环实线无 dasharray、外径 11.5px 与中心 y=7px 不变；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后部署 4082/4080/sim/gpu

## 37. 待办虚线环改为 1:1 像素坐标 10 段虚线

- [x] 37.1 `components/ProgressPanel.tsx`：空心圆 SVG 改为 `viewBox="0 0 12 12"`（1:1 CSS 像素，消除 0.75 缩放）与 `cx=6`、`cy=6`、`r=5`；待办虚线环设 `pathLength="10"` 和 `stroke-dasharray="0.6 0.4"`（10 段等长虚线），主任务行不设 `pathLength` 与 dasharray
- [x] 37.2 `app/progress-panel.css`：`.progress-task-dot-ring` 描边 `stroke-width: 1.5`（外径仍 11.5px、中心 y=7px）
- [x] 37.3 测试与场景：`components/ProgressPanel.test.mjs` 断言 `viewBox="0 0 12 12"`、`r=5`、`pathLength="10"`、`stroke-dasharray="0.6 0.4"` 与 `stroke-width: 1.5`；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后仅部署本机 4082/4080，不更新 sim/gpu

## 38. 待办虚线环改为对称 8 段细线短弧

- [x] 38.1 `components/ProgressPanel.tsx`：待办虚线环改为 `pathLength="8"`、`stroke-dasharray="0.62 0.38"`（8 段短弧虚线，段长明显大于线宽）与 `stroke-dashoffset="0.31"`（半段偏移使虚线居中于路径起点，横竖对称）；主任务行不设这三个属性
- [x] 38.2 `app/progress-panel.css`：`stroke-width: 1.5` 保持原细线圆圈粗细不变，外径 11.5px 与中心 y=7px 不变
- [x] 38.3 测试与场景：`components/ProgressPanel.test.mjs` 断言 `pathLength="8"`、`stroke-dasharray="0.62 0.38"`、`stroke-dashoffset="0.31"` 且偏移为半段；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后仅部署本机 4082/4080，不更新 sim/gpu

## 39. 桌面端恢复 CSS 虚线圆、移动端保留 SVG 虚线环

- [x] 39.1 `components/ProgressPanel.tsx`：`ProgressStatusIcon` 的待办/主任务空心圆同时渲染桌面 `span.progress-task-dot` 与移动端 `svg.progress-task-dot-mobile`；主任务行桌面为 `border-style: solid`，移动端无 `pathLength`、`dasharray`、`dashoffset`
- [x] 39.2 `app/progress-panel.css`：恢复 `.progress-task-dot` 原 11.5px 1.5px 虚线 CSS 边框（主任务行 `margin-right: 0.25px` + `border-style: solid`）；`.progress-task-dot-mobile` 默认 `display: none`，`@media (max-width: 640px)` 隐藏 `.progress-task-dot` 并显示 `.progress-task-dot-mobile`，SVG 8 段对称虚线样式保持不变
- [x] 39.3 测试与场景：`components/ProgressPanel.test.mjs` 断言桌面 CSS 虚线/实线规则、SVG 样式与 640px 媒体切换；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后只部署 4082

## 40. 放大运行中转圈并用其静帧作为待办图标

- [x] 40.1 `components/ProgressPanel.tsx`：抽取 `ProgressSpinnerDots` 供进行中与待办共用；`progress-spinner` 与 `progress-spinner-static` 使用 13px SVG、相同 8 点坐标与透明度渐尾；待办子任务用 `progress-spinner-static` 静帧，主任务行仍用 `mainRing` 实线空心圆
- [x] 40.2 `app/progress-panel.css`：`.progress-spinner, .progress-spinner-static` 宽高 13px、`margin-top: 0.5px`、左右 `-0.5px` 保持 12px 布局盒与 x=6/y=7px 中心；仅 `.progress-spinner` 旋转，`.progress-spinner-static` 无动画并使用弱化中性色；桌面主任务实线圆与移动端 SVG 实线圆保留
- [x] 40.3 测试与场景：`components/ProgressPanel.test.mjs` 断言转圈与待办静帧均为 13px、待办圆点几何/透明度与运行中一致、静帧无动画、中心与外径计算更新；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后只部署 4082

## 41. 待办静帧光点改为等亮度

- [x] 41.1 `components/ProgressPanel.tsx`：`ProgressSpinnerDots` 增加 `uniform` 选项，进行中保持 `0.22..0.99` 透明度渐尾，待办静帧传入 `uniform` 使 8 个圆点统一 `opacity=1`
- [x] 41.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧 8 点坐标与转圈一致且全部 `opacity="1"`，进行中仍保留透明度渐尾；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后只部署 4082

## 42. 转圈旋转移到外层 HTML 容器以消除移动端偏心

- [x] 42.1 `components/ProgressPanel.tsx`：进行中与待办静帧改为 `span.progress-spinner` / `span.progress-spinner-static` 包裹 13px SVG，动画只应用在外层 span，SVG 内保留 `ProgressSpinnerDots`（待办 uniform）
- [x] 42.2 `app/progress-panel.css`：`.progress-spinner, .progress-spinner-static` `display: block`、13px、外边距不变、`transform-origin: 50% 50%`；新增 `.progress-spinner svg, .progress-spinner-static svg` 13px block；仅 `.progress-spinner` 播放旋转动画
- [x] 42.3 测试与场景：`components/ProgressPanel.test.mjs` 断言外层 span 结构、内部 SVG 尺寸与 `transform-origin: 50% 50%`；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证（含移动端 WebKit 中心不漂移）后只部署 4082

## 43. 进行中转圈固定使用蓝色

- [x] 43.1 `app/progress-panel.css`：`.progress-spinner` 颜色改用 `var(--progress-active)`（浅色 `#245bce`、深色 `#60a5fa`），不再使用会随主题变化的 `var(--accent)`；`.progress-spinner-static` 保持弱化中性色
- [x] 43.2 测试与场景：`components/ProgressPanel.test.mjs` 断言 `.progress-spinner` 使用 `--progress-active` 且不含 `--accent`，并校验 `:root`/`html.dark` 蓝色值；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证（多主题）后只部署 4082

## 44. 转圈图标缩回原始 12px 尺寸

- [x] 44.1 `components/ProgressPanel.tsx`：进行中与待办静帧的内层 SVG 从 13px 改回 `width="12" height="12"`，保持外层 span 旋转
- [x] 44.2 `app/progress-panel.css`：`.progress-spinner, .progress-spinner-static` 宽高改回 12px、`margin-top: 1px`、移除左右 `-0.5px` 外边距；内层 SVG 同步 12px；保留 `transform-origin: 50% 50%` 与蓝色 `--progress-active`
- [x] 44.3 测试与场景：`components/ProgressPanel.test.mjs` 断言 12px SVG、11.5px 外径与绿勾一致、无负外边距和中心对齐；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后只部署 4082

## 45. 主任务空心圆向内加粗

- [x] 45.1 `app/progress-panel.css`：`.progress-task-dot` 桌面边框从 1.5px 改为 2px（border-box 保持 11.5px 外径，向内加粗，内径 7.5px）；`.progress-task-dot-ring` 描边改为 2px
- [x] 45.2 `components/ProgressPanel.tsx`：主任务移动端 SVG 圆环半径从 `r=5` 改为 `r=4.75`，配合 2px 描边保持 11.5px 外径与 7.5px 内径
- [x] 45.3 测试与场景：`components/ProgressPanel.test.mjs` 断言 2px 边框/描边、`r=4.75`、桌面与移动端外径均 11.5px 且内径均 7.5px；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后只部署 4082

## 46. 移动端主任务空心圆保持 1.5px 描边

- [x] 46.1 `components/ProgressPanel.tsx`：主任务移动端 SVG 圆环恢复 `r="5"`；`app/progress-panel.css` 的 `.progress-task-dot-ring` 描边恢复 `1.5px`，桌面 `.progress-task-dot` 仍保留 2px 向内加粗边框
- [x] 46.2 测试与场景：`components/ProgressPanel.test.mjs` 断言桌面 2px 边框外径 11.5px/内径 7.5px、移动端 r=5 + stroke-width 1.5 外径 11.5px/内径 8.5px；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与真实页面验证后只部署 4082

## 47. description 附一份参数 JSON 样例

- [x] 47.1 `lib/progress-extension.ts`：仅回退此前附加的字段形状描述与提醒/指引文案改动，在 `update_progress` 的 description 末尾加一行完整参数 JSON 样例（含 `mainTask` 对象、按计划顺序的 `tasks` 对象数组）及 `{"tasks":[]}` 清空写法
- [x] 47.2 测试与场景：`lib/progress-extension.test.mjs` 解析该样例断言其形状与清空写法；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与场景验证后快进合并回 main

## 48. 待办静帧圆点变细

- [x] 48.1 `components/ProgressPanel.tsx`：`ProgressSpinnerDots` 拆出 `pendingFrame` 变体；进行中保持 8 点半径 1.6、轨道 6.0667，待办静帧改为半径 1.2、轨道 6.4667，两者可视外径同为 7.6667（12px 下 11.5px）
- [x] 48.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧 8 点等亮度、半径 1.2 小于进行中 1.6、外径仍为 7.6667（11.5px），进行中透明度渐尾不变；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与场景验证后快进合并回 main

## 49. 待办静帧圆点再收细到 1.0

- [x] 49.1 `components/ProgressPanel.tsx`：待办静帧圆点半径 1.2→1.0、轨道半径 6.4667→6.6667，外径仍为 7.6667（12px 下 11.5px），进行中旋转环不变
- [x] 49.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧圆点半径 1.0 且外径仍为 7.6667；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与场景验证后快进合并回 main

## 50. 待办静帧圆点缩小但保持原轨道不外扩

- [x] 50.1 `components/ProgressPanel.tsx`：移除 `PENDING_ORBIT_RADIUS`，待办静帧与进行中转圈共用 6.0667 轨道，仅圆点半径由 1.6 收细到 1.0，外径随之缩到约 10.6px（extent 7.0667）而不向外扩展
- [x] 50.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧 8 点坐标与进行中一致、圆点半径 1.0、外径约 10.6px；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与场景验证后快进合并回 main

## 51. 待办静帧改用 1:1 像素网格保证 1080p 圆点大小均匀

- [x] 51.1 `components/ProgressPanel.tsx`：待办静帧改为独立 `ProgressPendingDots`，12px SVG 使用 `viewBox="0 0 12 12"`（1:1 CSS 像素）与整数圆点坐标 `[6,2],[9,3],[10,6],[9,9],[6,10],[3,9],[2,6],[3,3]`、半径 0.8，所有圆点共享同一栅格相位，DPR 1 下不再因亚像素坐标出现大小不均；进行中旋转环保持原几何
- [x] 51.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧为 12px 1:1 viewBox、8 点整数坐标、半径 0.8、外径约 10.1px；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；刷新 SCN-PROGRESS-031 见证物；门禁与场景验证后快进合并回 main

## 52. mainTask 改为标题字符串，主任务状态由子任务推导

- [x] 52.1 `lib/progress.ts` / `lib/progress-extension.ts`：工具 schema 的 `mainTask` 改为 string（去掉对象包装与 status 字段），`validateProgressInput` 只接受非空且不超过 200 字符的字符串；新增 `progressMainTaskStatus` 从子任务推导主任务开放/完成，`nextProgressState`、结果与提醒文本、锚点判定和 `ProgressPanel.tsx` 的 `data-progress-main-status`/滚动 key 都改用推导状态；工具描述、guidelines 与提醒文案去掉主任务状态，样例改为字符串 `mainTask`。
- [x] 52.2 测试与场景：`lib/progress.test.mjs`、`lib/progress-extension.test.mjs`、`lib/progress-extension.integration.test.mjs`、`components/ProgressPanel.test.mjs`、`components/MessageView.test.mjs` 更新断言（schema 为 string、旧对象输入拒绝、子任务推导主任务状态、旧条目 stale 状态仍显示未完成）；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；门禁与场景验证后快进合并回 main

## 53. 待办静帧圆点恢复到清晰可见的份量

- [x] 53.1 `components/ProgressPanel.tsx`：待办静帧 1:1 整数栅格圆点半径 0.8→1.25（外径约 11.0px，与旋转环视觉份量接近且保持 DPR 1 等大）；`app/progress-panel.css`：`.progress-spinner-static` 颜色由 `--text-dim` 65% 提高到 80%，让待办静帧更易辨认
- [x] 53.2 测试与场景：`components/ProgressPanel.test.mjs` 断言半径 1.25、外径约 11.0px 与 80% 静帧颜色；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；门禁与场景验证后快进合并回 main

## 54. 待办静帧圆点图标亮度降低一点

- [x] 54.1 `app/progress-panel.css`：`.progress-spinner-static` 颜色由 `--text-dim` 80% 降低到 65%，让待办任务左侧的圆点图标更柔和
- [x] 54.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧为 65% 静帧颜色；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁与场景验证后快进合并回 main 并只部署 4082

## 55. 待办静帧圆点图标再降低一点亮度（仅静帧）

- [x] 55.1 `app/progress-panel.css`：仅 `.progress-spinner-static` 颜色由 `--text-dim` 65% 降低到 50%；主任务空心圆（`.progress-task-dot`、`.progress-task-dot-mobile`）保持 65% 不变
- [x] 55.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧为 50% 静帧颜色、主任务两版圆环仍为 65%；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁验证后快进合并回 main 并只部署 4082

## 56. 待办静帧圆点图标再降低亮度到 40%

- [x] 56.1 `app/progress-panel.css`：仅 `.progress-spinner-static` 颜色由 `--text-dim` 50% 降低到 40%；主任务空心圆保持 65% 不变
- [x] 56.2 测试与场景：`components/ProgressPanel.test.mjs` 断言待办静帧为 40% 静帧颜色、主任务两版圆环仍为 65%；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁验证后快进合并回 main 并只部署 4082

## 57. 桌面未完成主任务空心圆改为 12px 整数框

- [x] 57.1 `app/progress-panel.css`：`.progress-task-dot` 由 11.5px × 11.5px（`margin-top: 1.25px`、`margin-left: 0.25px`）改为 12px × 12px（`margin-top: 1px`，无侧边距），移除 `.progress-main-row .progress-task-dot` 的 0.25px 右外边距；仍为 2px 实线边框向内加粗（外径 12px、内径 8px），让边框在非整数 DPR 下对称落在设备像素上、不再显示为不圆的圈
- [x] 57.2 测试与场景：`components/ProgressPanel.test.mjs` 断言 12px 整数框、2px 边框、外径 12px/内径 8px、中心 x=6/y=7px 且无侧边距；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁验证后快进合并回 main

## 58. 桌面未完成主任务空心圆线宽改回 1.5px

- [x] 58.1 `app/progress-panel.css`：桌面 `.progress-task-dot` 边框由 2px 改为 1.5px（12px 整数框不变，外径 12px、内径 9px），与移动端 SVG 圆环 1.5px 线宽一致
- [x] 58.2 测试与场景：`components/ProgressPanel.test.mjs` 断言桌面边框 1.5px、外径 12px/内径 9px 且与移动端描边同为 1.5px；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁验证后快进合并回 main

## 59. 统一桌面与移动端的主任务空心圆为单个 SVG 环

- [x] 59.1 `components/ProgressPanel.tsx`：未完成主任务只渲染一个 `svg.progress-task-dot`（`width="12" height="12" viewBox="0 0 12 12"`）内包 `circle.progress-task-dot-ring`（`cx=6`、`cy=6`、`r=5`），移除桌面 `span.progress-task-dot` 与移动端 `svg.progress-task-dot-mobile` 双元素
- [x] 59.2 `app/progress-panel.css`：移除桌面 1.5px 实线 CSS 边框圆与 `.progress-task-dot-mobile`，`.progress-task-dot` 为 12px SVG 包裹（`display: block`、`margin-top: 1px`、65% 弱化色），保留 `.progress-task-dot-ring` 的 `stroke-width: 1.5`；移除 640px 媒体查询里的双圆切换
- [x] 59.3 测试与场景：`components/ProgressPanel.test.mjs` 断言单一 SVG 环标记、无 `progress-task-dot-mobile` 与媒体切换、外径 11.5px/内径 8.5px、中心 x=6/y=7px；`spec.md`/`design.md`/`docs/agents/progress-panel.md` 同步；门禁验证后快进合并回 main

## 60. 进行中切片呼吸时以圆环中心缩放

- [x] 60.1 `app/progress-panel.css`：`.progress-panel-ring.is-active-slice .progress-panel-ring-active` 改用 `progress-panel-ring-active-breathe` keyframes，透明度 0.35↔1 呼吸的同时以 `transform-origin: 12px 12px` 为原点、保持 `rotate(-90deg)` 在 `scale(0.92)`↔`scale(1.12)` 间缩放，轨道、已完成绿色弧与完成勾保持不动；进度条进行中段继续只用 `progress-panel-active-breathe` 透明度呼吸；`prefers-reduced-motion` 下停止缩放并保持 0.55 静态透明度
- [x] 60.2 测试与场景：`components/ProgressPanel.test.mjs` 断言切片 keyframes 的透明度与 `rotate(-90deg) scale(...)`、`transform-origin: 12px 12px`、进度条仍用旧 keyframes、轨道与完成弧无缩放动画、reduced-motion 关闭动画；`spec.md`/`design.md`/`proposal.md`/`docs/agents/progress-panel.md` 同步；门禁与场景验证后快进合并回 main
