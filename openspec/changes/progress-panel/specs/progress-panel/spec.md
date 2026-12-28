# Spec Delta

## Purpose

给会话一个原生进度面板：agent 通过 `update_progress` 写下当前主任务（标题与状态）及其完整子任务表（已完成、正在做、将要做的，可并行多个进行中）；已完成的主任务归档在面板历史里。pi-web 在会话右上角按计划顺序悬浮展示，标题始终显示当前主任务，随分支与重载恢复，可收起展开。

## ADDED Requirements

### Requirement: 进度工具

pi-web SHALL 在普通会话与 side chat 的扩展列表里注册隐藏工具 `update_progress`：description SHALL 说明工具契约（`mainTask` 是 `{ title, status }` 对象，不得传裸字符串、`status` 不作为顶层字段，`tasks` 是 `{ title, status }` 对象数组，非空 `tasks` 必须同时传 `mainTask`，只有空 `tasks` 且不传 `mainTask` 才清空面板；首行是一句用途摘要；每次发送当前主任务（标题与状态）及当前主任务的完整子任务表（按计划顺序）、允许多个子任务同时处于 `in_progress`、主任务完成后再发送不同标题的新主任务时旧主任务归档到历史及改名编辑规则、传入空任务表且不传 `mainTask` 清空面板）并给出可判定的触发条件（3+ 个不同工具动作或预计数分钟）与跳过条件（一问一答、单次小改、纯聊天）；schema 的 `mainTask`/`tasks`/`status` 字段描述 SHALL 同样声明上述对象形状与必带规则，`status` 描述 SHALL 列出 `completed`/`in_progress`/`pending` 三个字符串取值；prompt guidelines SHALL 给出行为规则且每条自带工具名（`update_progress` 或 `Agent` 工具）：`mainTask` 以 `{ title, status }` 对象传入（不得传裸字符串、`status` 不在顶层）、`tasks` 为 `{ title, status }` 对象数组、非空子任务表只与 `mainTask` 一起发送、第一次工具调用前建表并把当前子任务标为 `in_progress`、允许先列已知步骤后再修订、每次发送完整子任务表、完成即标记且禁止批量补标（允许并行标记多个 `in_progress`，偏好一次一个）、新主任务归档规则、主任务与子任务标题保持为适合单行的短标题短语（非句子）；并且 SHALL 在写入会话条目前校验参数（主任务与子任务标题非空且不超过 200 字符、状态为三态之一、子任务最多 40 项、有子任务时必须带主任务、主任务标 `completed` 时所有子任务必须已 `completed`、历史每项计数满足 0 <= completed <= total <= 40 且最多 100 条）。

#### Scenario: SCN-PROGRESS-001 update_progress registers its model guidance
- **WHEN** 扩展加载并注册工具
- **THEN** 注册的是 `update_progress`，description 给出当前主任务与按计划顺序的完整子任务表、允许多个 `in_progress`、归档与清空契约，并声明 `mainTask` 是 `{ title, status }` 对象、不得传裸字符串、`status` 不放在顶层、`tasks` 是 `{ title, status }` 对象数组、非空 `tasks` 必须同时传 `mainTask`；schema 的 `mainTask`/`tasks` 字段描述与 prompt guidelines 同样声明该对象形状与必带规则，`tasks` 元素描述与 `status` 描述分别给出 `{ title, status }` 对象形状和 `completed`/`in_progress`/`pending` 三个字符串取值；prompt guidelines 要求每次发送当前主任务与完整子任务表、保留并行规则并要求主任务与子任务标题保持为适合单行的短标题短语（非句子），title 字段描述也说明短单行标题且不写字符数上限
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "registers update_progress with plan guidance for the model" lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-002 the tool persists the complete plan
- **WHEN** agent 以 mainTask（标题与状态）与四个子任务（一个已完成、两个并行进行中、一个待办）调用 `update_progress`
- **THEN** 工具按提交顺序追加一条 `pi-web:progress` 自定义条目（version 2、mainTask、完整子任务表、空 history、updatedAt）并返回主任务状态、完成计数与全部进行中子任务
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "execute persists the complete plan and returns its summary" lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-003 invalid progress arguments are rejected before persisting
- **WHEN** 调用 `update_progress` 时任务标题为空、状态非法、有子任务却缺少 mainTask、mainTask 状态非法，或 mainTask 标 `completed` 但仍有未完成子任务
- **THEN** 工具抛出错误且不追加任何会话条目
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "invalid arguments fail before anything is persisted" lib/progress-extension.test.mjs`

#### Scenario: SCN-PROGRESS-018 guidance states concrete triggers, skip rules and immediate completion
- **WHEN** 扩展加载并注册工具
- **THEN** guidelines 要求 3+ 个不同工具动作或预计数分钟的任务在第一次工具调用前带上主任务标题与状态建表并将当前子任务标为 `in_progress`，跳过一问一答/单次小改/纯聊天，允许先列已知步骤再修订，完成即标记并禁止批量补标，说明新主任务在面板历史中归档已完成的主任务，并保留完整子任务列表与并行规则
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "guidance states concrete triggers, skip rules and immediate completion" lib/progress-extension.test.mjs`

### Requirement: 进度提醒与压缩恢复

普通会话的进度扩展 SHALL 在工作进行中提醒模型建立或更新进度表：一轮内连续 8 次非 `update_progress` 的顶层工具调用后，SHALL 在下一次工具结果末尾追加一条 `<progress-reminder>`；没有进度表时提示若工作仍需 3+ 动作或数分钟就先建表（带上主任务标题与状态）并标当前子任务 `in_progress`，有未完成进度表时 SHALL 回显当前主任务行与完整子任务表并要求发送当前主任务与完整子任务表；成功的 `update_progress` 调用与新一轮 run 开始 SHALL 重置计数；当前主任务已完成时不提醒；嵌套工具调用不计数；追加提醒 SHALL 保留原工具结果的 `structuredContent`。会话压缩成功后，扩展 SHALL 在压缩后的下一次模型请求里注入一次当前主任务与完整子任务表（用户角色消息，不写入持久 transcript），压缩失败 SHALL 清除该标记；以 `reminders: false` 加载时 SHALL 不追加或注入任何提醒。

#### Scenario: SCN-PROGRESS-019 a long run without a plan gets a reminder in the next tool result
- **WHEN** 普通会话一轮内模型连续执行 7 次 ping 工具调用后再执行第 8 次，且还没有进度表
- **THEN** 前 7 个工具结果不含提醒，第 8 个结果末尾追加一条提醒，要求若工作仍需 3+ 动作或数分钟就立即调用 `update_progress`、带上 `mainTask` 对象（标题与状态）并标当前子任务 `in_progress`，并说明可忽略琐碎收尾工作；下一次模型请求能看到该提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a long run without a plan gets a reminder in the next tool result" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-020 a stale plan reminder echoes the complete list and resets after update_progress
- **WHEN** 已有三任务进度表，模型连续执行 8 次 ping 调用；随后成功调用 `update_progress` 再执行 7 次 ping
- **THEN** 第 8 个 ping 结果末尾的提醒回显当前主任务行并按计划顺序回显完整子任务表（含 `completed` / `in_progress` / `pending` 标记），要求发送当前主任务与完整子任务表；成功 `update_progress` 重置计数，后续 7 次 ping 不再提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a stale plan gets a reminder listing the complete task list" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-021 compaction injects the current task list once and a failed compaction does not
- **WHEN** 会话已有进度表后手动压缩成功，再发起下一次请求；或压缩失败后发起下一次请求
- **THEN** 压缩成功后的下一次模型请求包含一次当前主任务与完整子任务表的提醒消息（不写入持久 transcript），后续请求不再重复；压缩失败不注入提醒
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

### Requirement: 进度收尾

普通会话的进度扩展 SHALL 在 `agent_before_settle` 的 outcome 为 `completed` 时收尾当前进度：当前主任务未完成且没有 `pending` 子任务时，SHALL 把所有 `in_progress` 子任务与当前主任务标为 `completed` 并追加一条进度自定义条目（保留标题、计划顺序、历史与版本，更新 `updatedAt`）；当前主任务已标 `completed` 但仍有未完成子任务时，SHALL 把这些子任务标为 `completed` 并追加条目；存在 `pending` 子任务、计划已全部完成、没有进度、outcome 为 `aborted`/`error` 或 `reminders: false`（侧聊）时 SHALL 不追加条目。追加条目 SHALL 经 `entry_appended` 让页面收到 `progress_update`，`get_state` 与持久化条目读到收尾后的状态。

#### Scenario: SCN-PROGRESS-032 a completed run closes open subtasks and leaves pending plans open
- **WHEN** agent 用 `update_progress` 写入包含已完成和进行中子任务的计划后正常结束一轮；或计划仍有 `pending` 子任务时结束；或 run 被中止/出错；或以 `reminders: false` 运行
- **THEN** 正常结束且无 `pending` 子任务时追加一条收尾条目：进行中子任务与主任务变为 `completed`，保留标题、顺序与历史，页面收到 `progress_update` 且 `get_state` 与持久化条目为完成态；有 `pending` 子任务、中止、出错或 `reminders: false` 时不追加收尾条目，计划保持原样
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a completed run|agent settlement completes|settlement completion stays off" lib/progress-extension.integration.test.mjs lib/progress-extension.test.mjs`

### Requirement: 任务模型

进度数据模型（version 2）SHALL 由当前主任务（标题与 `completed` / `in_progress` / `pending` 状态）、当前主任务的子任务表与历史列表组成；历史每项 SHALL 只保留已完成主任务的标题、完成状态与子任务完成计数（不保留子任务），最多 100 条。进度完成判定 SHALL 以子任务为准：有子任务时仅当全部子任务 `completed` 才算完成，无子任务时仅当主任务标 `completed` 才算完成；主任务标 `completed` 但仍有未完成子任务的状态 SHALL 视为未完成（旧条目仍可解析与显示，新的工具调用被校验拒绝）。完成后再发送不同标题的新主任务 SHALL 把旧主任务归档到历史；上一个主任务未完成时改标题 SHALL 视为编辑当前主任务而不产生历史行；标题相同 SHALL 不归档。子任务校验并归一化为 `completed` / `in_progress` / `pending`，SHALL 支持多个子任务同时处于 `in_progress`，计数 SHALL 只统计当前主任务的子任务并保留提交时的计划顺序，工具卡预览 SHALL 显示当前主任务标题，工具结果文本 SHALL 带上主任务状态并列出全部进行中子任务；分支读取 SHALL 跳过损坏条目并让清空条目遮蔽更早计划；version 1 的扁平任务表（可选 summary）SHALL 迁移为单个当前主任务（标题取 summary，否则进行中或首个子任务标题）。

#### Scenario: SCN-PROGRESS-007 counts tasks, keeps plan order and previews parallel in-progress tasks
- **WHEN** 一份计划包含已完成、两个并行进行中与待办任务
- **THEN** 计数与百分比正确，子任务保持提交时的计划顺序，工具卡预览显示当前主任务标题，结果文本带主任务状态并列出全部进行中子任务
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "counts tasks, keeps plan order and previews parallel in-progress tasks" lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-008 reads the newest progress on the active branch and honours clears
- **WHEN** 同一分支上有多个进度条目（含 version 1 旧条目），或最新条目为清空条目/损坏条目
- **THEN** 读取最近的合法条目，清空条目返回 `null`，损坏条目被跳过而继续向上查找，其他分支条目不参与，version 1 旧条目读成单个当前主任务
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "reads the newest progress on the active branch and honours clears" lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-027 a new main task archives the completed one and keeps counts only
- **WHEN** 当前主任务已完成（有子任务时全部子任务 completed，无子任务时主任务 completed）后发送不同标题的新主任务；当前主任务未完成时改标题；标题相同；或连续归档超过上限
- **THEN** 已完成主任务进入历史，只保留标题、completed 状态与子任务完成计数而不含子任务；未完成改标题（含主任务标 completed 但仍有未完成子任务）与同标题更新不产生历史行；历史最多保留最近 100 条
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "archives a completed main task when the next one starts and keeps its counts only" lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-028 update_progress folds history from the branch without the model resending it
- **WHEN** 模型先后调用 `update_progress`：第一次提交已完成的主任务 A 与其全部完成子任务，第二次只提交新主任务 B 与其进行中子任务
- **THEN** 第二次写入的条目与 `progress_update` 事件、`get_state.progress` 都带历史行 A（标题、completed、子任务完成计数，无子任务），当前状态只含 B 与其子任务，模型无需在参数里重发历史
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a new main task archives the completed one in the live state" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-030 version 1 progress entries migrate into a single main task
- **WHEN** 解析 version 1 扁平任务表（带或不带 summary、全部完成、空任务表）或非法 summary
- **THEN** 非空旧任务表迁移为 version 2 的单个当前主任务（标题取 summary，否则进行中或首个任务标题，状态按是否全部完成），空任务表解析为清空 `null`，超长 summary 与未知版本返回 `undefined`
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "migrates version 1 progress entries into a single main task" lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-031 the main task timeline orders history oldest first with green history checks and an expanded current row
- **WHEN** 状态含三条历史主任务与一条当前主任务（含进行中子任务与完成子任务）
- **THEN** 标题与主任务行标题按历史顺序排列为历史 1、历史 2、历史 3、当前主任务；历史行全部带绿色圆形勾且无折叠箭头或旋转图标，当前主任务行带实线空心圆（桌面为 2px 实线 CSS 边框向内加粗，移动端为 12px 1:1 像素实线 SVG 环）且无状态勾；主任务标题常规字重（400）、子任务字号 10.5px 更小、行高 1.3 与行间距更紧凑；当前主任务未完成时标题不淡且左侧为实线空心圆（无 `data-progress-main-complete`），完成后与完成子任务同样变淡且左侧改为绿色圆形勾；当前进行中子任务规则只保留文本颜色，无粗体、背景或高亮边框；完成子任务为绿色圆形勾（保留 `.progress-task-icon-fill` 实心圆样式）且仅进行中子任务旋转；进行中旋转环与待办子任务使用同一 8 点圆环几何（extent 7.6667），保持原始 12px SVG 尺寸（可视外径约 11.5px，与 11.475px 的绿勾一致），占满 12px 图标列并以 `margin-top: 1px` 保持 x=6、y=7px 中心对齐；进行中转圈带 0.9s 线性旋转、蓝色 `--progress-active`（浅色 `#245bce`、深色 `#60a5fa`，不随主题 accent 变化）与透明度渐尾，旋转施加在包裹 SVG 的外层 HTML span 并设 `transform-origin: 50% 50%`，使移动端与缩放页面上的旋转中心保持在圆心（不旋转 SVG 根元素）；待办子任务使用其静帧（相同 8 个圆点坐标、各点等亮度 `opacity=1`、无动画、弱化中性色）；当前主任务未完成时的实线空心圆在桌面为 2px 实线 CSS 边框（`.progress-task-dot`，border-box 向内加粗），移动端（`max-width: 640px`）隐藏桌面圆并显示 12px 1:1 像素实线 SVG 环（`.progress-task-dot-mobile`：`viewBox="0 0 12 12"`、`cx=6`、`cy=6`、`r=5`、`stroke-width=1.5`），两版本外径均为 11.5px（桌面内径 7.5px、移动端保持 1.5px 描边内径 8.5px）且中心 y=7px；子任务列表只有缩进（`margin-left: 18px`，使绿勾左缘与父任务标题文字左缘对齐）没有 `border-left` 竖线
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the main task timeline runs in history order with green history checks and an expanded current row" components/ProgressPanel.test.mjs`

### Requirement: 进度面板显示

`ProgressPanel` SHALL 提供展开完整面板、单行标题栏（收起）、仅显示环形进度的圆球（最小化）三种状态，默认展开。标题栏最右侧 SHALL 是不带展开箭头的 21px 环形进度按钮，其可点击区域 SHALL 扩大为面板右上角 38px×38px 的方形角落区域（与面板上边和右边齐平、圆心距上边和右边各 19px，向左和向下对称覆盖到圆环周围及与面板角落之间的全部空隙；视觉上的 21px 进度环和 26px 悬停/聚焦底座保持原位）；点击该区域任意位置一键进入圆球：圆球外围为 38px 圆形按钮，其外缘与面板上边和右边相切、圆心与标题栏进度环按钮中心重合（距上边和右边 19px），内部 21px 进度环与标题栏进度环尺寸位置完全一致；点击圆球 SHALL 恢复最小化前的可见状态；点击标题栏其它区域 SHALL 在展开与标题栏之间切换；状态与恢复目标 SHALL 记住在浏览器偏好中。桌面端 SHALL 置于转录区滚动消息区右侧同层停靠列顶部（不覆盖消息、不移动滚动条、四周留空、完全不透明，最大 280px，空间不足时先缩小面板宽度并让任务标题换行，最小化时停靠列收成 58px）；移动端 SHALL 保持右上角悬浮且宽度不超过屏幕的 75%（`min(280px, 75vw)`）；展开态与标题栏态 SHALL 完全不透明（不透明底色，悬停/聚焦也不变），仅最小化圆球允许半透明（静止 `opacity: 0.7`，悬停或聚焦时为 1）；桌面端面板在停靠列里始终不透明。展开与收起态的标题栏 SHALL 始终显示当前主任务标题（常规字重 400，不显示粗体），不得改显子任务标题或全部完成文案；计数 SHALL 只统计当前主任务的子任务，全部完成时计数区显示全部完成文案而标题保持主任务标题。展开态显示环形进度、计数、进度条与层次化任务列表：主任务按历史顺序排列，已完成的历史主任务在前（从最早到最新依次排列为单行，左侧显示绿色圆形勾，只有标题，不渲染子任务），当前主任务排在最后并展开（进行中时左侧显示实线空心圆：桌面为 2px 实线 CSS 边框向内加粗，移动端为 12px 1:1 像素实线 SVG 环并保持 r=5、stroke-width=1.5），其子任务按计划顺序缩进展开在其下；当前主任务完成（有子任务时全部子任务 `completed`，无子任务时主任务 `completed`；主任务状态 `completed` 但仍有未完成子任务时不算完成）后，其标题与完成子任务、历史主任务一样变淡为 80% `--text-dim`，左侧实线空心圆改为绿色圆形勾（行带 `data-progress-main-complete="true"`），其子任务仍继续显示在其下；历史主任务与当前主任务之间和其他主任务行使用一致的间距（行内边距 2px 5px、gap 0，不额外加间距或分隔线）；子任务只用缩进体现父子层级（18px 缩进让子任务图标左缘与父任务标题文字左缘对齐），不画竖向引导线；主任务标题（含历史主任务）用常规字重（`font-weight: 400`），子任务字号比主任务小一号（10.5px 对 11px），行高与行间距更紧凑；当前进行的子任务不加粗、不加高亮外框或背景色，仅以蓝色 `--progress-active` 八点旋转环和正文色标识；子任务完成为原来的绿色圆形勾（`--success` 实心圆加细勾）、待办为同一 8 点圆环的静帧（12px SVG，各点等亮度、无动画且弱化中性色）；进行中旋转环与待办静帧保持原始 12px 尺寸（可视外径约 11.5px，与完成绿勾一致），占满 12px 图标列并以 `margin-top: 1px` 保持 x=6 与行内 y=7px 中心，转圈旋转施加在包裹 SVG 的外层 span 并以 50% 50% 为原点以保证移动端中心不偏心；面板高度上限 SHALL 不超过会话可滚动区域高度的一半（由 `--chat-scroll-height` 测得的滚动容器高度计算：`min(420px, calc(var(--chat-scroll-height, 100dvh) / 2))`，移动端 `min(340px, calc(var(--chat-scroll-height, 100dvh) / 2))`），列表或历史总高度超过上限时 SHALL 在面板主体内纵向滚动；任务状态变化或切换到展开态时 SHALL 自动将面板主体纵向滚动到最新的任务区域（底部）；环形进度 SHALL 用实心弧显示已完成比例、从实心弧末端用呼吸切片显示全部进行中任务的合计比例：已完成弧与已完成进度条填充 SHALL 使用与绿勾相同的 `--success` 绿色，进行中切片与进行中段 SHALL 使用蓝色 `--progress-active`（浅色主题 `#245bce`、深色主题 `#60a5fa`），已完成或进行中比例为 0 时 SHALL 不绘制对应圆弧；进行中合计比例低于 0.1（`PROGRESS_RING_MIN_ACTIVE_SHARE`）时 SHALL 改为整个进度环呼吸；进度条 SHALL 用绿色实心填充显示已完成比例、用蓝色呼吸段显示进行中比例；标题栏态保留单行标题与计数；圆球态只渲染进度环；全部完成有完成态，空计划不渲染，工具卡复用任务列表，五种语言文案键集合一致；`prefers-reduced-motion` 下 SHALL 关闭两种呼吸动画、进度条进行中段呼吸与旋转，进行中切片与进度条进行中段保持静态 0.55 透明度。

#### Scenario: SCN-PROGRESS-009 renders the expanded panel in plan order with every task status
- **WHEN** 面板以一份包含三种状态且有两个 `in_progress` 的任务表渲染
- **THEN** 面板默认展开，计数与进度条宽度正确，标题栏显示当前主任务标题，主任务按历史顺序排列：历史主任务在前作为带绿色勾的单行，当前主任务在最后并带实线空心圆，其子任务按提交顺序缩进展开且绿勾左缘与主任务标题文字左缘对齐，每个 `in_progress` 子任务行有旋转图标，子任务间无竖向引导线，不渲染面板名称、副标题或额外缩放图标，最右侧为环形进度按钮
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "renders the expanded panel in plan order with every task status" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-010 a collapsed panel keeps the header and hides the task list
- **WHEN** 面板处于收起状态
- **THEN** 面板处于单行标题栏状态，头部标题区显示当前主任务标题与计数且 `aria-expanded="false"`，最右侧进度环按钮仍在，任务列表不渲染
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a collapsed panel keeps the header and hides the task list" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-011 an all-completed plan shows the complete state
- **WHEN** 当前主任务标记为 `completed` 且其子任务全部 `completed`
- **THEN** 面板带完成态标记，标题保持当前主任务标题，计数区显示全部完成文案，进度条为 100%，当前主任务行带 `data-progress-main-complete="true"`，左侧实线空心圆改为绿色圆形勾（保留 `.progress-task-icon-fill` 实心圆）、标题与完成子任务一样变淡为 80% `--text-dim`，其子任务仍在其下展开，所有子任务行都是 `completed` 状态且显示绿色圆形勾、无旋转图标
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an all-completed plan shows the complete state and all-done label" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-034 a completed main task with unfinished subtasks does not show all done
- **WHEN** 面板渲染一个主任务状态为 `completed` 但子任务含 `completed`、`in_progress` 与 `pending` 的状态（旧条目），或 `progressIsComplete` 读取该状态
- **THEN** 计划不算完成：面板不带 `data-progress-complete`，标题栏计数显示已完成/总数而非全部完成，进度环与进度条显示已完成与进行中比例而不是完成勾，当前主任务行保留实线空心圆、无 `data-progress-main-complete`，进行中子任务继续显示旋转环、待办子任务继续显示旋转环的静态帧；`progressIsComplete` 返回 false
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a completed main task with unfinished subtasks keeps the plan incomplete|a completed main task does not mark unfinished subtasks complete" components/ProgressPanel.test.mjs lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-012 an empty plan renders nothing
- **WHEN** 进度状态被清空（无主任务的空状态）
- **THEN** 面板不渲染任何节点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an empty plan renders nothing" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-013 an update_progress card shows its plan in plan order
- **WHEN** transcript 渲染一个展开的 `update_progress` 工具调用
- **THEN** 卡片显示当前主任务行与其按计划顺序排列的子任务行，不显示原始 JSON 参数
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
- **THEN** 桌面端面板位于转录区滚动消息区右侧的同层停靠列顶部，与消息列留出 20px 空隙，不覆盖消息、不移动滚动条且完全不透明，最大宽度 280px、空间不足时先缩小面板宽度并让任务标题换行；移动端面板留在转录区右上角悬浮停靠区且宽度不超过 75vw（`min(280px, 75vw)`）；移动端展开与标题栏态不透明，仅最小化圆球静止 `opacity: 0.7`、悬停/聚焦为 1
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "desktop docks the progress panel beside the messages and mobile keeps the floating dock" components/ChatWindow.progress-panel.test.mjs`

#### Scenario: SCN-PROGRESS-017 the minimize button collapses straight to the circle and the circle restores the previous mode
- **WHEN** 面板处于展开或标题栏状态，用户点击标题栏最右侧进度环按钮后再点击圆球按钮；或点击标题栏其它区域
- **THEN** 标题栏右上角 38px×38px 方形区域任意点击都触发进度环按钮并一键进入圆球态（包括圆环与面板上/右角落之间及向左、向下对称扩出的区域）；38px 圆球外缘与面板上边和右边相切、圆心与标题栏进度环按钮中心重合（距上边和右边 19px），内部 21px 进度环与标题栏进度环尺寸位置完全一致；点击圆球恢复到最小化前的状态（展开仍回展开，标题栏仍回标题栏）；点击标题栏该 38px 方形区域之外的其它区域只在展开面板与标题栏之间切换
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the header toggle flips expanded and collapsed while minimize restores its previous mode|the minimized circle and header minimize button share one centre" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-023 the ring and meter show completed progress plus the active share
- **WHEN** 面板渲染一份 4 任务计划（2 个 `completed`、1 个 `in_progress`、1 个 `pending`），以及多个任务并行 `in_progress` 或当前任务完成后的计划
- **THEN** 环形进度以 50% 绿色（`--success`）实心弧加 25% 蓝色（`--progress-active`）从实心弧末端开始的呼吸切片（类 `is-active is-active-slice`，切片 dash 为 25% 周长、偏移等于实心弧长度），进度条为 50% 绿色实心填充加 left 50% width 25% 的蓝色进行中段；多个进行中任务合并为一个切片比例；任务完成后进行中切片消失、实心弧变为 75%
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the ring shows completed progress plus a breathing share for the active task" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-024 a tiny active share breathes the whole ring and stays distinct at rest
- **WHEN** 进行中任务的合计比例为 10%（10 个任务中的 1 个）、1/11 或 5%（20 个任务中的 1 个）
- **THEN** 10% 仍使用进行中切片呼吸（`is-active-slice`）；低于 0.1 的 1/11 与 5% 改用整环呼吸（`is-active-ring`），但仍绘制与比例相符的进行中圆弧和进度条进行中段；进度条进行中段始终呼吸；`prefers-reduced-motion` 下关闭整环呼吸、切片呼吸、进度条进行中段呼吸与旋转，进行中切片与进度条进行中段保持 0.55 透明度，蓝色进行中段仍与绿色实心完成弧区分，且不绘制比例为 0 的圆弧
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a tiny active share falls back to breathing the whole ring" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-025 the header names the current main task in every visible mode
- **WHEN** 面板以主任务标题与进行中子任务标题不同的状态在展开、收起与完成态渲染
- **THEN** 标题栏显示当前主任务标题而不是进行中子任务标题；子任务标题只出现在展开列表；全部完成时标题仍为当前主任务标题，计数区显示全部完成文案
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the header names the current main task in every visible mode" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-026 the list nests the current main task's subtasks under it and keeps archived main tasks as single rows
- **WHEN** 状态含当前主任务（两个子任务）与两条历史主任务
- **THEN** 历史主任务按最早到最新依次排列在前，各渲染为带绿色圆形勾的标题单行（无折叠箭头、不渲染其子任务或状态行）；当前主任务排在最后，带实线空心圆并在其下缩进展开子任务列表；历史与当前主任务行距与其他主任务行一致、不额外加间距或分隔线；子任务缩进不依赖竖向引导线，绿勾左缘与主任务标题文字左缘对齐；工具卡只显示当前主任务行与其子任务
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the list nests the current main task's subtasks and keeps archived main tasks as single rows" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-029 the panel body scrolls when the plan outgrows its height
- **WHEN** 当前主任务含 40 个子任务与 30 条历史主任务
- **THEN** 全部行都在唯一的 `.progress-panel-body` 内，面板本身受不超过会话可滚动区域一半的高度上限限制（`min(420px, calc(var(--chat-scroll-height, 100dvh) / 2))`，移动端 `min(340px, calc(var(--chat-scroll-height, 100dvh) / 2))`），主体 `min-height: 0` 且 `overflow-y: auto` 纵向滚动；任务状态变化或切换到展开态时主体自动滚动到底部最新任务区域，工具卡列表也保留 `max-height: 260px` 的滚动上限
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the panel body scrolls when the plan outgrows its height" components/ProgressPanel.test.mjs`

### Requirement: 进度任务区间锚点与跳转

服务端在读取活跃分支进度时 SHALL 派生仅用于页面跳转的 `anchors`（`mainTask`、与 `tasks` 对齐的 `tasks[]`、与 `history` 对齐的 `history[]`，缺失位置为 `null`），随 `progress_update`、`get_state`、会话快照与上下文路由下发；持久化的 `pi-web:progress` 自定义条目 SHALL NOT 写入 `anchors`。主任务与归档历史主任务锚点 SHALL 指向触发该主任务创建的用户消息：当前主任务 `mainTask` 为首次创建该主任务的进度快照之前活跃分支上最近一条 user 角色消息条目，主任务未完成时改名或后续快照保持已记录的触发消息，新主任务归档旧主任务时归档旧主任务的触发消息并取新快照前最近一条用户消息；创建该主任务的快照之前没有用户消息时回退到该主任务创建调用的执行区间起点（包含 `update_progress` 调用的 assistant 消息条目之后活跃分支上的第一条可渲染消息，没有后续消息时回退到包含该调用的 assistant 消息条目）。子任务锚点以任务执行区间起点为准：由 `update_progress` 调用开始的子任务，起点为包含该调用的 assistant 消息条目之后活跃分支上的第一条可渲染消息（assistant/user 消息或 compaction/branch_summary），没有后续消息时回退到包含该调用的 assistant 消息条目；完成任务 SHALL 延续其最近一次 `in_progress` 区间的起点；未观察到 `in_progress` 就转为 `completed` 的任务，若将其标为 `completed` 的 assistant 调用消息本身还包含除 `update_progress` 外的其它工具调用（工作就在该消息内发生），SHALL 锚定到该调用消息，否则 SHALL 回退到上一进度快照的工作窗口起点（即上一 `update_progress` 调用之后的第一条可渲染消息），仅在没有上一快照或其无标记时才回退到将其标为 `completed` 的调用消息；进行中子任务 SHALL 为最近一次进入 `in_progress` 的调用起点；待办任务为 `null`；归档历史主任务 SHALL 记录被归档主任务创建时的触发用户消息（无用户消息时回退其执行区间起点）；主任务未完成时改名 SHALL 保留已记录的触发用户消息，新主任务归档旧主任务时 SHALL 丢弃旧子任务锚点；没有对应工具调用的 settle 收尾条目 SHALL 保留已携带的锚点；清空条目 SHALL 重置锚点；`parseProgressState` SHALL 保留合法 wire anchors 并忽略非法 anchors 而不丢弃进度状态。进度面板在存在跳转回调与有效锚点时 SHALL 把历史主任务行、已完成/进行中子任务行和当前主任务行渲染为带 `data-progress-anchor` 的可点击按钮，待办子任务行与工具卡的 `ProgressTaskList` SHALL 保持不可点击；点击后会话 SHALL 定位到锚点消息并高亮，必要时展开折叠的 Process details、顺序加载更早历史页直到找到目标（已加载条目只扩大渲染窗口），会话切换或卸载 SHALL 中止加载，找不到目标时 SHALL 保持视图不变。

#### Scenario: SCN-PROGRESS-035 derives execution interval anchors and parses wire anchors
- **WHEN** 活跃分支依次包含创建/归档主任务前的用户消息、开始/完成子任务的 `update_progress` 调用及其后的工作消息、归档历史主任务、主任务未完成时改名、无工具调用的 settle 收尾、清空条目，以及带 `anchors` 的 wire payload 或非法 anchors
- **THEN** 主任务与归档历史主任务锚点指向创建各自主任务前的最近一条用户消息（主任务未完成时改名或后续快照保留原触发消息，新主任务归档旧主任务时归档旧触发消息并取新触发用户消息，创建前没有用户消息时回退创建调用后的区间起点），子任务锚点按执行区间起点对齐：后续第一条可渲染消息优先、无后续时回退调用消息，完成的子任务延续其进行中起点，新主任务不继承同标题旧子任务锚点，settle 收尾保留已携带锚点，待办为 `null`，清空重置锚点（清空后的新主任务重新取其触发用户消息）；`parseProgressState` 保留合法 anchors（含 JSON 后的 `null` 项）并忽略非法 anchors 而不拒绝计划，会话快照与上下文路由按 `leafId` 返回对齐的锚点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "derives execution interval anchors|parses wire anchors|snapshot and context routes attach progress interval anchors" lib/progress.test.mjs app/api/sessions/progress-route.test.mjs`

#### Scenario: SCN-PROGRESS-036 live progress_update and get_state carry wire anchors without persisting them
- **WHEN** 模型在一轮里两次调用 `update_progress` 更新同一份计划后运行结束，页面收到实时 `progress_update` 并读取 `get_state`
- **THEN** 实时事件与 `get_state` 的进度都带 `anchors`（主任务锚定到触发该计划的用户消息并在两次更新间保持不变，首次子任务调用回退到其 assistant 调用消息，第二次更新后子任务延续各自进行中起点），而持久化的 `pi-web:progress` 条目数据不含 `anchors`
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "update_progress persists the plan, relays progress_update, and get_state reports it" lib/progress-extension.integration.test.mjs`

#### Scenario: SCN-PROGRESS-037 completed and running task rows link to their interval start anchors
- **WHEN** 面板以带 `anchors` 的状态渲染，提供跳转回调，或缺少回调/锚点，或工具卡复用任务列表
- **THEN** 历史主任务行、已完成与进行中子任务行和当前主任务行渲染为带 `data-progress-anchor` 的按钮且保留原图标与标题结构，待办子任务行不渲染按钮；没有回调或没有锚点时保持原纯文本标记；工具卡列表不可点击；`.progress-row-link` 为撑满行宽的无边框按钮，悬停标题下划线、键盘聚焦有可见 outline
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "completed and running task rows link to their interval start anchors" components/ProgressPanel.test.mjs`

#### Scenario: SCN-PROGRESS-038 progress task links jump the transcript to their anchor entry
- **WHEN** 用户点击面板中带锚点的任务行，目标条目已加载或位于更早的分页历史中
- **THEN** 桌面与移动端面板都收到 `jumpToProgressAnchor` 回调；已加载目标只扩大渲染窗口并设置待跳转条目；未加载目标顺序分页直到某页包含目标，再扩大渲染窗口，找不到目标保持视图不变；跳转布局副作用等待条目加载并定位 `[data-entry-id]`，必要时扩大窗口或展开包含目标的折叠 Process details，找到后 `scrollToMessage` 滚动并闪烁高亮后清除待跳转；会话切换与卸载中止控制器并清除待跳转
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "progress task links jump the transcript to their anchor entry" components/ChatWindow.progress-panel.test.mjs`

#### Scenario: SCN-PROGRESS-040 batched completions anchor at the work window or the completing marker
- **WHEN** 任务在上一快照仍为 `pending`，在后续快照被一次性批量标为 `completed`（没有观测到其 `in_progress`），包括跨过一次只完成其他任务的中间快照、完成调用消息同时携带实际工作工具调用，以及首个快照即已完成的任务
- **THEN** 完成调用消息只含 `update_progress` 时，批量完成的任务锚点取上一快照的工作窗口起点（上一 `update_progress` 调用后的第一条可渲染消息，即该批工作实际发生区间的起点）而不是完成调用消息；跨中间快照时取紧邻的前一快照窗口；完成调用消息还携带其它工具调用（例如与 `update_progress` 并行的 `bash` commit）时，该类任务的锚点取该完成调用消息，已在上一快照 `in_progress` 的任务仍保留自己的工作窗口起点；首个快照即已完成的任务仍回退到该快照的调用消息；主任务与归档历史行锚点仍按触发用户消息；路由测试中对应子任务与主任务/历史行的锚点同步为新规则
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "batched completions anchor at the work window or the completing marker" lib/progress.test.mjs`

#### Scenario: SCN-PROGRESS-041 main task and history rows jump to their triggering user message
- **WHEN** 活跃分支包含多个用户消息与由 `update_progress` 创建、改名、归档的主任务，以及一个之前没有用户消息的主任务快照
- **THEN** 当前主任务与每个归档历史主任务行分别锚定到触发它们创建的用户消息（主任务未完成时改名或中途的新用户消息不改变其触发锚点，新主任务取创建它的最近用户消息，归档行保留旧主任务的触发用户消息），创建快照之前没有用户消息时回退到创建调用的区间起点；子任务锚点不受影响
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "main task and history anchors point at the triggering user message" lib/progress.test.mjs`

### Requirement: 子代理委派的进度更新

`update_progress` 的 prompt guidelines SHALL 明确要求：把子任务委派给 `Agent` 子代理前先把该子任务标为 `in_progress`，子代理完成/回报（前台结果或后台通知）后立即调用 `update_progress`，把已完成委派子任务标为 `completed` 并把下一个子任务标为 `in_progress`，且不得让委派子任务长时间保持 `pending` 后一次性补标。进度扩展 SHALL 在顶层 `tool_result` 的 `details.kind === "pi-web-subagent"` 结果上追加定向 `<progress-reminder>`：终态（`completed`/`failed`/`aborted`/`interrupted`）结果在计划未完成时提示子代理刚完成、立即更新进度并回显当前完整计划；`Agent` 启动的非终态结果在计划未完成时提示先标记被委派子任务 `in_progress`；追加时 SHALL 保留原结果的 `structuredContent` 并重置普通提醒计数；计划已完成或不存在、嵌套调用（`parentToolCallId`）与 `reminders: false` 时 SHALL 不追加定向提醒。

#### Scenario: SCN-PROGRESS-039 subagent delegation guidance and targeted reminders
- **WHEN** 扩展注册 `update_progress`，或顶层 `tool_result` 返回 `details.kind === "pi-web-subagent"` 的结果（前台完成、后台启动、计划已完成、无计划、嵌套调用或 `reminders: false`）
- **THEN** guidelines 要求委派子任务给 `Agent` 前标 `in_progress`、子代理完成/回报后立即更新进度（覆盖前台结果与后台通知）、不把委派子任务留待最终一次性补标；完成的子代理结果在计划未完成时追加提醒要求立即更新进度并保留 `structuredContent`，`Agent` 后台启动结果追加提醒要求先标 `in_progress`；计划完成/不存在、嵌套调用和 `reminders: false` 不追加；追加定向提醒后不重复追加普通提醒
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "subagent guidance asks for progress updates around delegation|a subagent result reminds the model to update an open plan" lib/progress-extension.test.mjs`
