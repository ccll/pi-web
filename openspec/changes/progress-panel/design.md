# 设计

## 数据放在会话自定义条目，而不是只记在内存或解析工具调用

进度是会话历史的一部分：刷新页面、空闲回收后重新打开、fork 一个会话、在分支树里切换叶子，
面板都应该显示该分支最新的计划。把 `update_progress` 的完整参数存成
`pi-web:progress` 自定义条目（`{ version: 2, mainTask, tasks, history, updatedAt }`）有三个好处：

- 会话文件本身持久化，fork/clone 自动带走，git 不需要额外索引；
- `appendEntry` 不进入模型上下文，不会给下一轮请求增加 token；
- 分支重建只需从叶子沿 `parentId` 走到根，找最新的合法进度条目；清空条目（无 `mainTask`
  的空状态）作为最新条目覆盖上面的计划，损坏条目则跳过继续找更早一条；version 1 的旧条目
  仍解析为单个当前主任务。

早期方案曾考虑直接解析 transcript 里最后一次 `update_progress` 工具调用。它的问题是要从
分页的历史窗口里找，旧计划可能尚未加载；而且工具参数流式写入时是半截 JSON。自定义条目
没有这两个问题，工具卡仍然消费工具参数做展示，两者互不依赖。

## 服务端三处读取，页面一处状态

- `AgentSessionWrapper.start()` 在内层 `entry_appended` 事件里检查是否是进度条目；是则
  `emitPiWeb({ type: "progress_update", progress })`，其中清空为 `progress: null`。它在工具
  执行过程中就到达页面，不必等 canonical 工具结果消息。
- `get_state` 返回 `progress: readSessionProgress(sessionManager.getBranch())`，状态轮询、
  重连后的状态读取和工具集切换都能纠正页面状态；与 `setStatus`/widget 等扩展显示无关，
  进度是 pi-web 自己的会话状态。
- 会话快照 `GET /api/sessions/[id]` 与上下文分页 `GET /api/sessions/[id]/context` 都把
  `context.progress` 放进 `SessionContext`。页面挂载（无 live wrapper 时读磁盘）、分支切换
  （`loadContext(leafId)`）都走这两条路，不需要为进度单开一条 SSE 或路由。

页面在 `useAgentSession` 里维护一个 `progress` state，用 `parseProgressState` 在边界再校验
一次（兼容旧/新 payload），并保留服务端派生的 wire-only `anchors`。三个来源写入同一个
state；清空/空表都归一成 `null`。

## 为什么不用扩展 UI 通道

`ctx.ui.setWidget()` / `setStatus()` 走的是 pi 的扩展 TUI 协议，文本行、默认折叠、固定低
高度都是协议决定的，pi-web 不能改（改了就违反扩展兼容原则）。原生面板直接渲染 React，
可以使用主题 token、flex 布局、独立滚动区与 CSS 动画。

## 工具注册在普通会话与 side chat

`createProgressExtension()` 是隐藏的内联扩展，挂在 `lib/rpc-manager.ts` 普通会话（以及
side chat）的 `extensionFactories` 列表里；Chat only 不加，subagent 的独立 loader 不加。
side chat 加载它是因为 side chat 的请求必须复用父会话的完整工具表（ADR 0007）：父会话里
激活了 `update_progress`，side chat 也得注册它，否则 tools 声明不一致会丢掉父会话的 prompt
cache。side chat 的 tool policy 仍会拦下对 `update_progress` 的调用，所以它只作为工具表
占位，不能改写进度。

`SESSION_TOOL_NAMES` 加入 `update_progress`，使 `navigateTree` 后的工具表恢复不丢掉它。
工具是 `direct` 暴露、默认激活，不进入 `defaultTools` 设置；`resolveActiveToolNames`
沿用 `carry` 里的扩展工具，任何工具预设都会保留它。

工具描述还附一份完整参数 JSON 样例（字符串 `mainTask` 与子任务对象数组、`{"tasks":[]}` 清空写法）。工具描述与 `promptGuidelines` 明确告诉模型：多步任务开始时调用，每次发送当前主任务标题（字符串）及其按计划顺序排列的完整子任务表；允许多个子任务同时 `in_progress`（并行推进）；
全部子任务 `completed` 即主任务完成（无子任务时保持开放，settle 收尾写入 `completed`），此后换新标题即归档旧主任务。
`execute` 从活跃分支读上一次状态并用 `nextProgressState` 折叠历史，模型只提交当前主任务标题，
持久条目里的 `mainTask.status` 由确定性程序从子任务推导写入。
`TypeBox` schema 之外，`execute` 仍用 `validateProgressInput` 做边界校验（主任务必须是字符串标题、
主任务/子任务空标题、非法子任务状态、超过 40 子任务或 200 字符上限、有子任务却缺 `mainTask`、
历史计数非法都在写条目前拒绝；agent 无法再提交主任务状态）。

## 激活与运行时提醒

另有子代理协作指引：把子任务委派给 `Agent` 前先把该子任务标为 `in_progress`，子代理完成/回报
（前台结果或后台通知）后立即调用 `update_progress`（已完成委派子任务标 `completed`、下一个标
`in_progress`），不得把委派子任务一直留在 `pending` 再一次性补标。运行时在顶层 `tool_result` 的
`details.kind === "pi-web-subagent"` 上追加定向提醒：终态结果提示“子代理刚完成，立即更新进度”，
`Agent` 启动的非终态结果提示先标被委派子任务 `in_progress`；计划已完成或不存在、嵌套调用与
`reminders: false` 不追加；定向提醒保留 `structuredContent` 并重置普通提醒计数。

静态指引把“多步任务”拆成可判定的条件：工作是否需要 3+ 个不同工具动作（读文件、编辑、命令）
或预计数分钟（即使只有一个目标，或只知道前几步）；一问一答、单次小改、纯聊天则跳过。要求
第一次工具调用前就建表并把当前任务标 `in_progress`（允许先列已知步骤、边做边修订），任务完成
立即标记、禁止批量补标，避免长任务跑到第 30 个工具调用才建表或最后一次性标完。

仅靠静态指引在长会话里会被稀释，也不抗压缩。扩展在普通会话（`reminders: true`，侧聊关闭）
监听 pi 事件做三件事：

- `tool_result`：每完成一个顶层非 `update_progress` 工具调用计数 +1；达到
  `PROGRESS_REMINDER_AFTER_CALLS`（8）时在下一次工具结果末尾追加一段 `<progress-reminder>`
  文本块（保留原结果的 `structuredContent`）。当前分支没有进度表时提示“若工作仍需 3+ 动作或
  数分钟就先建表并标当前任务 `in_progress`”；有未完成进度表时按计划顺序回显完整任务表并要求
  发送完整列表（含已完成，才能自愈全量替换）；全部任务已完成时不提醒。成功的
  `update_progress` 调用和 `agent_start` 重置计数；嵌套调用（`parentToolCallId`）不计数；每次
  推送后计数归零充当最小间隔，避免刷屏。
- 压缩恢复：`session_compact` 置一次标记，下一个 `context` 事件（每次 LLM 请求前）把当前完整
  任务表以一条用户角色消息追加到该次请求，不写入会话 transcript、不显示在页面；注入后清标记并
  重置计数。`session_compact_failed` 也清标记。进度条目不进模型上下文（见上），压缩后模型只能
  靠这条注入 + 后续 `tool_result` 提醒恢复对列表的记忆。
- 侧聊复用父会话工具表只为 prompt cache，调用也会被策略拦下，所以 `createProgressExtension({
  reminders: !isSideChat })` 对侧聊关闭全部提醒与压缩注入，工具本身照旧注册。

- settle 收尾：模型偶尔会在完成最后一项工作后忘记再调用一次 `update_progress`，导致会话已空闲而面板仍显示最后一条任务 `in_progress` 并旋转。扩展监听 `agent_before_settle`，在 outcome 为 `completed` 时读取活跃分支进度并通过 boundary entries 追加一条收尾条目：主任务未完成且没有 `pending` 子任务时把全部 `in_progress` 子任务标为 `completed`（无子任务计划由此收敛为完成，保留计划顺序、标题、历史与 `updatedAt` 更新时间，主任务状态由程序推导为 `completed`）；旧条目中主任务已标 `completed` 却仍有未完成子任务时把它们补齐为 `completed`；有 `pending` 子任务表示这一轮尚未完成计划，中止/出错（outcome 不是 `completed`）表示结果不可信，均不修改。boundary 追加经 `_commitBoundaryDrafts` 触发 `entry_appended`，wrapper 立即向页面推送 `progress_update`，`get_state` 与快照也读到收尾后的完成态；侧聊 `reminders: false` 不注册该行为。

阈值为 8 次工具调用：普通 3–8 步任务通常会在 8 次调用内由模型主动建表，提醒只在模型漏掉
时补位；对真正琐碎但调用很多的收尾工作，提醒文案允许忽略。

## 面板布局与三态

桌面端与移动端采用不同放置，共享同一套三态外观：

- **桌面端**：面板放在转录区滚动内容内部的右侧停靠列 `.progress-panel-rail`（与消息列
  `.progress-panel-messages` 同级，滚动容器保持完整宽度，因此滚动条留在原位不被挤动）。
  停靠列内的面板 `position: sticky; top: 16px`，随消息滚动保持可见，不覆盖消息内容；上方
  留 16px、右侧借外层 16px padding 与滚动条槽留出间距、左侧留 20px 与消息列保持空隙；
  桌面端完全不透明（`opacity: 1`，无淡入过渡）。停靠列 `flex: 0 100 300px`、最大 300px
  （面板上限 280px），最小 200px（面板 180px）：空间不足时停靠列先于消息区收缩，面板随之
  缩小、任务标题自动换行；最小化时停靠列用 `:has()` 收成 58px（20px 空隙 + 38px 圆球）。
  停靠列实测宽度写入聊天根的
  `--chat-progress-rail`，composer 列用它作右 margin，始终与消息列同宽居中（最小化时同步
  收窄）。展开时高度上限为会话滚动容器高度的一半 `max-height: min(420px, calc(var(--chat-scroll-height, 100dvh) / 2))`（滚动容器高度由 ChatWindow 写入聊天根 `--chat-scroll-height`），内部列表滚动；
- **移动端**：保持右上角悬浮，放在 `.chat-overlay-dock` 顶部、toast 上方，不压输入框；
  宽度上限放宽到屏幕 75% `width: min(280px, 75vw)`，高度 `min(340px, calc(var(--chat-scroll-height, 100dvh) / 2))`，需要时可手动点击
  缩成圆球最小化遮挡；
- **三种状态**：默认展开；点击标题栏除最右侧进度环按钮外的其它区域，在展开与标题栏（收起）
  之间来回切换；点击标题栏最右侧的进度环按钮（不显示展开/收起箭头，也没有额外的缩放图标），
  一键直接进入圆球（最小化）状态；再点击圆球，恢复到最小化前的可见状态（原为展开则回展开，
  原为标题栏则回标题栏）。状态与恢复目标存 `localStorage` `pi-web:progress-panel-mode` 与
  `pi-web:progress-panel-restore-mode`（旧键 `pi-web:progress-panel-collapsed` 的 `"1"` 兼容为
  标题栏）。圆球态只渲染 38px 圆形按钮与 21px 进度环，不显示头部、计数、进度条、任务行或
  标题栏按钮；圆球按钮保持朴素的 1px 边框与 `--bg-panel` 底色（无阴影/光晕），贴齐展开面板
  右上角锚点：外层 38px 圆的上边和右边分别与展开面板的上边和右边相切，圆心距上/右 19px，
  与标题栏 26px 进度环按钮的中心完全重合；内部 21px 进度环与标题栏进度环尺寸、位置完全一致；
- 视觉风格与转录区右侧跳转导航栏一致：朴素 `var(--bg-panel)` 背景、无渐变，
  `1px solid var(--border)` 边框，无外发光/投影；移动端展开态与标题栏态始终 `opacity: 1`（避免与下层文字混杂），只有 38px 最小化圆球在静止时 `opacity: 0.7`、悬停或 `focus-within` 时为 1，过渡 `opacity 0.16s ease`；桌面端面板始终 `opacity: 1` 且无透明度过渡；面板挂载时不播放入场动画，切换会话直接显示；
- 头部与标题栏状态尽量紧凑：去掉固定的“进度”面板名与副标题两行，单行标题始终显示当前主任务
  标题（11.5px/400，超长省略），不改显子任务标题或「全部完成」；计数只统计当前主任务子任务，
  全部完成时计数区显示「全部完成」文案；header 固定 36px 高，标题切换按钮占满除
  最右侧按钮外的区域（`padding: 0 35px 0 9px`），最右侧进度环按钮的可点击区域是面板右上角
  38px×38px 方形（`top: -1px; right: -1px; width: 38px; height: 38px`，相对 1px 面板边框
  与上边、右边齐平，圆心距上/右 19px，向左向下对称扩大覆盖圆环与角落之间的空隙），内部居中
  放 21px 环形进度；悬停/聚焦的 26px 底座（`::before` inset 6px）保持原尺寸位置（它本身就是
  切换最小模式的按钮；最小化状态沿用同一 21px 进度环的尺寸和位置，外围恢复 38px 圆球）；
  右上角不再画额外的高亮提示线；不渲染展开/收起
  箭头，也没有额外的缩放图标；
- 展开 header 常驻环形进度：已完成比例画成与绿勾同色的绿色（`--success`）实心圆弧，进行中任务的合计比例画成蓝色（`--progress-active`：浅色 `#245bce`、深色 `#60a5fa`）从实心弧末端
  开始的呼吸切片（切片呼吸时透明度 0.35↔1，同时以圆环中心 `12px 12px` 为原点保持 `rotate(-90deg)` 在 0.92↔1.12 之间缩放，轨道、已完成绿色弧与完成勾保持不动；`PROGRESS_RING_MIN_ACTIVE_SHARE = 0.1`，切片比例低于 0.1 时圆弧太短看不清，
  改为整个进度环呼吸；完成弧或切片比例为 0 时不绘制该圆，避免圆头端点留下小点；全部完成
  显示对勾，不再在角落放小圆点）；1px 进度条同样显示已完成比例的绿色实心填充与进行中比例的蓝色呼吸段，
  段再小也可见；完成弧与进度条填充只在任务进行中时启用过渡，任务完成且没有下一个进行中任务时
  直接落到新的完成比例，避免先回弹到旧完成边缘再补长；单行标题与 `2 of 5` 计数；进度条常驻在
  header 下方；
  标题栏态只保留这一行标题、计数与进度条；
- 任务列表按主任务时间线排列：已完成的历史主任务在前（按最早到最新依次为单行，左侧是绿色
  圆形勾，标题变淡且不渲染其子任务），当前主任务排在最后并展开（左侧为各端统一的 12px 1:1 像素实线 SVG 环：`viewBox="0 0 12 12"`、`r=5`、`stroke-width: 1.5`），其子任务按提交时的自然顺序缩进展开在其下；子任务只用缩进（18px，让图标左缘与父任务标题
  文字左缘对齐）体现父子关系，不画竖向引导线；主任务标题（含历史行）用常规字重 400，子任务标题 10.5px、行高 1.3，行内边距 2px 5px 且列表 gap 0 更紧凑（历史与当前主任务同用这套行距，不额外加间距或分隔线）；
  进行中子任务不加粗、不加高亮外框或背景色，只用蓝色 `--progress-active` 八点旋转环（浅色 `#245bce`、深色 `#60a5fa`，不随主题 accent 变化；可同时多行，不是封闭圆圈）
  与正文色标识；旋转施加在包裹 SVG 的外层 HTML span 并设 `transform-origin: 50% 50%`，避免移动端 WebKit 与缩放页面上的 SVG transform-origin 偏移；待办子任务使用 12px 1:1 CSS 像素网格（`viewBox="0 0 12 12"`）的八点静帧（圆点中心均为整数像素坐标、半径 1.25 保持与进行中旋转环相近的视觉份量，各点共享同一栅格相位使 DPR 1 下显示等大，外径约 11.0px，各点等亮度、无动画、`--text-dim` 40% 弱化中性色，同为外层 span 包裹 SVG；运行中旋转环保留透明度渐尾）；完成项文字变淡并用绿色圆形勾（保留原实心圆样式），当前主任务按子任务推导为完成（无子任务时 settle 收尾写入 completed）后其标题也变淡为 80% `--text-dim`、左侧实线空心圆改为绿色圆形勾（带 `data-progress-main-complete`），子任务仍显示在其下；旋转环与待办静帧保持原始 12px SVG 尺寸（旋转环可视外径约 11.5px，与 11.475px 的绿勾一致；待办静帧约 11.0px），占满 12px 图标列并以 margin-top: 1px 保持 x=6、y=7px 中心对齐；主任务实线空心圆在各端统一为单个 12px 1:1 像素实线 SVG 环（`.progress-task-dot` 包裹 `viewBox="0 0 12 12"`、`cx=6`、`cy=6`、`r=5`、`stroke-width=1.5`，外径 11.5px、内径 8.5px，`margin-top: 1px` 使中心 x=6、y=7px 与其他图标对齐；不再有桌面 CSS 边框圆和 `@media (max-width: 640px)` 双圆切换）；总高度超过面板上限时在唯一的
  `.progress-panel-body` 内纵向滚动；任务状态变化或重新展开时 `ProgressPanelView` 把主体 `scrollTop` 设为 `scrollHeight`，自动滚到底部最新任务区域；
- 当前主任务完成（有子任务时全部子任务 `completed`，无子任务时主任务 `completed`）时面板加
  `is-complete`，环、进度条与计数切换为 success 色并显示「全部完成」，标题仍是主任务标题，但不给
  面板本身加成功色边框或任何外发光/光晕特效；主任务状态为 `completed` 但仍有未完成子任务时不
  算完成，标题栏计数、环、进度条与主任务行都按未完成显示（旧条目可能带这种不一致状态，新的
  `update_progress` 调用会被校验拒绝）；
- `prefers-reduced-motion` 下关闭旋转、两种进度环呼吸动画（切片呼吸与整环呼吸）、进度条
  进行中段的呼吸动画与过渡；进行中切片和进度条进行中段保持静态 0.55 透明度，仍能与实心
  完成弧区分；
- 只读右栏的 panel chat（side chat / subagent 查看器）不渲染面板，避免继承的父计划误导；
  主会话是唯一显示入口。

移动端 toast 在同一个停靠区排在面板下方，`NoticeShelf` 在浮动模式下 `flex: 1 1 auto;
min-height: 0` 只占用面板剩余的高度并在内部滚动，避免两者互相遮挡；桌面端面板在消息滚动层
内的右侧停靠列里吸顶，不再与 toast 争用悬浮停靠区，也不占用滚动容器宽度。

## 主任务层级与历史

状态是 `mainTask`（标题；持久条目的 `status` 由确定性程序从子任务推导）+ 当前主任务的 `tasks` + `history`。历史项只存
`{ title, status: "completed", completed, total }`，最多 100 条：旧主任务的子任务不进入面板
状态，分支条目本身仍保留每次更新的完整快照。agent 提交的 `mainTask` 只是标题字符串；完成判定 `progressIsComplete` / `progressMainTaskStatus` 在存在子任务时只看全部
子任务是否 `completed`（旧条目里主任务标 `completed` 但仍有未完成子任务不算完成，面板 `data-progress-main-status` 与滚动 key 也用推导状态）；无子任务时保留持久状态，直到 settle 收尾写入 `completed`。归档规则集中在一个纯函数 `nextProgressState`：上一个计划已完成（有子任务时全部子任务
`completed`，无子任务时持久状态 `completed`）且新主任务标题不同时把旧主任务压入历史；上一个主任务未完成时改标题视为编辑当前主任务，不产生历史行；标题相同
不归档；空 `tasks` 且无 `mainTask` 清空整个面板并遮蔽更早计划。version 1 扁平任务表（可带
`summary`）解析迁移为单个当前主任务（标题取 `summary`，否则进行中或首个子任务标题，状态按
是否全部完成）。v2 清空条目是无 `mainTask` 的 `{ version: 2, tasks: [], history: [], updatedAt }`。

## 任务区间锚点与跳转

进度条目本身不写锚点（条目是持久化快照，写入时还不知道下一次工作消息是谁）：锚点由
`readSessionProgressWithAnchors` 在读活跃分支时派生，只在 wire payload 的 `ProgressState.anchors`
里出现，`get_state`、`progress_update`、会话快照与上下文路由统一带上。`tasks`/`history` 数组与
对应条目逐项对齐，缺失位置为 `null`。

主任务与历史主任务行的锚点是触发该主任务的用户消息：回放快照时向前找创建该主任务的快照
之前活跃分支上最近一条 user 角色消息条目；主任务未完成时改名或中途的新用户消息不改变当前
主任务触发锚点，新主任务归档旧主任务时归档旧触发锚点并取新快照前的最近用户消息；创建快照
之前没有用户消息时回退到创建调用的区间起点。子任务的区间起点是“开始做这件事的第一条可渲染
消息”：每个 `update_progress` 调用所在的 assistant 消息就是标记（进度条目紧跟在它之后），从
进度条目沿活跃分支向后找第一条 assistant/user 消息或 compaction/branch_summary 条目；还没有
后续消息时回退到标记消息。回放分支上的所有进度快照时按标题（含重复标题出现序）延续子任务
锚点：`in_progress` 保留同一任务进行中的起点，完成或 settle 收尾沿用该起点；从未见过
`in_progress` 就完成的批量任务，如果完成调用所在的 assistant 消息除 `update_progress` 外还带
其它工具调用（工作发生在该消息内，如与 `update_progress` 并行的 `bash` commit），锚定该完成
调用消息；否则回退到上一进度快照的工作窗口起点（上一 `update_progress` 调用后的第一条可渲染
消息，即该批工作实际发生区间的起点），仅当没有上一快照或其无标记时才回退到完成调用消息；
主任务未完成时改名保留触发锚点，新主任务归档旧主任务时归档旧触发锚点并清空子任务锚点；清空
条目重置一切。历史 `history` 只有标题与计数，回放得到的归档触发锚点从末尾按标题匹配回填，
对不上（旧/合成数据）的项为 `null`。

面板只在有跳转回调且对应锚点非空时把历史主任务、已完成/进行中子任务与当前主任务行包进
`.progress-row-link` 按钮，待办与工具卡保持纯文本。`ChatWindow` 收到点击后：已加载条目扩大
`visibleCount` 并挂起跳转；未加载条目在非运行/无并发加载时用 `loadOlderPage` 顺序翻页直到命中，
设 `loadingOlderRef` 防 sentinel 并发，`AbortController` 在会话切换/卸载时中止；布局副作用等待
条目进入 `entryIds`，必要时扩大窗口或让包含目标的 `ProcessDetailsGroup` 以 `reveal` 展开，找到行后
`scrollToMessage` 并闪 `--bg-selected` 高亮，清除挂起；找不到目标则不动视图。

## 工具卡

`ToolCallBlock` 识别 `update_progress`：折叠时预览显示 `完成数/总数 · 当前主任务标题`，展开时
用共享的 `ProgressTaskList` 画当前主任务行与其按计划顺序排列的子任务行（工具卡参数不带历史），
跳过原始 JSON 与通用字段表；结果文本仍在展开区显示。这样多次更新不会在 transcript 里留下
大段参数字符串。

## 文案

面板的计数、收起/展开/最小化、全部完成五种语言放在 `lib/progress-copy.ts`。
上游 i18n 包不动，避免同步冲突。

## 风险与边界

- 允许多个子任务 `in_progress` 同时存在（并行任务）：界面为每个进行中子任务行（以及进行中的
  当前主任务行）显示旋转图标，工具结果文本列出全部进行中子任务；guidelines 也明确允许并行，
  不再约束只能一个。
- 提醒只追加到工具结果文本（以及压缩后那一次 `context` 注入），不会写新的进度条目，也不改变
  面板状态；提醒被视为普通文本进入 transcript，后续请求仍能看到（直到下次压缩）。
- 清空条目后顶部 header 直到下一次进度更新才会消失（解析为空状态得到 `null`，组件在缺少
  `mainTask` 时返回 null）。
- 分支切换先渲染 `context` 路由返回的进度；`navigate_tree` 后的完整状态读会再覆盖一次，
  两个来源都读同一个分支条目，结果一致。
