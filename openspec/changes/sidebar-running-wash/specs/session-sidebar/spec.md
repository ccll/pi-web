# Spec Delta

## Purpose

左侧栏会话行同时呈现运行状态与归属：运行中的行以循环高光标识且不占用列，右列显示等待输入/未读提醒或项目名与时间；标题对齐与 reduced-motion 行为保持一致。

## ADDED Requirements

### Requirement: 运行中的行用循环高光标识

运行中的会话行 SHALL 用一条 accent 高光从左到右循环扫过整行来标识，不占用左列或右列，标题与归属文字保持可读；该行 SHALL 保留供屏幕阅读器读取的 “Agent running…” 标签。`prefers-reduced-motion` 下 SHALL 停止动画并保留静态淡色底作为运行提示。改名与删除确认行 SHALL NOT 画高光。

#### Scenario: SCN-SIDEBAR-001 运行行的高光循环扫过整行
- **WHEN** 一行会话处于运行中状态
- **THEN** 该行 `::after` 画出一条 accent 渐变高光，动画从左到右循环播放，且不占用列、不改标题起点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a running row's light wash sweeps left to right on a loop" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-002 reduced motion 下保留静态高光
- **WHEN** 用户启用 `prefers-reduced-motion: reduce`
- **THEN** 运行行的扫光动画停止，改为覆盖整行的静态淡 accent 底，运行状态仍可辨认
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a running row's light wash sweeps left to right on a loop" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-003 改名与删除确认行不画状态或高光
- **WHEN** 一行运行中的会话处于改名或删除确认状态
- **THEN** 该行不渲染运行状态标签或圆点，CSS 高光规则也排除这两种行
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "rename and delete-confirm rows show no status indicator" components/SessionTree.test.mjs`

### Requirement: 运行行保留归属文字

运行中的会话行 SHALL 继续在右列显示归属：pinned、recent 行显示项目名，group、archive 行显示时间；运行时不再显示 spinner，未读点在运行期间让位给运行高光。

#### Scenario: SCN-SIDEBAR-004 recent 运行行保留项目名
- **WHEN** 一行 recent 会话正在运行
- **THEN** 右列显示项目名，行内没有 spinner 或左侧状态槽，工具提示仍包含项目名
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "recent rows are pinned rows: a running row keeps its project name" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-005 pinned 运行行保留项目名
- **WHEN** 一行 pinned 会话正在运行
- **THEN** 右列仍显示该行的项目名
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a pinned running row keeps its project name" components/SessionTree.test.mjs`

#### Scenario: SCN-SIDEBAR-006 group 运行行保留时间
- **WHEN** 一行 group 会话正在运行
- **THEN** 右列显示该行的最近时间
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a group running row keeps its time" components/SessionTree.test.mjs`

### Requirement: 右列的提醒优先级

右列 SHALL 一次只显示最值得知道的一件事：等待输入点（琥珀色呼吸）优先于未读点，未读点优先于归属；运行中的行未读 SHALL 延后到运行结束后再显示，等待输入点在运行中仍优先于归属。

#### Scenario: SCN-SIDEBAR-007 等待输入与未读占用右列，运行行保留归属
- **WHEN** 一行同时处于运行中与未读、同时处于等待输入与未读，或仅未读
- **THEN** 运行行显示归属文字且没有未读点；等待输入行显示琥珀点；仅未读行显示未读点
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "awaiting and unread own the right column, a running row keeps its context" components/SessionTree.test.mjs`

### Requirement: accent 只属于状态

运行 accent SHALL 只作用于运行高光，不染项目名或时间等归属文字。

#### Scenario: SCN-SIDEBAR-008 accent 归于高光而非归属文字
- **WHEN** 运行行显示项目名
- **THEN** 项目名保持 meta 色，accent 只出现在运行高光上
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the running accent belongs to the wash, not the context label" components/SessionTree.test.mjs`

### Requirement: hover 与键盘聚焦时保留运行高光

hover 或键盘聚焦时，右列 SHALL 隐藏让位给行内操作，运行高光 SHALL 保持可见。

#### Scenario: SCN-SIDEBAR-009 hover/focus 隐藏右列但保留高光
- **WHEN** 指针悬停或键盘聚焦在一行运行中的会话上
- **THEN** 右列归属隐藏，行内操作显示，运行高光的动画与元素仍在
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "hover and focus hide the right column and keep the running wash" components/SessionTree.test.mjs`
