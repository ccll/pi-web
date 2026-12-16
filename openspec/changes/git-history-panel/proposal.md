# 提交历史面板的行为契约与可执行验收

## Why

这个 fork 长期保留一个上游明确拒收的功能：提交历史面板。上游 `CONTRIBUTING.md` 的 Out of scope 一节写着 "IDE or Git client features … commit history and a second diff view"，所以它永远进不了 `origin/main`，只能靠每次同步时把 fork 的改动搬到新的上游代码上。

代价是这类改动没有契约。它改了 22 个上游文件，包括 `AppShell.tsx`、`SessionSidebar.tsx`、`TabBar.tsx` 和五个 i18n 包。同步时解决一处冲突顺手丢掉了 `onOpenGitHistory` 的接线，`tsc` 照样通过，`node --test` 照样全绿，面板静默坏掉，直到下次部署用的时候才发现。

这个 change 给面板补一份行为契约：每个要求都写成场景，每个场景绑定一个能单点执行的现有测试，再由 openspec-checks 的反证证明那条测试真的抓得住破坏。以后每次 merge 完上游，跑一遍场景检查就等于核对了 fork 的 delta 有没有被冲突解决弄坏。

## What Changes

- 新增 OpenSpec 能力 `git-history`，12 个场景覆盖列表接口、授权、单个提交、泳道布局、行对齐、提交 diff 的基线、分离头指针命名。
- 每个场景的 `VERIFY` 精确到一个测试名，用 `node --test --test-name-pattern` 单点执行。
- 每个场景有反证见证物（`evidence/<SCN-ID>.json`），记录"把实现破坏一处 → 该测试红、其余绿"。
- 不写新测试。现有 7 个测试文件已经覆盖了这些行为，缺的是把它们和需求对上，以及证明它们有效。

## Capabilities

### New Capabilities

- `git-history`: 从文件面板打开一个文件夹的提交历史，看泳道图、单个提交的消息与改动文件、每个文件的 patch，以及这条链路上的三个 `/api/git` 路由的授权与分页行为。

### Modified Capabilities

无。这是 fork 独有的能力，不修改任何既有 spec。

## Impact

- 新增 `openspec/` 目录（本 change 之外还有 `config.yaml` 的托管块）。
- 不改变任何运行时代码。反证期间临时破坏一处实现，随后还原。
- 只影响 fork 分支 `cailei-dev`。上游 `main` 不含这些文件，所以同步时不产生冲突。
