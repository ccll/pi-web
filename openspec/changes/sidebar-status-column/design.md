# Design

## Context

动机见 `proposal.md`，行为契约见 `specs/session-sidebar/spec.md`。

当前左侧栏会话行（`components/SessionTree.tsx` 的 `SessionRowView`）在一行内从左到右只有：标题、分支、右列 `meta`，外加悬停时出现的操作按钮。行高固定（桌面 28px、手机 44px），虚拟滚动按固定高度布局。两条对齐线由 `app/sidebar.css` 和 `components/SessionTree.test.mjs` 锁定：

- chevron 列：行内左内边距 5px 起 12px（分组标题的 chevron 在这一列）；
- 文本列：行内 20px 起（5px + 12px chevron + 3px 间距），会话标题、分组名、footer 标签都在此起排；当前 session 行靠 `padding-left: 20px` 实现，该列左侧 12px 实际空着。

右列 `meta` 目前是单槽，按等待输入 > 运行中 > 未读 > 项目名/时间的优先级只渲染一项；`is-running` 还兼作 accent 着色与 hover/focus 时保留 meta 的标记。`docs/agents/session-sidebar.md` 与 `SessionTree.test.mjs` 明确写着这些规则（包括“a status takes the project's place”）。

## Goals / Non-Goals

**Goals:**

- 把状态（等待输入 / 运行中 / 未读）与归属（项目名 / 时间）拆成两个独立的槽：状态在左、归属在右。
- 复用左侧已空出的 chevron 列，不占用标题宽度，标题起点仍与其他行同在文本列。
- 状态继续留在 `.session-tree-main` 链接/按钮内部，屏幕阅读器读到的行名称仍带状态标签。
- 删除只为“状态占右列”存在的 CSS 特判，保持桌面与手机布局一致。

**Non-Goals:**

- 不改状态判定与优先级逻辑（`SidebarFamilyStatus`、等待输入 > 运行中 > 未读不变）。
- 不改 recent 列表的排序、分组头部的计数摘要或折叠点。
- 不改项目名 70px 上限、时间格式、tooltip 文案、`meta` 的右对齐与 hover 让位行为（桌面下右列在 hover/focus 时整体隐藏，手机下既有规则不变）。
- 不动扩展接口、后端或数据模型。

## Decisions

### 1. 状态槽放进左侧 chevron 列，row 的 20px 拆成 5 + 12 + 3

状态槽作为 `.session-tree-main` 的第一个子项，始终渲染（无状态时为空槽），宽度 12px，槽与标题之间 3px，行左内边距改为 5px，合计仍为 20px，与 group 标题的 chevron 几何完全一致；状态图标（12px spinner 或居中的 6px 点）本身保留现有类、`role="img"` 与 `aria-label`，只是位置从右侧 meta 移到左侧槽。

标题、分支、`meta` 之间的 6px 间距保持不变（通过槽的间距覆盖/负外边距处理这 3px，而不改 `.session-tree-main` 的 `gap`）。状态留在链接内，因此链接的可访问名称仍包含“Agent running…”等标签，不需要额外 `aria-describedby`。无状态行保留空槽，标题起点不会左右跳。

备选方案：

- 状态内联在标题前但不留固定槽：没有状态的行与有状态的行标题起点会差 15px，破坏文本列对齐，拒绝。
- 状态作为行的绝对定位兄弟节点放在左列：保留 `padding-left: 20px`，但状态脱离链接，屏幕阅读器丢失状态标签，且 z 序/hover 命中要额外处理，拒绝。
- 状态放右列与项目名并排（方案 2）：保留单槽本质，还要占掉运行行约 17px 的标题宽度，拒绝。

### 2. meta 拆成纯归属列

`SessionRowView` 不再计算 `metaState`/`metaTitle` 的单选分支：

- 状态节点独立计算（`awaiting` > `running` > `unread`），渲染进左侧状态槽；
- `meta` 只按 context 渲染：`pinned`/`recent` 渲染 `session-tree-project` 项目名，其余（`group`/`archive`）渲染短时间；`title` 属性不再挂在 meta 上（row 链接自己的 tooltip 已包含项目名/时间/分支）；
- 改名（`RenameInput`）与删除确认（`DeleteConfirm`）的提前返回分支照旧不渲染状态槽与 meta。

### 3. 状态着色与 hover/focus CSS

- 把 `.session-tree-meta.is-running { color: var(--accent); }` 改为作用在左侧状态槽的状态类上（如 `.session-tree-status.is-running { color: var(--accent); }`），项目名与时间保持 `--text-dim`，遵守“accent 是状态色，不是标签色”；颜色值仍只使用现有白名单里的变量。
- 删除 `.session-tree-session.is-running:hover .session-tree-meta { display: flex; }`、`.session-tree-session.is-running:has(:focus-visible) .session-tree-meta { display: flex; }`，以及 `@supports not selector(:has(*))` 里的 `.session-tree-session.is-running:focus-within .session-tree-meta` 例外；手机布局的 `.session-tree.is-mobile` meta 规则保留。
- 状态槽不受 meta 的 `display: none` 影响，hover/focus 时始终可见。

### 4. 文档与测试同步更新

在同一个变更里更新：

- `docs/agents/session-sidebar.md`：recent 行的说明（项目名不再被状态替换）、rows 规则（左列状态、右列纯归属、运行行 hover 不再例外）、对齐段落（status 槽复用 chevron 列）。
- `components/SessionTree.test.mjs`：更新旧的 `is-running`/`is-unread`/`is-awaiting` meta 断言与 “status takes the project's place” 断言；对齐测试按 5 + 12 + 3 = 20 的几何扩展；新增规格里 8 条 SCN 对应的单点测试。

## Risks / Trade-offs

- [所有带状态的行外观都会变化，group/archive 的运行行会多显示时间] → 在真实 UI（桌面与手机宽度）检查 pinned/recent/group/archive 四种视图，确认标题没有被挤压、右列仍对齐。
- [CSS 特判分散在三处（常规 hover、`:has(:focus-visible)`、`@supports` 的 `focus-within` 回退，另有手机规则）] → 删除运行行例外时逐处核对，并让 SCN-SIDEBAR-008 的测试同时断言旧例外不存在与通用隐藏规则仍在。
- [状态移出 meta 后可能脱离链接影响可访问名称] → 设计上把状态槽放在 `.session-tree-main` 内部首个位置，测试里保留链接内状态标签的断言。
- [对齐测试与文档是旧规则的编码] → 与实现同批修改，避免只改代码导致 `npm test` 或 `lib/agent-docs.test.mjs` 失败。
- [与 upstream 的冲突面] → 改动限制在 `SessionTree.tsx`、`sidebar.css`、对应测试与一份主题文档，不触碰共享逻辑。
