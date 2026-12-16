# Spec Delta

## Purpose

左侧栏会话行同时呈现状态与归属：状态图标在左侧对齐列，右列始终显示项目名或时间；在桌面与手机布局以及 hover、键盘聚焦下都保持这一分工。

## ADDED Requirements

### Requirement: 右列始终显示归属

会话行右侧的归属列 SHALL 只显示归属信息：pinned、recent 行显示项目名，group、archive 行显示最近时间。等待输入、运行中或未读状态 SHALL NOT 替换或隐藏归属列的文本。

#### Scenario: SCN-SIDEBAR-001 recent 行在任何状态下都保留项目名
- **WHEN** 一行 recent 会话处于运行中、未读或等待输入状态
- **THEN** 右列仍显示该行的项目名，工具提示中仍包含项目名
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a recent row keeps its project name under every status" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-002 pinned 行在任何状态下都保留项目名
- **WHEN** 一行 pinned 会话处于运行中、未读或等待输入状态
- **THEN** 右列仍显示该行的项目名
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a pinned row keeps its project name under every status" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-003 group 行的运行中会话保留时间
- **WHEN** 一行 group 会话正在运行
- **THEN** 右列显示该行的最近时间，运行状态显示在左侧状态槽
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a group row keeps its time while running" components/SessionTree.test.mjs`

### Requirement: 状态在左侧对齐列

会话行的状态指示 SHALL 位于行左侧原有的 20px chevron 列内，与分组标题的 chevron 同列；标题 SHALL 从与分组标题文字相同的文本列开始，且不因有无状态而移动，手机布局同样如此。改名与删除确认行 SHALL NOT 显示状态指示。

#### Scenario: SCN-SIDEBAR-004 状态占用左侧列而不移动标题
- **WHEN** 一行会话处于运行中、未读或等待输入状态
- **THEN** 状态指示渲染在标题之前，标题仍从文本列开始，桌面与手机布局使用同一套左侧间距
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a status sits in the chevron column and the title keeps the text column" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-005 改名与删除确认行不显示状态
- **WHEN** 一行运行中的会话处于改名或删除确认状态
- **THEN** 该行不渲染状态指示
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "rename and delete-confirm rows show no status indicator" components/SessionTree.test.mjs`

### Requirement: 状态优先级

左侧状态槽 SHALL 一次只显示一个状态，优先级为等待输入 > 运行中 > 未读。

#### Scenario: SCN-SIDEBAR-006 同一槽只显示优先级最高的状态
- **WHEN** 一行同时处于等待输入、运行中与未读，或同时处于运行中与未读
- **THEN** 只显示等待输入点或运行中 spinner 中的一个，不显示其余状态
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "one status fills the left slot: awaiting over running over unread" components/SessionTree.test.mjs`

### Requirement: accent 只属于状态

运行中状态的 accent 颜色 SHALL 只作用于左侧状态图标，SHALL NOT 作用于项目名或时间等归属文字。

#### Scenario: SCN-SIDEBAR-007 运行中的 accent 不染到归属文字
- **WHEN** 一行运行中的会话同时显示项目名或时间
- **THEN** 只有状态图标使用 accent 颜色，归属文字保持 meta 色
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the running accent belongs to the spinner, not the context label" components/SessionTree.test.mjs`

### Requirement: hover 与键盘聚焦时右列让位

桌面布局下，hover 或键盘聚焦时，行内操作 SHALL 显示，右侧归属列 SHALL 隐藏让位（运行中行不再例外），左侧状态 SHALL 保持可见；手机布局的既有规则不变。

#### Scenario: SCN-SIDEBAR-008 hover 或聚焦时隐藏右列但保留状态
- **WHEN** 桌面布局下指针悬停或键盘聚焦在一行会话上（包括运行中的行）
- **THEN** 右列归属隐藏，行内操作显示，左侧状态保持可见
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "hover and focus hide the right column and keep the status" components/SessionTree.test.mjs`
