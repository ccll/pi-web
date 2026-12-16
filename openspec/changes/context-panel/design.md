# 设计

## 数据在服务端算，客户端只画

`buildPanel()` 是纯函数，输入是一个分支、模型、设置和工具清单。把它放在路由里算，客户端拿到
的就是一个已经成型的 `PanelProps`：没有 64 KiB 的消息边界，不需要每次重绘重新编码整包，也不
需要把回放逻辑放进浏览器包。

限流从「装进消息」改成「一个响应别太大」：步数不设上限（活跃分支的每一步都在载荷里）、
200 事件 / 文件 / 命令、512 KB 浏览器预算、正文 4000 字符。原来 64 步 / 8 KB 的数字在
`analysis.test.mjs` 里各有断言，随新数字更新。

## 活会话与只读会话取不同的源

| 字段 | 活会话（wrapper 在内存） | 只读会话（读文件） |
|---|---|---|
| 分支 | `sessionManager.getBranch()` | 同左 |
| 模型与窗口 | `inner.model`（contextWindow / maxTokens） | 会话 settings 的 model + model runtime |
| 占用 | `inner.getContextUsage()` | 最后一条 assistant usage 的 prompt 侧之和除以窗口 |
| 推理档位 | `agent.state.thinkingLevel` | `getSessionSettings().thinkingLevel` |
| 工具 | `getAllTools()` 过滤活动工具 | 系统消息里的 `toolsAdded` |
| compaction | `settingsManager.getCompactionSettings(model)` | 同左 |

只读会话的占用是「最后一次 usage 之和 / 窗口」，与 pi 自己的投影估算在压缩后会差一点点；面板
把估算一律标 ≈，所以这两种来源不会混成一个数字。

## 面板是原生 React，保留 data-ci 钩子

九张卡片的交互（时间线 Total/Delta、step/turn、Overview、钉住列；浏览器搜索/排序/DNA/展开；
事件与文件筛选；命令 failed-only；跳转按钮）全部保留，DOM 钩子 `data-ci` 原样带着，现有浏览器
验证脚本只需改入口选择器。样式从卡片里的 STYLE 字符串改成 `app/context-panel.css`，只用
`app/globals.css` 的主题 token；混合测宽 390 px 与 320-520 px 面板宽。

## 语言表不进上游语言包

面板有一百多条文案。塞进 `lib/i18n/messages/*.ts` 会让五个上游文件各多一百多行，每次同步都和
上游的 12/200 改动频率对撞。原生收益是「跟随 pi-web 的语言设置」，不是「文案必须放同一个文件」，
所以放在 fork 的 `lib/context-panel/copy.ts`，按 pi-web 的 `Locale` 索引，zh-TW / ko / ru 这次
补齐。`chat.commandContext` 是唯一的公共 key，一行一个语言包。

## 入口：并进原生的会话面板

pi-web 顶栏的统计按钮打开一个会话面板 popover：三列网格，Session info、Project info、Messages、
Tokens。上下文洞察就接在这几行下面，`AppShell.tsx` 里同一个 `sessionStats` 分支返回一个
`<>`：先原来的网格，再 `.session-info-context` 里渲染 `<ContextPanel sessionId={sessionStats.sessionId}>`。

- 没有 `/context` 命令：`BUILTIN_SLASH_COMMANDS`、`useAgentSession` 的 builtin 分支、五语种的
  `chat.commandContext` 全部不加；斜杠菜单里不出现本地面板命令。
- 没有单独的右栏标签：`TabBar` 不加 `context` kind，`AppShell` 不存标签状态，`panelTabs` 不记条目。
- 没有弹层里的跳转行：面板就是入口，弹层本身已经打开。
- 会话面板原本在 `sessionStats` 为空时显示 “Send a message or run /session”；这条门保留，新
  composer 还没有会话时照旧提示。
- 宽屏时 `.session-info-context` 把卡片限到 640px，手机/窄面板仍是全宽（容器查询按 `.ci` 自身宽度）。

## 刷新

面板每次挂载、`explorerRefreshKey` 变化（agent 结束与工具结束时 AppShell 会加一）、点 ↻、以及
会话运行中每 2 秒且页面可见时重新取。没有开第二条 SSE：会话事件流与租约由 `useAgentSession`
独占，再连一条会抢租约。

## 取舍

- 只读会话的占用是近似值，见上表。
- 卡片里的 `中文/EN` 开关按「跟随原生语言」移除；想临时换语言用 pi-web 的设置。
- 时间线画活跃分支的全部步（旧扩展的 64 步上限和初版的 500 步上限都已移除）；载荷只随步数
  线性增长。

## 视觉对齐 dsh-context

九张卡不是列表而是仪表盘：`.ci-row` 行内卡片 `flex: 1 1 min(360px,100%)`，宽面板两列、窄于 734px 自动单列。
Stats（6 个 KPI 彩色格 + 两列 ledger chip）、Tokens/Timing（圆环 + 彩色图例，环心写实测总数/整段时长）、
Current（大号占用 + 分段条 + 两列图例）、Timeline（柱顶旗标 + 选中步指标药丸 + 组成图例）、Browser（步选择器、
prev step/turn、Total/Delta、Estimated/Actual、分组卡与展开条目）、Events/Files（320px 卡内滚动列表 + chip 筛选 +
排序药丸）、Commands（左栏 Summary/Attention/Program 条 + 右栏筛选排序与可展开行，560px 卡内滚动）。

Browser 与 Current+Timeline 同行的关键是右列不撑高：主行用 `display:grid` 双列，Browser 卡 `position:absolute; inset:0`
填满右列并在卡内滚动（dsh-context 用 JS 量左列高度写 max-height）；窄屏单列时改回静态流并限高 `min(70dvh,560px)`，
主行 `flex-wrap: nowrap`（纵向 flex + wrap 会让 Chrome 把第一列算高一倍）。

## 实测细节修正

- 有请求的 provider usage 全为 0（被中断/无用量）时 `prompt=0`，时间线柱高改用该步 `cats` 估算和（tooltip 写 ≈ estimated），`deltaPrompt` 置空；有实测的步不变。
- Browser 正文预算 512 KB：`system`/`skills`/`tools` 先取满（每项 ≤4000 字符），其余项平分剩余（每项至少一段预览），短项结余再回填被截断项，最后才裁切加 `…`。
- 会话 popover 的入场动画以 `both` 停在 `filter: blur(0)` 且常驻 `will-change`，Chrome 把整块 raster 成一张图导致发糊；`context-panel.css` 在 `:has(.session-info-context)` 时清掉 `animation-fill-mode`/`filter`/`will-change`（保留动画）。
- 粘性标题背景用 `var(--bg-panel)` 与 popover 同色。

## 时间线上的压缩事件

`props.events` 里的 `compaction` 事件按 `step` 建索引；该步的列（`flags` 含 `compaction`）在柱顶画
`⤓ Compact ±delta` 药丸（`compaction-flag`，title 写 `Compact · before ≈X · ±delta`）并在柱区画一条
虚线（`compaction-line`）；选中该列时 `brief` 的指标药丸行追加 `compaction-detail`。其余旗标（✎/◆/◇/✦）
仍用顶部小字形，`compaction` 不再挤进字形串。

## 概览 = 把时间线缩放到视图宽度

`overview` 打开面板时默认选中，直接显示整段范围的 fit 图；关掉后回到原来的横向滚动柱图。
`overview` 不再新增第二条图：`fitAreas(columns, mode)` 把全部列压成 `viewBox 0 0 1000 112` 的
堆叠多边形（总量按分类占比；增量按中线上下分带），`preserveAspectRatio="none"` 铺满卡片宽度，
矢量清晰不需要横向滚动；悬停画光标与 `Step N · 143k` 读数，点击按 x 比例选最近的列，方向键/Home/End
同样可选，选中画竖线；压缩药丸与虚线、以及 Step/Turn、Total/Delta 全部保留。窄屏同样适配。

## 配色对齐

`CAT_COLOR` 直接用 dsh-context 的 Tailwind v4 色（oklch 换算成 sRGB）：system #{615fff}（indigo-500）、
tools #{fe9a00}（amber-500）、skills #{ff6900}（orange-500）、injected #{ad46ff}（purple-500）、
user #{00c950}（green-500）、assistant #{2b7fff}（blue-500）、toolResults #{00bba7}（teal-500）、
images #{90a1b9}（slate-400）。我们比 dsh 多拆出的 toolCalls 桶用 dsh 调色板里未占用的
violet #{8e51ff}；Token Stats 单独用 dsh 卡内色：Tool Calls teal、Answers pink #{f6339a}、Reasoning violet；
Timing 用 blue / teal / slate-400 对应 model / tool runs / overhead。

## Browser 的估算与实测

`Estimated` 是整窗的固定密度估算（chars/4，图片 1200/张）：live 取 `current.total`，钉住步取该步
`cats` 和；`Actual` 是 provider 实测（`usage.tokens` 或该步 `prompt`）。两者差主要来自启发式本身
（中文/代码/JSON 的词元密度高于 4 字符/词元，dsh-context 同样标注此限制），之前还叠加了我们把窗口
行上限设 400、该会话 516 项只列 400 项导致估算少算 116 项；现上限提到 1000 并改用整窗估算。
