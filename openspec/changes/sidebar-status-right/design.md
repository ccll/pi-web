# Design

## Context

动机见 `proposal.md`，行为契约见 `specs/session-sidebar/spec.md`。会话行标题前没有任何状态槽（`padding-left: 20px`）；右列 `.session-tree-meta` 是 `flex: none; justify-content: flex-end; min-width: 26px` 的窄槽。状态形状与优先级沿用最早版本：等待输入琥珀呼吸点、运行 accent spinner、未读蓝色呼吸点；上一版的循环高光被移除。

## Goals / Non-Goals

**Goals:**

- 项目名或时间始终显示在右列，状态标识追加在其右侧最右端。
- 运行 spinner、未读蓝点、等待输入琥珀点保持原有形象和优先级（等待输入 > 运行 > 未读）。
- 标题对齐仍为 20px，hover/focus 规则沿用（运行行保留右列状态在 ⋯ 旁），accent 只染 spinner。

**Non-Goals:**

- 不改状态判定、排序、折叠摘要与 favicon 徽标。
- 不改右列文字格式、tooltip 文案、API 或扩展接口。

## Decisions

### 1. 右列结构：归属节点 + 可选状态槽

`SessionTree.tsx` 先按优先级算出 `statusNode`/`statusState`/`statusTitle`（awaiting → SpinnerIcon → unread），再单独算 `contextNode`（pinned/recent 为项目名，其余为短时间）。`meta` 渲染为：

```tsx
<span className="session-tree-meta">
  {contextNode}
  {statusNode !== null && (
    <span className={`session-tree-status ${statusState}`} title={statusTitle}>{statusNode}</span>
  )}
</span>
```

归属节点永远存在，不再被状态替换；状态槽只在有状态时渲染，位于最后。旧版 `sr-only` 运行标签和 light wash 一并移除，spinner 恢复可见并带 `aria-label`。

### 2. CSS：右列最右端对齐

`.session-tree-meta` 增加 `gap: 5px`，保持 `display: flex; align-items: center; justify-content: flex-end; min-width: 26px; color: var(--text-dim); font-size: 11px; ...`。`.session-tree-status` 为 12×12 槽：

```css
.session-tree-status {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  width: 12px;
  height: 12px;
}
.session-tree-status.is-running { color: var(--accent); }
```

状态槽右对齐，spinner 占满 12px，6px 圆点贴齐右列边缘；所有状态与归属之间留 5px。

### 3. Hover/focus 与 reduced-motion

沿用既有规则：普通行 hover/focus 隐藏 `.session-tree-meta` 让位于行内操作；运行行（含等待输入）通过 `.is-running:hover` / `:has(:focus-visible)` / `:focus-within` 保留右列，spinner 位于 ⋯ 旁。删除上一版高光关键帧、行级 `::after` 与 reduced-motion 静态底；reduced-motion 下仍由既有规则停掉 spinner 与圆点呼吸动画。

### 4. 文档与测试

`docs/agents/session-sidebar.md` 更新 recent 行说明、accent 归属与 right column 描述（归属 + 最右状态、hover 例外、右列以状态或时间贴齐 4px 内边）。`SessionTree.test.mjs` 断言右列包含归属后接状态槽、几何/右对齐 CSS、优先级、hover/focus、accent 归属与改名/删除确认无状态。

## Risks / Trade-offs

- [右列加宽 17px（12px 槽 + 5px gap），状态行标题相应缩短] → 这是用户明确要求的“状态放最右、不替换项目名”；项目名/时间仍保留，状态不改变归属。
- [未读/等待输入行 hover 时仍隐藏右列（含圆点）] → 沿用最早版本的既有 hover 规则；运行行保持状态可见，若需要所有状态在 hover 时保留可再调整。
- [旧 OpenSpec change 的 VERIFY 指向旧测试] → 本工作区把 change 更新为 `sidebar-status-right` 并重跑 10 条场景的 witness。
