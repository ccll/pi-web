# Proposal

## Why

左侧栏会话行的右列是单槽：状态（等待输入 / 运行中 / 未读）优先，没有状态时才显示归属（pinned、recent 行的项目名，group、archive 行的时间）。因此在 recent 等跨项目视图里，运行中的行只显示 spinner，看不出分属哪个项目；而运行中的会话又集中在「今天」顶部，正是最需要识别项目的位置。状态与归属是两个正交事实，不应互相顶替。

## What Changes

- 会话行的状态指示（等待输入点、运行中 spinner、未读点）移到行左侧原有的 20px 对齐列（与分组 chevron 同列），状态之间的优先级保持等待输入 > 运行中 > 未读，图标与颜色含义不变。
- 右列始终只显示归属信息：pinned、recent 行显示项目名，group、archive 行显示时间；不再被任何状态替换。group、archive 的运行行因此同时显示左侧 spinner 与右列时间。
- 运行行不再需要“状态占右列”的 CSS 特判（`.session-tree-meta.is-running` 的 accent 着色、运行行 hover/focus 保留整个 meta 的规则）；hover 或键盘聚焦时右列照旧让位给行内操作，左侧状态保持可见。
- 同步更新 `docs/agents/session-sidebar.md` 中的右列与标题对齐规则，以及 `components/SessionTree.test.mjs` 中“状态顶替项目”的断言，并为新行为补充测试。

## Capabilities

### New Capabilities

- `session-sidebar`: 左侧栏会话行如何同时呈现会话状态与归属（项目名/时间），以及桌面与手机布局下的对齐、hover 与键盘聚焦行为。

### Modified Capabilities

（无）

## Impact

- 代码：`components/SessionTree.tsx`、`app/sidebar.css`、`components/SessionTree.test.mjs`、`docs/agents/session-sidebar.md`。
- 行为：所有左侧栏视图（pinned、recent、group、archive，桌面与手机布局）的状态图标位置与右列内容；所有运行中/未读/等待输入行都会改变外观，其中 group、archive 的运行行新增显示时间。
- 不改 API、数据模型或 pi 扩展接口。
