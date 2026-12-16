# Proposal

## Why

左侧状态槽不显眼又拥挤；随后尝试的运行高光也不理想，而且右列单槽仍会在出现状态时顶掉项目名或时间。恢复最早的视觉标识（运行 spinner、完成后未读圆点、等待输入琥珀点），统一放到右列最右端并保留项目名或时间。第一版把状态放在右列内，选中行或悬停时 ⋯ 等操作按钮出现在状态右侧，状态标识并没有真正贴住行最右端；状态槽需要作为行的最后一项，排在操作之后。

## What Changes

- 撤掉循环高光（删除 `session-tree-running-wash` 关键帧与行级 `::after`），恢复运行行的 accent spinner。
- 右列 `.session-tree-meta` 只显示归属（pinned/recent 项目名，group/archive 时间）；状态标识作为 session 行的最后一个子元素，排在 `.session-tree-actions` 之后（选中行顺序为 `项目名 ⋯ spinner`，悬停时为 `操作 状态`），始终贴住行最右端，不替换项目名或时间。
- 状态标识保持当前形象与优先级：等待输入琥珀呼吸点 > 运行 spinner > 未读蓝点。可见状态节点 `aria-hidden="true"`；链接/按钮内保留 `sr-only` 状态标签供屏幕阅读器读取。
- 标题栏前无任何内容，标题保持 `padding-left: 20px`；hover/focus 时普通行隐藏归属让位给归档按钮，运行行因没有归档快捷按钮而保留项目名/时间在 ⋯ 旁；状态标识始终保留在最右端；移动端维持现有规则。
- 更新 `docs/agents/session-sidebar.md` 与 `components/SessionTree.test.mjs`。

## Capabilities

### New Capabilities

- `session-sidebar`: 左侧栏会话行把归属（项目名/时间）与状态标识分开：归属在右列，状态标识作为行最后一项放在最右端（操作按钮之后），等待输入/运行/未读维持原有形象与优先级。

### Modified Capabilities

（无）

## Impact

- 代码：`components/SessionTree.tsx`、`app/sidebar.css`、`components/SessionTree.test.mjs`、`docs/agents/session-sidebar.md`。
- 行为：项目名或时间始终显示；运行 spinner、等待输入琥珀点、未读圆点排在操作按钮之后、贴住行最右端；hover/focus 只隐藏归属文字，状态保持可见。
- 不改 API、数据模型或 pi 扩展接口。
