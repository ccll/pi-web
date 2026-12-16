# Design

## Context

动机见 `proposal.md`，行为契约见 `specs/session-sidebar/spec.md`。上一版把等待输入/运行中/未读状态放到左侧 20px 列里；行首图标不显眼，又挤占标题区。session row 固定高 28px/44px、`overflow: hidden`、自身为绝对定位（可作伪元素包含块），`::before` 已用于选中行的 accent 竖条，`::after` 空闲可用。右列 `meta` 是窄槽（`min-width: 26px`，项目名 `max-width: 70px`）。

## Goals / Non-Goals

**Goals:**

- 撤掉左列状态槽，标题恢复 `padding-left: 20px`，行左侧不再有图标。
- 运行中的行用一段 accent 高光循环从左到右扫过整行（风格取自 `app/session-info.css` 的 `session-info-light-wash`），醒目但不占列；右列显示归属。
- 等待输入/未读 dot 保留为右列提醒；运行行未读延后到运行结束再显示，避免运行中再次盖掉项目名。
- 屏幕阅读器仍有 “Agent running…” 标签；reduced-motion 下有静态运行提示；改名/删除确认行不画高光。

**Non-Goals:**

- 不改状态判定、recent 排序、分组头部的计数摘要与折叠点。
- 不改右列项目名/时间格式、tooltip 文案、hover/focus 隐藏右列的既有规则。
- 不改 API、数据模型或扩展接口。

## Decisions

### 1. 高光用行级 `::after`，不占布局

`.session-tree-session.is-running:not(.is-confirming):not(.is-renaming)::after` 绝对定位在行内（`top/bottom: 0; left: 0; width: 44%`），渐变与参考效果相同但为了 28px 行可读性略强：`linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 40%, transparent), transparent)`，`animation: session-tree-running-wash 2.2s ease-out infinite`。关键帧从 `translateX(-110%) skewX(-16deg)` 到 `translateX(115%) skewX(-16deg)`，24% 时 opacity 0.6，首尾 opacity 0（与 `session-info-light-wash` 同构，但循环）。`pointer-events: none`，不挡点击；`::before` 仍画选中条的 accent 竖条。

### 2. 右列优先级与 sr-only 标签

`meta` 恢复单选优先级：等待输入琥珀点 > 未读点（仅 `!status.running`）> 归属（pinned/recent 项目名，其余时间）。运行行不再有 spinner，`is-running` 只驱动行高光；运行行+未读显示归属（未读延后）；等待输入仍显示琥珀点（保留 `metaState`/`metaTitle`）。为保留无障碍语义，运行且非等待输入时在链接内输出 `<span class="sr-only" role="img" aria-label={t("sidebar.agentRunning")} />`，不影响布局。

### 3. reduced-motion 与排除项

`prefers-reduced-motion: reduce` 下同一 `::after` 停止动画，改为覆盖整行的静态淡底（`width: 100%; opacity: 1; transform: none; background: color-mix(in srgb, var(--accent) 14%, transparent)`），保证运行状态可辨。`:not(.is-confirming):not(.is-renaming)` 排除确认/改名行；这两行本来也在提前返回分支中不渲染 meta。

### 4. 文档与测试

`docs/agents/session-sidebar.md` 恢复标题对齐描述并改写运行高光、右列规则；`components/SessionTree.test.mjs` 改回无状态槽的 markup 断言，新增高光关键帧/规则/reduced-motion/hover 测试、运行行保留归属与优先级测试。

## Risks / Trade-offs

- [高光覆盖在行文字上（与 popover 一样，`::after` 在内容上层）] → 用 `pointer-events: none` 与较低透明度；真实 UI 暗色主题下检查可读性与扫光速度（2.2s 循环）。
- [reduced-motion 下高光若直接消失会丢失运行提示] → 静态淡 accent 底保留状态。
- [运行中的未读被隐藏] → 运行结束后按右列优先级显示未读点；等待输入仍立刻显示琥珀点。
- [旧 OpenSpec change 的 VERIFY 指向旧测试] → 本次同一工作区把 change 更新为 `sidebar-running-wash` 并重跑 9 条场景的 witness。
