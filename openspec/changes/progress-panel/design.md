# 设计

## 数据放在会话自定义条目，而不是只记在内存或解析工具调用

进度是会话历史的一部分：刷新页面、空闲回收后重新打开、fork 一个会话、在分支树里切换叶子，
面板都应该显示该分支最新的计划。把 `update_progress` 的完整参数存成
`pi-web:progress` 自定义条目（`{ version: 1, tasks, summary?, updatedAt }`）有三个好处：

- 会话文件本身持久化，fork/clone 自动带走，git 不需要额外索引；
- `appendEntry` 不进入模型上下文，不会给下一轮请求增加 token；
- 分支重建只需从叶子沿 `parentId` 走到根，找最新的合法进度条目；清空（`tasks: []`）
  作为最新条目覆盖上面的计划，损坏条目则跳过继续找更早一条。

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
一次（兼容旧/新 payload）。三个来源写入同一个 state；清空/空表都归一成 `null`。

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

工具描述与 `promptGuidelines` 明确告诉模型：多步任务开始时调用，切换步骤时调用，每次按计划
顺序发送完整任务表；允许多个任务同时 `in_progress`（并行推进）。`TypeBox` schema 之外，`execute` 仍用
`validateProgressInput` 做边界校验（空标题、非法状态、超过 40 项或 200 字符上限都在写条目
前拒绝）。

## 面板布局

面板放在 `ChatWindow` 转录区右上角，与 toast 共用 `.chat-overlay-dock` 纵向停靠区：

- 桌面端在转录区里 `right: CHAT_MINIMAP_WIDTH`，不压 minimap 轨道；
- 面板 `width: min(280px, calc(100vw - 32px))`，展开时 `max-height: min(58dvh, 420px)`，
  内部列表滚动，任务多也显示得下（解决 rpiv-todo 高度太低的问题）；
- 默认展开；点击头部按钮收起/展开，收起状态存 `localStorage`（`pi-web:progress-panel-collapsed`）；
- 视觉风格与转录区右侧跳转导航栏一致：朴素 `var(--bg-panel)` 背景、无渐变，
  `1px solid var(--border)` 边框与同等阴影；静止时 `opacity: 0.7`，悬停或 `focus-within` 时
  变为 1，过渡 `opacity 0.16s ease`；面板挂载时不播放入场动画，切换会话直接显示；
- 头部与收起状态尽量紧凑：去掉固定的“进度”面板名与副标题两行，把进行中任务/摘要/全部完成
  提升为唯一的单行标题（11.5px/650，超长省略）；header 内边距 `5px 8px 5px 9px`，
  环形进度 14px、箭头 9px；
- 展开 header 常驻环形进度（完成比例，全部完成显示对勾）、单行标题、`2 of 5` 计数与箭头；
  进度条常驻在 header 下方；收起时只保留这一行标题、计数与进度条；
- 任务按任务表提交时的自然顺序平铺显示，不按状态重新分组，也没有状态分组标题；进行中一行有
  accent 底色与旋转图标（可同时多行），完成项划线变淡，待办用空心圆；
- 全部完成时面板加 `is-complete`，环、进度条与计数切换为 success 色并显示「全部完成」；
- `prefers-reduced-motion` 下关闭旋转、脉冲与过渡；手机端宽度限制为屏幕一半
  `min(280px, 50vw)`，高度 `min(50dvh, 340px)`；
- 只读右栏的 panel chat（side chat / subagent 查看器）不渲染面板，避免继承的父计划误导；
  主会话是唯一显示入口。

toast 在同一个停靠区排在面板下方，`NoticeShelf` 在浮动模式下 `flex: 1 1 auto; min-height: 0`
只占用面板剩余的高度并在内部滚动，避免两者互相遮挡。

## 工具卡

`ToolCallBlock` 识别 `update_progress`：折叠时预览显示 `完成数/总数 · 进行中任务`，展开时
用共享的 `ProgressTaskList` 画同样的自然顺序任务列表并带摘要，跳过原始 JSON 与通用字段表；结果文本
仍在展开区显示。这样多次更新不会在 transcript 里留下大段参数字符串。

## 文案

面板的计数、收起/展开、全部完成五种语言放在 `lib/progress-copy.ts`。
上游 i18n 包不动，避免同步冲突。

## 风险与边界

- 允许多个 `in_progress` 同时存在（并行任务）：界面为每个进行中行显示旋转图标，头部副标题、
  工具卡预览与工具结果文本列出全部进行中任务；guidelines 也明确允许并行，不再约束只能一个。
- 清空条目后顶部 header 直到下一次进度更新才会消失（组件 `tasks.length === 0` 返回 null）。
- 分支切换先渲染 `context` 路由返回的进度；`navigate_tree` 后的完整状态读会再覆盖一次，
  两个来源都读同一个分支条目，结果一致。
