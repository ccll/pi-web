# Spec Delta

## Purpose

在历史面板上补一组只读操作：选择看哪一段历史（当前分支、所有分支、单个分支或标签），只跟第一父提交，以及手动刷新；服务端只接受 git 报告过的引用名，并把它解析成提交哈希后再交给 `git log`。

## ADDED Requirements

### Requirement: 历史范围的选择

`/api/git/log` SHALL 默认读 HEAD 的历史，并 SHALL 接受 `scope=all` 读所有引用、`ref=<完整引用名>` 读单个引用、`firstParent=1` 只沿第一父提交。`ref` SHALL 只接受 git `for-each-ref` 报告过的完整引用名，并且 SHALL 解析成提交哈希后才交给 `git log`；未知引用、空 `ref`、`ref` 与 `scope` 同时出现、未知 `scope` SHALL 在 `git log` 运行之前返回 400。

#### Scenario: SCN-GIT-HISTORY-014 scope=all lists every branch's history
- **WHEN** 请求带 `scope=all`，而仓库有一条未合并的旁支
- **THEN** 列表同时包含 HEAD 主线上的提交与旁支上的提交
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "lists every branch's history when scope is all" app/api/git/log/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-015 a named ref lists only that ref's history
- **WHEN** 请求带 `ref=refs/heads/<分支>` 或 `ref=refs/tags/<标签>`
- **THEN** 只返回从该引用可达的提交，按该引用的历史排列而不是 HEAD 的
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "lists one ref's history when a ref is named" app/api/git/log/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-016 refuses a ref git does not report
- **WHEN** `ref` 不是 git 报告的引用名、是选项形态的参数，或与 `scope=all` 同时出现
- **THEN** 接口返回 400，且 `git log` 不会以该字符串作为参数启动
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "refuses a ref git does not report, before git log runs" app/api/git/log/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-017 firstParent=1 follows only first parents
- **WHEN** 请求带 `firstParent=1`，而历史里有一个合并了旁支的 merge 提交
- **THEN** 列表只沿第一父链，旁支上的提交不出现
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "follows only first parents when asked" app/api/git/log/route.test.mjs`

### Requirement: 引用列表接口

`/api/git/refs` SHALL 回答仓库的本地分支、远程跟踪分支与指向提交的标签，每个条目带完整引用名、短名、种类与是否为当前分支；SHALL 跳过远程自己的 `*/HEAD` 指针与不指向提交的标签；SHALL 使用与其他 `/api/git` 历史路由相同的目录授权。

#### Scenario: SCN-GIT-HISTORY-018 lists branches, remotes and tags
- **WHEN** 请求一个仓库的引用列表，仓库里有本地分支、远程跟踪引用、轻量标签与附注标签
- **THEN** 每个引用按种类列出，当前分支带 `current` 标记，远程 HEAD 指针与指向非提交对象的标签不出现
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "lists branches, remotes and commit tags" app/api/git/refs/route.test.mjs`

#### Scenario: SCN-GIT-HISTORY-019 refuses a folder outside the allowed roots
- **WHEN** 请求的 `cwd` 落在允许根之外，或形态不是绝对路径
- **THEN** 接口返回拒绝，git 不会被启动
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "refuses a folder outside the allowed roots, and a bad cwd" app/api/git/refs/route.test.mjs`

### Requirement: 面板的范围请求

历史面板 SHALL 在首页与翻页请求里带上当前范围与第一父开关；刷新 SHALL 重新读取当前范围；切换范围或第一父开关 SHALL 回到第一页并清掉预览。

#### Scenario: SCN-GIT-HISTORY-020 the panel sends the chosen scope and first-parent
- **WHEN** 面板选择某个引用范围并打开第一父开关
- **THEN** 它的日志请求带 `ref=<完整引用名>` 与 `firstParent=1`，首页与翻页一致；默认范围不带 `ref` 或 `scope`
- **VERIFY** `node --experimental-strip-types --test --test-name-pattern "sends the chosen scope and first-parent on its log requests" components/GitGraphPanel.test.mjs`
