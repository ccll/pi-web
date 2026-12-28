# 原生进度面板与 update_progress 工具

## Why

pi-web 没有原生的任务进度跟踪。装了 `rpiv-todo` 这类扩展后，页面上只有状态栏里一个
widget：默认折叠、展开区高度很低、任务显示不全，样式也只是一段等宽文本，和桌面 agent
（Codex、MiniMax Code）那种悬浮在会话旁边的进度卡差得很远。

这种体验的根因是扩展只能走 `ctx.ui.setWidget()` 的文本行，既不能画原生 UI，也拿不到
主题 token 和布局；一个专门管进度的原生功能才能把数据、持久化和展示都做对。

## What Changes

- 新增隐藏宿主扩展 `pi-web-progress`，注册工具 `update_progress`：agent 每次发送当前主任务
  `mainTask`（`{ title, status }` 对象，不得传裸字符串，`status` 不放到顶层；有子任务时必须同时传）与其按计划顺序排列的完整子任务表（每项 `{ title, status }` 对象，`status` 取 `completed`/`in_progress`/`pending`）
  （可并行多个 `in_progress`），工具从活跃分支读取上一次状态、由 `nextProgressState` 折叠已完成
  主任务历史后写一条 `pi-web:progress` 自定义会话条目（version 2，历史只保留标题、完成状态与
  子任务完成计数，version 1 旧条目解析时迁移）。完成态以子任务为准：有子任务时全部 `completed`
  才算完成，无子任务时主任务 `completed`；主任务标 `completed` 但仍有未完成子任务的状态不算完成，
  新工具调用在校验阶段被拒绝。空任务表且不传 `mainTask` 清空面板。指引给出可判定
  的触发/跳过规则并要求动手前先建、完成即标；普通会话还在连续 8 次工具调用未更新后往工具结果
  追加提醒（无表催建、有表回显主任务与完整子任务表），并在压缩后的下一次模型请求里注入一次当前
  主任务与完整子任务表（侧聊关闭提醒）。普通会话在 `agent_before_settle` outcome 为 `completed`
  时自动收尾没有 `pending` 子任务的未完成计划（进行中子任务与主任务标为 `completed`），并补齐主
  任务已标 `completed` 时残留的未完成子任务，追加进度条目让面板立刻显示完成态；有 `pending`
  子任务、中止或出错时不改动，侧聊不启用。
- 会话 wrapper 在 `entry_appended` 时把最新进度作为 `progress_update` 事件推给页面，`get_state`
  返回当前分支最新进度；会话快照与上下文路由也从活跃分支重建进度，重载、fork 与分支切换都一致。
- 原生 React 进度面板 `components/ProgressPanel.tsx`：默认展开，点击标题栏其它区域在展开/标题栏
  间切换，点击标题栏最右侧的进度环按钮一键缩成圆球（无展开箭头与额外缩放图标），圆球外围
  38px 圆圈与面板上边和右边相切、内部 21px 进度环与标题栏进度环尺寸位置一致，再点圆球恢复
  原状态（展开或标题栏），并记住浏览器偏好；标题栏始终显示当前主任务标题，计数只算当前主任务
  的子任务（全部完成时计数区显示全部完成文案，标题保持主任务标题）；展开列表按主任务时间线排列：历史主任务
  在前按最早到最新为单行（左侧绿勾，只有标题），当前主任务排在最后并展开
  （未完成时左侧为实线空心圆；进行中子任务为旋转的八点圆环，待办子任务为同一圆环的静态帧，两者保持原始 12px 尺寸），其子任务按计划顺序缩进展开在其下（只用缩进不用竖线，支持多个 `in_progress`；主任务常规字重、子任务小一号、行距更紧凑，进行中子任务不加粗也不加高亮外框）；列表超过面板高度时在面板主体内纵向滚动；环形进度与
  进度条（已完成比例画成实心弧，进行中子任务的合计比例画成呼吸切片；切片低于 0.1 时整环呼吸），
  全部完成有完成态。桌面端与消息同层放在转录区右上角的停靠列（不覆盖消息、不移动滚动条、
  四周留空且不透明、最大 280px、空间不足时先缩小面板宽度并让任务标题换行）；手机端保持右上角
  悬浮、宽度不超过屏幕一半并可点击缩成圆球最小化遮挡。
- 移动端面板与右上角的 toast 共用一个纵向停靠区，互不遮挡；`update_progress` 的工具卡直接显示
  自然顺序任务，不展开原始 JSON。
- 已完成与进行中的任务行（历史主任务、子任务与当前主任务）可点击：服务端读分支时派生
  wire-only `anchors`，主任务与历史主任务行跳到触发创建该主任务的用户消息（无用户消息时回退
  到创建调用后的区间起点），子任务行跳到对应任务执行区间起点（开始该任务的 `update_progress`
  调用之后的第一条可渲染消息，无后续时回退到调用消息），必要时展开折叠的 Process details 并
  翻页加载更早历史，滚动并高亮；待办与工具卡保持不可点击。
- 批量补标场景：从未观测到 `in_progress` 就完成的子任务不指向完成调用消息，而是回退到上一进度
  快照后的工作窗口起点（该批工作实际发生区间的起点）；没有上一快照时才回退到完成调用。子代理
  委派在工具指引与 `Agent` 结果定向 `<progress-reminder>` 中要求委派前标 `in_progress`、子代理
  完成后立即更新进度，避免把委派工作留到最后一次性标完。
- 五种语言文案放在 fork 自己的 `lib/progress-copy.ts`，跟随 pi-web 的语言设置。

## Capabilities

### New Capabilities

- `progress-panel`: 会话内的原生进度跟踪：`update_progress` 工具、活跃分支的进度持久化与实时事件、
  三态进度面板（桌面内联/移动端悬浮）与工具卡。

### Modified Capabilities

无。

## Impact

- 新增 `lib/progress.ts`、`lib/progress-copy.ts`、`lib/progress-extension.ts`、
  `components/ProgressPanel.tsx`、`app/progress-panel.css` 与四份测试。
- 改动上游文件：`lib/agent-events.ts`、`lib/agent-session-wrapper.ts`、`lib/rpc-manager.ts`、
  `lib/types.ts`、`hooks/useAgentSession.ts`、`components/ChatWindow.tsx`、`components/MessageView.tsx`、
  `app/api/sessions/[id]/route.ts`、`app/api/sessions/[id]/context/route.ts`、`app/layout.tsx`、
  `lib/rpc-manager-side-codemode.integration.test.mjs`，以及 fork 的 `AGENTS.md` 与
  `docs/agents/progress-panel.md`。
- 只在 fork 的 `main` 上；上游不会收这个原生面板。
