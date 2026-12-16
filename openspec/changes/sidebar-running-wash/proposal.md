# Proposal

## Why

左侧栏原本用右列单槽表示状态；运行中的行显示 spinner 会盖掉项目名，跨项目视图（recent、pinned）看不出运行任务属于哪个项目。把状态移到左侧后，行首图标既不显眼又让标题区显得拥挤。改用一个扫过整行的循环高光标记运行中的任务：既醒目，也不占用列，右列仍能显示项目名/时间。

## What Changes

- 撤掉左侧状态槽，恢复 session 行标题在 20px 文本列起排、左侧无图标。
- 运行中的行（`is-running`，含等待输入）用 `::after` 画一条 accent 高光，从左到右循环扫过整行（类似 session info popover 打开时的 light wash）；`prefers-reduced-motion` 下保留静态淡色底。
- 右列优先级为：等待输入琥珀点 > 未读点（仅非运行行）> 归属（pinned/recent 项目名，group/archive 时间）；运行行不再占用右列，未读在运行期间让位，运行结束后再显示。
- 运行行保留 `sr-only` 的 “Agent running…” 标签供屏幕阅读器读取；改名与删除确认行不画高光。
- 同步更新 `docs/agents/session-sidebar.md` 与 `components/SessionTree.test.mjs`。

## Capabilities

### New Capabilities

- `session-sidebar`: 左侧栏会话行如何呈现运行状态、等待输入/未读提醒与归属（项目名/时间），以及标题对齐、hover/focus 与 reduced-motion 行为。

### Modified Capabilities

（无）

## Impact

- 代码：`components/SessionTree.tsx`、`app/sidebar.css`、`components/SessionTree.test.mjs`、`docs/agents/session-sidebar.md`。
- 行为：运行中的行显示循环高光且右列显示项目名/时间；等待输入、未读仍占用右列（运行期间的未读延后显示）；标题恢复原有左对齐。
- 不改 API、数据模型或 pi 扩展接口。
