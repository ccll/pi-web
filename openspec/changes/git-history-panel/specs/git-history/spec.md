# Spec Delta

## Purpose

让一个文件夹的提交历史在文件面板里可读：泳道图列出提交，选中一行能看到它的消息、改动文件与每个文件的 patch，并且这条链路只对允许根内的目录作答。

## ADDED Requirements

### Requirement: 历史列表接口

`/api/git/log` SHALL 回答一个文件夹的提交分页，每行带父提交、作者、时间、ref 装饰与标题，并按 `limit` 与 `skip` 分页。

#### Scenario: SCN-GIT-HISTORY-001 answers the folder's own history
- **WHEN** 文件面板对一个 git 仓库打开历史
- **THEN** 接口返回该仓库自身的提交，带每个提交的父、作者、ref 装饰和标题
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "answers the folder's own history" app/api/git/log/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-002 pages with limit and skip
- **WHEN** 请求带 `limit` 与 `skip`
- **THEN** 只返回那一页，并说明下面还有没有更多
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "pages with limit and skip" app/api/git/log/route.test.mjs`

### Requirement: 历史接口的目录授权

三个 `/api/git` 历史路由 SHALL 只对允许根内的绝对目录作答，并且 SHALL 在 git 运行之前拒绝其余一切，包括绝对路径形态不对的 cwd。

#### Scenario: SCN-GIT-HISTORY-003 refuses a folder outside the allowed roots
- **WHEN** 请求的 `cwd` 落在允许根之外，或形态不是绝对路径
- **THEN** 接口返回拒绝，git 不会被启动
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "refuses a folder outside the allowed roots, and a bad cwd" app/api/git/log/route.test.mjs`

### Requirement: 单个提交的读取

`/api/git/commit` SHALL 回答一个提交的消息、作者与改动文件，SHALL 接受短哈希，并且 SHALL 只让十六进制哈希形态的 `rev` 到达 git。

#### Scenario: SCN-GIT-HISTORY-004 answers one commit's message, author and changed files
- **WHEN** 面板选中一行，请求该行的完整提交
- **THEN** 接口返回消息、作者与改动文件清单
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "answers one commit's message, author and changed files" app/api/git/commit/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-005 reads the message alone for a hover card
- **WHEN** 请求带 `message=1`，因为一行只是悬停预览
- **THEN** 接口只返回消息，不再跑取改动文件的那几次 git
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "answers one commit's message alone when the row's hover card asks" app/api/git/commit/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-006 takes a short hash and refuses anything else
- **WHEN** `rev` 是短哈希，或根本不是哈希
- **THEN** 短哈希照常回答；非哈希返回 400，绝不作为参数传给 git
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "takes a short hash, and refuses anything that is not one" app/api/git/commit/route.test.mjs`

### Requirement: 泳道布局

泳道图 SHALL 让线性历史只占一条泳道，SHALL 让分叉开出第二条泳道并由 merge 收拢，并且 SHALL 把一页结束时的状态交给下一页，使下一页画出同一张图。

#### Scenario: SCN-GIT-HISTORY-007 a linear history keeps one lane
- **WHEN** 一段历史没有分叉
- **THEN** 每一行都画在同一条泳道上
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a linear history keeps one lane" lib/git-graph-lanes.test.mjs`

#### Scenario: SCN-GIT-HISTORY-008 a fork opens a second lane and its merge closes it
- **WHEN** 历史分叉成一个由 merge 收拢的旁支
- **THEN** 旁支开出第二条泳道，并在共享父提交处被 merge 收拢
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a fork opens a second lane, and the shared parent closes it with a merge" lib/git-graph-lanes.test.mjs`

#### Scenario: SCN-GIT-HISTORY-009 one page's end state lays out the next page
- **WHEN** 滚动到底，加载下一页
- **THEN** 下一页按上一页结束时的泳道状态继续画，不重新起算编号
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "the state one page ends with lays out the next page the same way" lib/git-graph-lanes.test.mjs`

### Requirement: 每行文字在同一 x 起排

一页的每一行 SHALL 画出同一组列，使图右侧的文字起于同一个 x，不因某行的泳道多少而左右跳动。

#### Scenario: SCN-GIT-HISTORY-010 every row draws the page's columns
- **WHEN** 一页里的各行泳道数不同
- **THEN** 每一行都按整页的列数留白，文字起点一致
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "every row draws the page's columns" components/GitGraphPanel.test.mjs`

### Requirement: 提交的 diff 以该提交的两棵树为准

一个提交里某个文件的 diff SHALL 由该提交自己的两棵树算出，SHALL NOT 读工作区，因此工作区里的改动不会混进历史。

#### Scenario: SCN-GIT-HISTORY-011 a commit's diff reads that commit's trees
- **WHEN** 请求一个提交里某个文件的 patch，而工作区有别的改动
- **THEN** patch 只反映那个提交，工作区的改动不出现
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a commit's diff reads that commit's trees, not the work tree" lib/git-changes.test.mjs`

### Requirement: 分离头指针与 merge 提交的判定

历史 SHALL 用短哈希命名一个分离的头指针，并且 SHALL 把 merge 提交的改动文件算作第一父的差异。

#### Scenario: SCN-GIT-HISTORY-012 names a detached HEAD by its short hash
- **WHEN** 仓库处于分离头指针状态
- **THEN** 该行的 ref 装饰显示短哈希，而不显示一个分支名
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "names a detached HEAD by its short hash" lib/git-log.test.mjs`

#### Scenario: SCN-GIT-HISTORY-013 a merge commit's changed files are the first parent's
- **WHEN** 选中一个 merge 提交
- **THEN** 列出的改动文件是相对第一父的差异
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "a merge commit's changed files are the first parent's" lib/git-log.test.mjs`
