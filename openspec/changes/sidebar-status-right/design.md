# Design

## Context

动机见 `proposal.md`，行为契约见 `specs/session-sidebar/spec.md`。会话行标题前没有状态槽（`padding-left: 20px`）；右列 `.session-tree-meta` 是窄槽。行的子元素依次是链接/按钮 `.session-tree-main`、操作 `.session-tree-actions`、以及本次新增的行末状态槽 `.session-tree-status`。选中行始终显示 ⋯，悬停/聚焦显示操作；若状态留在右列或链接内，它会出现在 ⋯ 左侧，无法贴住行最右端。

## Goals / Non-Goals

**Goals:**

- 项目名/时间始终显示在右列；状态标识作为行最后一个元素，位于操作按钮之后、贴住行最右端。
- 运行 spinner、未读蓝点、等待输入琥珀点保持原有形象和优先级（等待输入 > 运行 > 未读）。
- 可见标记 `aria-hidden="true"`，链接/按钮内保留 `sr-only` 状态标签。
- hover/focus 只隐藏右列归属给操作让位，状态始终保留；标题 20px 对齐；accent 只染 spinner。

**Non-Goals:**

- 不改状态判定、排序、折叠摘要与 favicon 徽标。
- 不改右列文字格式、tooltip 文案、API 或扩展接口。

## Decisions

### 1. 状态槽移出链接/右列，作为行最后一项

`SessionTree.tsx` 仍按优先级算出 `statusNode`/`statusState`/`statusTitle`/`statusLabel`，以及 `contextNode`（pinned/recent 项目名，其余短时间）。`mainContent` 只包含标题、分支、`.session-tree-meta` 归属和 `sr-only` 状态标签；`.session-tree-status` 移到行 JSX 末尾：

```tsx
{!status.transient && <span className="session-tree-actions">…</span>}
{statusNode !== null && (
  <span className={`session-tree-status ${statusState}`} title={statusTitle} aria-hidden="true">
    {statusNode}
  </span>
)}
```

DOM 顺序为 `main → actions → status`，因此选中行显示 `项目名 ⋯ spinner`，悬停显示 `操作 状态`；操作区始终位于状态槽左侧。点击状态图标冒泡到行选择逻辑，与点击行内空白一致。

### 2. CSS：右列只放归属，状态槽行末贴右

`.session-tree-meta` 恢复纯归属（移除 `gap: 5px`，保留 `display:flex; flex:none; align-items:center; justify-content:flex-end; min-width:26px; color: var(--text-dim)` 等）。`.session-tree-status` 为 12×12 槽并增加 `margin-left: 5px`，保持 `justify-content: flex-end` 与 `.is-running { color: var(--accent); }`。`margin-left` 提供与归属或操作按钮之间的间隔（最后一个操作按钮自带 `margin-right:-2px`，净间距 3px）；状态槽无负外边距，右边缘即行的 4px 内边距处。

### 3. Hover/focus 与新结构

普通行在 hover 与 `:has(:focus-visible)` 隐藏 `.session-tree-meta`，把右列让给归档快捷按钮；运行行没有归档快捷按钮（运行中的 family 不能归档），因此保留 `.is-running:hover / :has(:focus-visible) / :focus-within .session-tree-meta { display: flex }` 例外，悬停/聚焦时项目名或时间仍显示在 ⋯ 旁。状态槽不受任何 hover/focus 规则影响，始终保持在操作右侧最右端。移动端保留 `:hover / :has(:focus-visible) / :focus-within` 显示归属的规则。可见状态节点 `aria-hidden="true"` 避免重复朗读；链接/按钮内的 `sr-only` 标签提供状态的可访问名称。reduced-motion 继续停掉 spinner 与圆点呼吸动画。

### 4. 文档与测试

`docs/agents/session-sidebar.md` 更新 recent 行说明、右列归属与状态槽（操作之后、行最右端、sr-only 标签、hover 只隐藏归属）及行最右项贴 4px 内边距。`SessionTree.test.mjs` 覆盖状态槽在操作之后的 DOM 顺序（含选中行）、CSS 对齐/间距、优先级、hover/focus 不隐藏状态、accent 归属与改名/删除确认无状态。

## Risks / Trade-offs

- [状态槽成为行独立子元素，点击它不再触发链接默认行为] → 行级 `onClick` 仍选中该会话；状态槽无交互控件。
- [新增 `sr-only` 标签与可见节点重复] → 可见槽 `aria-hidden="true"`，屏幕阅读器只读链接内的标签。
- [选中/悬停时操作按钮左移以给状态让位] → 状态槽始终最右是用户明确要求，操作紧邻其左，项目名/时间保留在右列。
