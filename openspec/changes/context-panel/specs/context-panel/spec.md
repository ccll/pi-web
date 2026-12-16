# Spec Delta

## Purpose

给一个会话的上下文透视：嵌在 pi-web 原生的会话面板（顶栏统计 popover）里的九张卡片，回答上下文窗口由什么组成、按请求怎么长、什么改变了它。

## ADDED Requirements

### Requirement: 会话上下文载荷

`GET /api/sessions/[id]/context-panel` SHALL 返回一个会话的 `PanelProps`（会话、模型、推理档位、占用、活跃分支回放出的统计与步骤），SHALL 通过 `selected` 查询参数把某一步的浏览器与详情钉住，并且 SHALL 对不存在的会话返回 404。

#### Scenario: SCN-CONTEXT-PANEL-001 answers a session's context panel payload
- **WHEN** 面板请求一个会话的载荷
- **THEN** 响应用这个会话的活跃分支算出轮次、请求步数、token 与浏览器条目
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "answers a session's context panel payload" app/api/sessions/context-panel-route.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-002 a selected step rides in from the query
- **WHEN** 请求带 `selected=<步号>`
- **THEN** 返回的 `browser.selected` 就是这一步，浏览器与详情显示该请求的内容
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a selected step rides in from the query" app/api/sessions/context-panel-route.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-003 an unknown session is not found
- **WHEN** 请求一个不存在的会话 id
- **THEN** 路由返回 404，而不是空载荷
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "an unknown session is not found" app/api/sessions/context-panel-route.test.mjs`

### Requirement: 活跃分支的回放

面板的数据层 SHALL 一次回放活跃分支，产出当前窗口各分类的 token、每次请求的实测用量，以及活跃分支上的全部步骤（不设步数上限）；压缩 SHALL 把摘要与保留的条目留在窗口里，并让早先的请求保持它们自己的快照。

#### Scenario: SCN-CONTEXT-PANEL-004 the live window splits the prompt into categories
- **WHEN** 分支里有系统提示、技能、工具声明与工具结果
- **THEN** 当前窗口把提示按分类拆开，工具段与声明的 schema 合进同一个桶，总占用等于各桶之和
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the live window splits the prompt into categories" lib/context-panel/analysis.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-005 a compaction keeps the summary and the kept entries
- **WHEN** 分支在中间发生一次压缩
- **THEN** 摘要计入窗口，压缩后的请求只保留新的用户输入，压缩前的请求仍带自己的快照
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a compaction keeps the summary and the kept entries, and leaves earlier steps alone" lib/context-panel/analysis.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-006 every step of a long session rides along
- **WHEN** 会话的请求数多于初版的 500 步上限
- **THEN** 活跃分支上的每一步都在载荷的 steps 里，第一步到最新一步无一被截掉
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "every step of a long session rides along" lib/context-panel/analysis.test.mjs`

### Requirement: 面板的原生渲染

面板 SHALL 作为原生 React 组件渲染九张卡片，保留 `data-ci` 钩子，标题区不提供面板内的语言开关，并且 SHALL 让测量的数字与带 `≈` 的估算分开显示。

#### Scenario: SCN-CONTEXT-PANEL-007 the head names the model, window, thinking level and session
- **WHEN** 面板从一个会话载荷渲染
- **THEN** 头部显示模型、窗口、推理档位与会话名，并且没有语言开关
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the head names the model, window, thinking level and session" components/ContextPanel.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-008 all nine cards render with their data-ci hooks
- **WHEN** 面板从一个完整的载荷渲染
- **THEN** 九张卡片与它们的 `data-ci` 钩子全部出现，实测与估算的图样分别带各自的写法
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "all nine cards render with their data-ci hooks" components/ContextPanel.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-009 a pinned step shows its detail
- **WHEN** 用户点住时间线上的一列
- **THEN** 这一列的请求详情展开，prompt 写实测值，估算行以 `≈` 开头
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a pinned step shows its detail" components/ContextPanel.test.mjs`

### Requirement: 列表的筛选与折叠

上下文浏览器、时间线、文件与命令列表 SHALL 各自把筛选、排序、DNA 模式、按轮/按步折叠这些规则实现为可单独断言的纯函数。

#### Scenario: SCN-CONTEXT-PANEL-010 browser filters, sort orders and DNA mode stay pure
- **WHEN** 浏览器按大小、顺序、名字排序，或按分类与查询词筛选
- **THEN** 结果是确定的：大小降序、时间顺序、名字序，分类与查询词各自收窄清单
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "browser filters, sort orders and DNA mode stay pure" components/ContextPanel.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-011 timeline columns fold steps and turns
- **WHEN** 时间线按步或按轮折叠
- **THEN** 按步一列一步、按轮一列一轮，列携带相对上一列的增减与标记
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "timeline columns fold steps and turns and carry deltas" components/ContextPanel.test.mjs`

### Requirement: 文案表与数字格式

面板的五种语言文案表 SHALL 拥有同一组键，插值 SHALL 把 `{name}` 换成参数；数字、时间与金额 SHALL 用面板自己的格式函数显示，缺值用破折号而不是数字。

#### Scenario: SCN-CONTEXT-PANEL-012 every locale copy table has the same keys
- **WHEN** 面板按五种语言取文案
- **THEN** 每张表的键集合与英文表一致，插值把 `{name}` 换成参数
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "every locale copy table has the same keys" components/ContextPanel.test.mjs`

#### Scenario: SCN-CONTEXT-PANEL-013 compact keeps two significant units
- **WHEN** 一个数字用面板的紧凑格式显示
- **THEN** 大数保留两个有效单位并四舍五入，缺值按各自的规则显示为破折号
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "compact keeps two significant units" lib/context-panel/format.test.mjs`
