# Proposal

## Why

左侧状态槽不显眼又拥挤；随后尝试的运行高光也不理想，而且右列单槽仍会在出现状态时顶掉项目名或时间。用户要求恢复最早的视觉标识（运行 spinner、完成后未读圆点、等待输入琥珀点），统一放到右列最右端，保留左侧的项目名或时间。

## What Changes

- 撤掉循环高光（删除 `session-tree-running-wash` 关键帧、行级 `::after` 与 reduced-motion 静态底），恢复运行行的 accent spinner。
- 右列改为“归属 + 状态标识”：先渲染项目名/时间（pinned/recent 项目名，group/archive 时间），有状态时在其后追加 12px 宽的 `.session-tree-status`，右对齐到右列最右边缘。
- 状态标识保持当前形象与优先级：等待输入琥珀呼吸点 > 运行 spinner > 未读蓝点；运行行+未读显示 spinner，等待输入优先显示琥珀点。完成后的未读圆点不再顶掉项目名/时间。
- 标题栏前无任何内容，标题保持 `padding-left: 20px`；hover/focus 隐藏右列给行内操作让位，但运行行保留右列（含 spinner）在 ⋯ 旁。
- 更新 `docs/agents/session-sidebar.md` 与 `components/SessionTree.test.mjs`。

## Capabilities

### New Capabilities

- `session-sidebar`: 左侧栏会话行把归属（项目名/时间）与状态标识分列显示：状态标识在最右端，等待输入/运行/未读维持原有形象与优先级，标题对齐与 hover/focus 行为一致。

### Modified Capabilities

（无）

## Impact

- 代码：`components/SessionTree.tsx`、`app/sidebar.css`、`components/SessionTree.test.mjs`、`docs/agents/session-sidebar.md`。
- 行为：项目名或时间始终显示；运行 spinner、等待输入琥珀点、未读圆点位于右列最右端；删除循环高光与 `sr-only` 替代标签。
- 不改 API、数据模型或 pi 扩展接口。
