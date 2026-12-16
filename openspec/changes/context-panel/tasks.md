# Tasks

## 1. 数据层与路由

- [x] 1.1 `lib/context-panel/analysis.ts` 搬入，限流放宽到原生值，原 13 条测试更新后全绿
- [x] 1.2 `GET /api/sessions/[id]/context-panel` 组装载荷（活会话 wrapper / 只读文件 + `toolsAdded`）
- [x] 1.3 路由测试三条全绿（载荷、selected、404）

## 2. 原生面板

- [x] 2.1 `components/ContextPanel.tsx` 壳 + 九张卡片组件，保留 62 个 data-ci 钩子（除 lang）
- [x] 2.2 `lib/context-panel/copy.ts` 五种语言；`lib/context-panel/format.ts` + 测试
- [x] 2.3 `app/context-panel.css` 全用主题 token，390 px 与 320-520 px 面板宽
- [x] 2.4 `components/ContextPanel.test.mjs` 九条测试全绿

## 3. 原生入口

- [x] 3.1 `/context` 内置命令：`BUILTIN_SLASH_COMMANDS` + `useAgentSession` 拦截 + 斜杠面板同名去重
- [x] 3.2 Session info 弹层加 `Context insight` 行（值 = 当前占用），点开同一标签
- [x] 3.3 `TabBar` kind `context`、`AppShell` 标签开关与渲染、`ChatWindow` 透传
- [x] 3.4 `chat.commandContext` 进五个语言包；`app/layout.tsx` 引入样式

## 4. 门禁

- [x] 4.1 13 条 `VERIFY` 逐条跑通
- [x] 4.2 13 条反证见证物（破坏一处 → 目标红 → 其余绿 → 还原复绿）
- [x] 4.3 `ledger.py --change context-panel --check` 退出 0
- [x] 4.4 `tsc --noEmit`、全 suite（除既有的 npmrc 环境失败）通过

## 5. 并进原生会话面板（去掉 /context 与独立标签）

- [x] 5.0 `/context` 内置命令、`chat.commandContext`、`context` 标签与 Session info 跳转行全部撤掉；卡片嵌进顶栏统计 popover（`session-info-context`）

## 6. 部署验证

- [x] 6.1 部署副本重建后，手机视口探针：顶栏统计 popover 里九张卡渲染真实数据
- [x] 6.2 提交到 `feat/context-panel`，再合并回 fork 的 `main`（ff 合并至 `e31d88ad`）

## 7. 对齐 dsh-context 的仪表盘（含移动端）

- [x] 7.0 九张卡改成 dsh-context 仪表盘：KPI 彩色格、圆环+图例、分段条、chip 筛选、固定高滚动列表、时间线柱顶旗标与选中步指标、Browser 步选择器与分组卡、Commands 双栏摘要/程序条；新增 `topTools`/`billedSplit`/`timingParts`/`sortFiles`/`sortCommands` 与 26 个五语种文案键
- [x] 7.1 宽屏两列（Browser 卡绝对定位填满右列、卡内滚动）；窄屏/手机单列，KPI 2 列，Browser 卡限高 560 卡内滚动，主行 `flex-wrap: nowrap`
- [x] 7.2 `tsc`、`npm run lint`、31 条相关测试全绿；桌面 1440 与手机 390 截图与 dsh-context 对照；交互探针（时间线柱选中、Browser 分组折叠、文件/命令展开、Stats 跳转 Browser）
- [x] 7.3 用户反馈四项修复：标题底色并入 popover（`var(--bg-panel)`）；零实测 usage 的步按估算柱高画（不再留空）；Browser 正文 512 KB 公平预算（system/skills/tools 先满，其余每项都有预览）；清除 popover 入场动画残留的 `filter: blur(0)`/`will-change` 位图层（文字变清晰）
- [x] 7.4 时间线里直接画出压缩事件：柱顶 `⤓ Compact ±delta` 药丸 + 贯穿柱区的虚线（`compaction-flag`/`compaction-line`），选中该列时步骤摘要里加 `⤓ Compact · before ≈X · ±delta` 药丸（`compaction-detail`）；纯函数 `compactionTag`/`compactionTooltip` 带测试
- [x] 7.5 概览按钮改为把时间线本身缩放到卡片宽度（对齐 dsh-context 的 fit 视图）：`fitAreas` 把整段范围画成堆叠矢量面（总量/增量），悬停光标+读数、选中竖线、方向键/点击选步、压缩标记保留；移除独立缩略条 ribbon
- [x] 7.6 分类配色对齐 dsh-context 的 Tailwind-v4 调色板（`CAT_COLOR` 九色；Token Stats 的 Tool Calls/Answers/Reasoning 与 Timing 的 model/tool/other 也按 dsh 卡内配色），加配色回归测试
- [x] 7.7 Browser 的「估算」改为整窗估算（live 用 `current.total`，钉住步用 `step.cats` 和），不再只加已列出的行；窗口行上限 400→1000（该会话 516 项全部列出）；`truncated` 文案写清 `{n} of {total}`
- [x] 7.8 时间线首次打开默认选中概览（fit 视图），按钮 `aria-pressed="true"`；测试断言默认渲染 fit 图与压缩标记、不渲染滚动柱与刻度
- [x] 7.9 时间线覆盖活跃分支的全部步：去掉 500 步截断、`droppedSteps` 字段与「更早的 N 步未在图上」五语种文案；SCN-CONTEXT-PANEL-006 的回归测试用 600 步会话断言首尾步都在载荷里
