# Context insight 面板成为原生功能

## Why

`pi-web-context` 是一个 pi 扩展：它靠 `pi-web/v1/claim-ui` 把面板塞进沙箱 iframe，靠 64 KiB 的
消息把数据送过去，靠扩展的 status bar 放一个 📊 入口。三处限制直接决定了体验：

- 数据装不下。62 个请求、200 个事件之后的会话只能送最新 64 个请求，面板底部还要写一行「还有
  N 步没画」；浏览器每次最多 100 条、正文截到 1200 字符。
- 不是原生 UI。面板在 iframe 里，拿不到 pi-web 的主题 token 和字体，宽度是固定的，不能用原生
  的滚动条、拖拽与键盘快捷键；标题取 TUI 第一行，永远是英文，卡片自己读 `card.locale` 并带一个
  `中文/EN` 开关，不跟随 pi-web 的语言设置。
- 每次重绘把整包 props 重新编码送一遍，点了哪一行要经由 postMessage 绕一圈。

## What Changes

把面板作为 fork 的原生功能收进 pi-web（和 git history 面板同一个去处，上游 `CONTRIBUTING.md`
明确把 commit history 这类功能列为 out of scope）：

- 数据层 `lib/context-panel/analysis.ts` 原样搬入，按原生场景放宽限流：步数不截断（时间线画活跃
  分支的全部步）、200 事件 / 文件 / 命令、512 KB 浏览器预算、正文 4000 字符。
- 新路由 `GET /api/sessions/[id]/context-panel`：活会话用 wrapper 的 `getContextUsage` 与活动工具，
  只读会话读文件、model runtime 和会话 system 消息里 pi 写下的 `toolsAdded`。
- 原生 React 面板 `components/ContextPanel.tsx` + `components/context-panel/*`，保留卡片的
  `data-ci` 钩子；样式换成 `app/context-panel.css` 的主题 token。
- 融合进 pi-web 原生的会话面板：顶栏统计按钮打开的那个 popover，原有的 Session info / Project
  info / Messages / Tokens 行保留在上，上下文洞察的九张卡片接在下面。没有 `/context` 命令，
  没有单独的右栏标签，也没有弹层里的跳转行。
- 面板的五种语言文案放在 fork 自己的 `lib/context-panel/copy.ts`，跟随 pi-web 的 locale，去掉
  面板里的语言开关。

## Capabilities

### New Capabilities

- `context-panel`: 会话的上下文透视：活跃分支的回放（统计、token、计时、当前占用、时间线、上下文
  浏览器、事件、文件活动、命令执行），嵌在 pi-web 原生的会话面板里。

### Modified Capabilities

无。

## Impact

- 新增 `lib/context-panel/**`、`components/ContextPanel.tsx`、`components/context-panel/**`、
  `app/context-panel.css`、`app/api/sessions/[id]/context-panel/route.ts` 和四份测试。
- 改动上游文件：`components/AppShell.tsx`（会话面板里嵌 ContextPanel）、`app/layout.tsx`（引入
  样式）、`AGENTS.md`（末尾 fork 块）。三条小改动，同步时按 `docs/agents/context-panel.md` 核对。
- `pi-web-context` 扩展继续为 pi CLI 的 TUI 保留；在 pi-web 里它的 `claim-ui` 卡片不再触发。
