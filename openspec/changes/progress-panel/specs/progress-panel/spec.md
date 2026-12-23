# Spec Delta

## Purpose

给会话一个原生进度面板：agent 通过 `update_progress` 写下完整任务列表（已完成、正在做、将要做的，可并行多个进行中），pi-web 在会话右上角按计划顺序悬浮展示，随分支与重载恢复，可收起展开。

## ADDED Requirements

### Requirement: 进度工具

pi-web SHALL 在普通会话与 side chat 的扩展列表里注册隐藏工具 `update_progress`，SHALL 在 description 与 prompt guidelines 中给出可判定的触发条件（3+ 个不同工具动作或预计数分钟）与跳过条件（一问一答、单次小改、纯聊天），要求动手前先按计划顺序发送完整任务表并把当前任务标为 `in_progress`、允许只列已知步骤后再修订、完成即标记且禁止批量补标（并允许并行标记多个 `in_progress`），并且 SHALL 在写入会话条目前校验参数（任务标题非空且不超过 200 字符、状态为三态之一、任务最多 40 项）。

#### Scenario: SCN-PROGRESS-001 update_progress registers its model guidance
- **WHEN** 扩展加载并注册工具
- **THEN** 注册的是 `update_progress`，描述与 prompt guidelines 要求多步任务按计划顺序发送完整任务表、允许多个任务同时处于 `in_progress`
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "registers update_progress with plan guidance for the model" lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-002 the tool persists the complete plan
- **WHEN** agent 以 summary 与四个任务（一个已完成、两个并行进行中、一个待办）调用 `update_progress`
- **THEN** 工具按提交顺序追加一条 `pi-web:progress` 自定义条目（完整任务表、version、updatedAt）并返回完成计数与全部进行中任务
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "execute persists the complete plan and returns its summary" lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-003 invalid progress arguments are rejected before persisting
- **WHEN** 调用 `update_progress` 时任务标题为空或状态非法
- **THEN** 工具抛出错误且不追加任何会话条目
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "invalid arguments fail before anything is persisted" lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-018 guidance states concrete triggers, skip rules and immediate completion
- **WHEN** 扩展加载并注册工具
- **THEN** guidelines 要求 3+ 个不同工具动作或预计数分钟的任务在第一次工具调用前建表并将当前任务标为 `in_progress`，跳过一问一答/单次小改/纯聊天，允许先列已知步骤再修订，完成即标记且禁止批量补标，并保留完整列表与并行规则
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "guidance states concrete triggers, skip rules and immediate completion" lib/progress-extension.test.mjs`

### Requirement: 进度提醒与压缩恢复

普通会话的进度扩展 SHALL 在工作进行中提醒模型建立或更新进度表：一轮内连续 8 次非 `update_progress` 的顶层工具调用后，SHALL 在下一次工具结果末尾追加一条 `<progress-reminder>`；没有进度表时提示若工作仍需 3+ 动作或数分钟就先建表并标当前任务 `in_progress`，有未完成进度表时 SHALL 回显当前完整任务表（含已完成任务）并要求发送完整列表；成功的 `update_progress` 调用与新一轮 run 开始 SHALL 重置计数；全部任务已完成时不提醒；嵌套工具调用不计数；追加提醒 SHALL 保留原工具结果的 `structuredContent`。会话压缩成功后，扩展 SHALL 在压缩后的下一次模型请求里注入一次当前完整任务表（用户角色消息，不写入持久 transcript），压缩失败 SHALL 清除该标记；以 `reminders: false` 加载时 SHALL 不追加或注入任何提醒。

#### Scenario: SCN-PROGRESS-019 a long run without a plan gets a reminder in the next tool result
- **WHEN** 普通会话一轮内模型连续执行 7 次 ping 工具调用后再执行第 8 次，且还没有进度表
- **THEN** 前 7 个工具结果不含提醒，第 8 个结果末尾追加一条提醒，要求若工作仍需 3+ 动作或数分钟就立即调用 `update_progress`、标当前任务 `in_progress`，并说明可忽略琐碎收尾工作；下一次模型请求能看到该提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a long run without a plan gets a reminder in the next tool result" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-020 a stale plan reminder echoes the complete list and resets after update_progress
- **WHEN** 已有三任务进度表，模型连续执行 8 次 ping 调用；随后成功调用 `update_progress` 再执行 7 次 ping
- **THEN** 第 8 个 ping 结果末尾的提醒按计划顺序回显完整任务表（含 `completed` / `in_progress` / `pending` 标记）并要求发送完整列表；成功 `update_progress` 重置计数，后续 7 次 ping 不再提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a stale plan gets a reminder listing the complete task list" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-021 compaction injects the current task list once and a failed compaction does not
- **WHEN** 会话已有进度表后手动压缩成功，再发起下一次请求；或压缩失败后发起下一次请求
- **THEN** 压缩成功后的下一次模型请求包含一次当前完整任务表的提醒消息（不写入持久 transcript），后续请求不再重复；压缩失败不注入提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a compacted session gets the current task list on its next request|a failed compaction leaves no resync reminder" lib/progress-extension.integration.test.mjs lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-022 reminders stay off when the extension runs without them
- **WHEN** 以 `reminders: false` 加载进度扩展并连续触发 8 次工具结果事件
- **THEN** `update_progress` 仍然注册可用，但工具结果内容不被追加任何提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "reminders are not injected when the extension runs without them" lib/progress-extension.test.mjs`

### Requirement: 会话进度状态

会话 wrapper SHALL 在进度自定义条目追加时向页面发送 `progress_update` 事件（清空为 `null`），SHALL 在 `get_state` 中返回活跃分支最新进度；会话快照与上下文路由 SHALL 同样从活跃分支重建 `context.progress` 并遵守 `leafId` 与清空条目。

#### Scenario: SCN-PROGRESS-004 update_progress relays progress_update and get_state reports the plan
- **WHEN** 模型在一轮里两次调用 `update_progress` 更新同一份计划
- **THEN** wrapper 依次发出两次 `progress_update`（最新任务表为准），会话文件里有两条进度条目，`get_state.progress` 报告第二次计划
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "update_progress persists the plan, relays progress_update, and get_state reports it" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-005 clearing the plan relays null
- **WHEN** 模型调用 `update_progress` 并传入空任务表
- **THEN** wrapper 发出 `progress_update` 的 `progress` 为 `null`，空任务条目被持久化，`get_state.progress` 为 `null`
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "clearing the plan relays a null progress_update and get_state reports none" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-006 snapshot and context routes read the active branch's newest progress
- **WHEN** 会话文件的不同分支各有进度条目，或最新条目清空了进度
- **THEN** 快照路由返回当前活跃叶子的最新进度，上下文路由按 `leafId` 返回该分支的最新进度，走过清空条目的分支返回 `null`
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "snapshot and context routes read the active branch's newest progress" app/api/sessions/progress-route.test.mjs`

### Requirement: 任务模型

进度数据模型 SHALL 把任务校验并归一化为 `completed` / `in_progress` / `pending`，SHALL 支持多个任务同时处于 `in_progress`，SHALL 能统计总数、完成数、进行中数与百分比，SHALL 保留任务提交时的计划顺序并生成工具卡预览与工具结果文本（列出全部进行中任务）；分支读取 SHALL 跳过损坏条目并让清空条目遮蔽更早计划。

#### Scenario: SCN-PROGRESS-007 counts tasks, keeps plan order and previews parallel in-progress tasks
- **WHEN** 一份计划包含已完成、两个并行进行中与待办任务
- **THEN** 计数与百分比正确，任务保持提交时的计划顺序，预览与结果文本列出全部进行中任务
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "counts tasks, keeps plan order and previews parallel in-progress tasks" lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-008 reads the newest progress on the active branch and honours clears
- **WHEN** 同一分支上有多个进度条目，或最新条目为空任务/损坏条目
- **THEN** 读取最近的合法条目，空任务条目返回 `null`，损坏条目被跳过而继续向上查找，其他分支条目不参与
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "reads the newest progress on the active branch and honours clears" lib/progress.test.mjs`

### Requirement: 进度面板显示

`ProgressPanel` SHALL 提供展开完整面板、单行标题栏（收起）、仅显示环形进度的圆球（最小化）三种状态，默认展开。标题栏最右侧 SHALL 是不带展开箭头的 21px 环形进度按钮（26px 按钮内嵌于 36px 高标题栏），点击后一键进入圆球：圆球外围为 38px 圆形按钮，其外缘与面板上边和右边相切、圆心与标题栏进度环按钮中心重合（距上边和右边 19px），内部 21px 进度环与标题栏进度环尺寸位置完全一致；点击圆球 SHALL 恢复最小化前的可见状态；点击标题栏其它区域 SHALL 在展开与标题栏之间切换；状态与恢复目标 SHALL 记住在浏览器偏好中。桌面端 SHALL 置于转录区滚动消息区右侧同层停靠列顶部（不覆盖消息、不移动滚动条、四周留空、完全不透明，最大 280px，空间不足时先缩小面板宽度并让任务标题换行，最小化时停靠列收成 58px）；移动端 SHALL 保持右上角悬浮且宽度不超过屏幕一半。展开态显示环形进度、计数、进度条与按计划顺序排列的任务列表；环形进度 SHALL 用实心弧显示已完成比例、从实心弧末端用呼吸切片显示全部进行中任务的合计比例，已完成或进行中比例为 0 时 SHALL 不绘制对应圆弧；进行中合计比例低于 0.1（`PROGRESS_RING_MIN_ACTIVE_SHARE`）时 SHALL 改为整个进度环呼吸；进度条 SHALL 用实心填充显示已完成比例、用呼吸段显示进行中比例；标题栏态保留单行标题与计数；圆球态只渲染进度环；全部完成有完成态，空计划不渲染，工具卡复用任务列表，五种语言文案键集合一致；`prefers-reduced-motion` 下 SHALL 关闭两种呼吸动画、进度条进行中段呼吸与旋转，进行中切片与进度条进行中段保持静态 0.55 透明度。

#### Scenario: SCN-PROGRESS-009 renders the expanded panel in plan order with every task status
- **WHEN** 面板以一份包含三种状态且有两个 `in_progress` 的任务表渲染
- **THEN** 面板默认展开，计数与进度条宽度正确，任务按提交顺序排列，每个 `in_progress` 行有旋转图标，头部单行标题列出全部进行中任务且不渲染面板名称、副标题、展开/收起箭头或额外缩放图标，最右侧为环形进度按钮
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "renders the expanded panel in plan order with every task status" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-010 a collapsed panel keeps the header and hides the task list
- **WHEN** 面板处于收起状态
- **THEN** 面板处于单行标题栏状态，头部标题区保留进行中任务标题与计数且 `aria-expanded="false"`，最右侧进度环按钮仍在，任务列表不渲染
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a collapsed panel keeps the header and hides the task list" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-011 an all-completed plan shows the complete state
- **WHEN** 所有任务都是 `completed`
- **THEN** 面板带完成态标记，显示全部完成文案，进度条为 100%，所有任务行都是 `completed` 状态且无旋转图标
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an all-completed plan shows the complete state and all-done label" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-012 an empty plan renders nothing
- **WHEN** 进度任务表为空
- **THEN** 面板不渲染任何节点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an empty plan renders nothing" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-013 an update_progress card shows its plan in plan order
- **WHEN** transcript 渲染一个展开的 `update_progress` 工具调用
- **THEN** 卡片按计划顺序显示任务行与摘要，不显示原始 JSON 参数
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an update_progress card shows its plan in plan order instead of raw JSON" components/MessageView.test.mjs`

#### Scenario: SCN-PROGRESS-014 every locale copy table has the same keys
- **WHEN** 面板按五种语言取文案
- **THEN** 每张表的键集合与英文表一致，计数插值在各语言下正确
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "every locale copy table has the same keys and interpolates the count" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-015 a minimized panel shows only the circular progress control
- **WHEN** 面板处于最小化状态
- **THEN** 只渲染带进度环的圆球按钮，不渲染头部、计数、进度条、任务列表、标题区切换按钮与标题栏进度环按钮
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a minimized panel renders only the circular progress ring control" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-016 desktop docks the panel beside the messages while mobile keeps the floating dock
- **WHEN** 桌面端或移动端渲染带进度计划的会话
- **THEN** 桌面端面板位于转录区滚动消息区右侧的同层停靠列顶部，与消息列留出 20px 空隙，不覆盖消息、不移动滚动条且完全不透明，最大宽度 280px、空间不足时先缩小面板宽度并让任务标题换行；移动端面板留在转录区右上角悬浮停靠区且宽度不超过 50vw
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "desktop docks the progress panel beside the messages and mobile keeps the floating dock" components/ChatWindow.progress-panel.test.mjs`

#### Scenario: SCN-PROGRESS-017 the minimize button collapses straight to the circle and the circle restores the previous mode
- **WHEN** 面板处于展开或标题栏状态，用户点击标题栏最右侧进度环按钮后再点击圆球按钮；或点击标题栏其它区域
- **THEN** 进度环按钮一键直接进入圆球态：38px 圆球外缘与面板上边和右边相切、圆心与标题栏进度环按钮中心重合（距上边和右边 19px），内部 21px 进度环与标题栏进度环尺寸位置完全一致；点击圆球恢复到最小化前的状态（展开仍回展开，标题栏仍回标题栏）；点击标题栏其它区域只在展开面板与标题栏之间切换
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the header toggle flips expanded and collapsed while minimize restores its previous mode|the minimized circle and header minimize button share one centre" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-023 the ring and meter show completed progress plus the active share
- **WHEN** 面板渲染一份 4 任务计划（2 个 `completed`、1 个 `in_progress`、1 个 `pending`），以及多个任务并行 `in_progress` 或当前任务完成后的计划
- **THEN** 环形进度以 50% 实心弧加 25% 从实心弧末端开始的呼吸切片（类 `is-active is-active-slice`，切片 dash 为 25% 周长、偏移等于实心弧长度），进度条为 50% 实心填充加 left 50% width 25% 的进行中段；多个进行中任务合并为一个切片比例；任务完成后进行中切片消失、实心弧变为 75%
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the ring shows completed progress plus a breathing share for the active task" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-024 a tiny active share breathes the whole ring and stays distinct at rest
- **WHEN** 进行中任务的合计比例为 10%（10 个任务中的 1 个）、1/11 或 5%（20 个任务中的 1 个）
- **THEN** 10% 仍使用进行中切片呼吸（`is-active-slice`）；低于 0.1 的 1/11 与 5% 改用整环呼吸（`is-active-ring`），但仍绘制与比例相符的进行中圆弧和进度条进行中段；进度条进行中段始终呼吸；`prefers-reduced-motion` 下关闭整环呼吸、切片呼吸、进度条进行中段呼吸与旋转，进行中切片与进度条进行中段保持 0.55 透明度，仍可与实心完成弧区分，且不绘制比例为 0 的圆弧
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a tiny active share falls back to breathing the whole ring" components/ProgressPanel.test.mjs`
