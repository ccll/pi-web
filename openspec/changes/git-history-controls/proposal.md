# 历史面板的操作栏：刷新与历史范围选择

## Why

历史面板目前只能看 HEAD 的历史，头部是一个不可点击的分支文本，页面上没有刷新入口，读新提交只能等窗口重新聚焦或重开标签。对于 fork 的日常工作（看分支、对比旁支、在合并多的仓库里看清主线），缺少三件最基本的操作：手动刷新、选择看哪一段历史（当前分支 / 所有分支 / 某个分支或标签）、只看第一父提交。

## What Changes

- `/api/git/log` 增加 `scope=all`、`ref=<完整引用名>` 与 `firstParent=1` 三个参数；`ref` 只接受 git `for-each-ref` 报告过的引用，并解析为提交哈希后才交给 `git log`，未知引用在运行 `git log` 之前返回 400。
- 新增 `/api/git/refs`，回答仓库的本地分支、远程跟踪分支与指向提交的标签，并标记当前分支；使用与其余历史路由相同的目录授权。
- 面板头部替换为：范围选择器（当前分支 / 所有分支 / 分支与标签列表，复用 `SidebarMenu` 的过滤与手机 bottom sheet）、第一父开关、刷新按钮。
- 刷新重新读取当前范围，保留已加载的列表、选中行与滚动位置；切换范围或第一父开关时回到第一页并清掉预览。
- 补齐五种语言的 i18n 文案。

## Capabilities

### New Capabilities

- `git-history`（追加要求）：历史范围参数、引用列表接口、面板发出的范围请求。

### Modified Capabilities

无。

## Impact

- `lib/git-types.ts`、`lib/git-log.ts`、`app/api/git/log/route.ts`、新增 `app/api/git/refs/route.ts`。
- `components/GitGraphPanel.tsx`、`app/git-graph.css`、`lib/i18n/messages/*.ts`。
- 新增测试：`app/api/git/refs/route.test.mjs`、`app/api/git/log/route.test.mjs` 追加用例、`components/GitGraphPanel.test.mjs` 追加用例。
- 面板仍然只读：不 checkout、不写仓库，范围选择只改变读取哪一段历史。
