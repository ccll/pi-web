# Spec Delta

## Purpose

左侧栏会话行把归属与状态标识放在同一右列：项目名或时间始终保留，状态标识（运行 spinner、等待输入琥珀点、完成后未读圆点）保持原有形象并放在最右端；标题对齐与 hover/focus 行为保持一致。

## ADDED Requirements

### Requirement: 右列保留归属并追加最右端状态标识

会话行 SHALL 在右列先显示归属（pinned/recent 行显示项目名，group/archive 行显示时间），有状态时 SHALL 在其后追加状态标识，标识右对齐到右列最右边缘，而不是替换归属文字。状态符号 SHALL 使用原有形象：运行中的 accent spinner、等待输入的琥珀呼吸点、完成后未读的蓝色圆点（未读点不再顶掉项目名/时间）。

#### Scenario: SCN-SIDEBAR-001 运行中的 group 行保留时间并在其后显示 spinner
- **WHEN** 一行 group 会话正在运行
- **THEN** 右列保留该行的时间，其右侧紧跟带 accent 的 spinner，右列不被状态替换
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a running group row keeps its time beside the spinner" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-002 状态标识位于右列最右端
- **WHEN** 检查右列布局与状态标记的 DOM 顺序
- **THEN** 右列 flex 右对齐、状态槽宽 12px 并右对齐到边缘，归属节点在状态节点之前，旧的循环高光规则已移除
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the status mark sits at the far right of the right column" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-003 recent 行保留项目名并把状态放最右端
- **WHEN** 一行 recent 会话空闲（无状态）、运行中、等待输入或完成未读
- **THEN** 右列始终保留项目名；有状态时状态标识出现在项目名之后的最右端
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "recent rows keep their project name and put the status mark at the far right" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-004 pinned 运行行保留项目名并在其后显示 spinner
- **WHEN** 一行 pinned 会话正在运行
- **THEN** 右列先显示项目名，再显示 spinner
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a pinned running row keeps its project name beside the spinner" components/SessionTree.test.mjs`

### Requirement: 完成后的未读圆点保持原形并放在最右端

完成任务的会话未读标记 SHALL 保持当前未读圆点的形象，放在右列最右端，不替换行的时间或项目名。

#### Scenario: SCN-SIDEBAR-005 完成的未读行保留时间并在最右端显示未读圆点
- **WHEN** 一行 group 会话完成任务并带有未读标记
- **THEN** 右列保留时间，其右侧显示原有的未读蓝点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an unread row keeps its time and shows the unread dot at the far right" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-006 等待输入行保留时间并在最右端显示琥珀点
- **WHEN** 一行运行中的会话停在等待输入状态
- **THEN** 右列保留时间，其右侧显示原有的琥珀呼吸点，不显示 spinner 或未读点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an awaiting row keeps its time and shows the amber dot at the far right" components/SessionTree.test.mjs`

### Requirement: 状态标识优先级与 accent 归属

右列状态槽 SHALL 一次只显示一个状态标识，优先级为等待输入 > 运行 > 未读；accent SHALL 只作用于运行 spinner，不染项目名或时间。hover 或键盘聚焦时右列 SHALL 隐藏给行内操作让位，但运行行 SHALL 保留右列及其状态在 ⋯ 旁。改名与删除确认行 SHALL NOT 显示状态标识。

#### Scenario: SCN-SIDEBAR-007 一个状态槽按等待输入 > 运行 > 未读填充
- **WHEN** 一行同时具有多种状态，或仅未读、或空闲
- **THEN** 只渲染优先级最高的一个状态标识；空闲行不渲染状态槽
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "one status mark follows the context: awaiting over running over unread" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-008 hover/focus 隐藏右列但运行行保留状态
- **WHEN** 指针悬停或键盘聚焦在会话行上
- **THEN** 普通行隐藏右列并显示操作；运行行保留右列（含 spinner）在 ⋯ 旁；移动端规则不变
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "hover and focus hide the right column while a running row keeps its status" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-009 accent 只属于运行 spinner
- **WHEN** 运行行同时显示项目名与 spinner
- **THEN** 项目名保持 meta 颜色，accent 只作用于状态槽里的 spinner
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the running accent belongs to the spinner, not the context label" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-010 改名与删除确认行无状态标识
- **WHEN** 一行运行中的会话处于改名或删除确认状态
- **THEN** 行内不渲染任何状态标识或右列归属
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "rename and delete-confirm rows show no status indicator" components/SessionTree.test.mjs`
