# 设计

## 范围用完整引用名，不用短名

分支与标签的短名可以重复（`main` 既可能是分支也可能是标签）。面板向服务端传 `ref=refs/heads/main` 这样的完整引用名，服务端只按完整名匹配，歧义自然消失。`/api/git/refs` 因此在条目上同时给出 `fullName`（请求用）与 `name`（菜单显示用）。

## 引用白名单：先列出，再解析成哈希

现有陷阱是"只有哈希能作为 revision 到达 git"。范围选择不能把用户给的字符串拼进 `git log` 的参数。做法是：

1. `git for-each-ref` 一次列出 `refs/heads`、`refs/remotes`、`refs/tags` 的完整名与提交哈希（附注标签取 `%(*objectname)`，指向树或 blob 的标签跳过，远程自己的 `*/HEAD` 指针跳过）。
2. `getGitLog` 在 `scope: ref` 时只在这个列表里精确查找，找不到抛 `GitRefNotFoundError`；找到后把它的提交哈希交给 `git log`。
3. 路由把 `GitRefNotFoundError` 映射为 400。`scope=all` 走固定的 `--all`，`firstParent` 走固定的 `--first-parent`，两者都不是用户字符串。

这样即使 `ref` 是 `--all` 或 `refs/heads/../../x`，也只是在列表里查不到，git log 根本不会启动。

## 每页都重读引用列表

`getGitLog` 在 `ref` 范围下每页都要做一次 `for-each-ref`，因为分页请求是无状态的，第二页同样要验证引用仍存在并拿到哈希。多一次只读命令，换来没有跨请求缓存与过期引用状态。

## 面板状态

- `scope`：`head` | `all` | 选中的 `GitRefEntry`；`firstParent`：布尔。两者一起决定 `/api/git/log` 的查询串（以及 `loadMore` 的查询串，翻页也必须带上同样的范围）。
- 以 `${scopeKey}:${firstParent}` 作为查询身份：身份不变（刷新、自动刷新）只重读第一页并保留选中与滚动；身份变化回到第一页、选中第 0 行、清掉消息预览并滚到顶部。
- 刷新按钮与兜底重试共用 `logKey`，同时驱动引用列表重读。
- 引用列表由 `/api/git/refs` 提供，在挂载、刷新、重试时以及每次打开菜单时重读，面板不缓存跨仓库的引用。

## 控件复用

范围选择菜单用现成的 `SidebarMenu`：桌面是锚在按钮下方的浮层，手机是 bottom sheet，选项达到阈值时自动出现过滤框；分支、远程分支、标签用 header 分组，当前分支带 `HEAD` 备注。第一父与刷新是头部的图标按钮，带 `aria-pressed` / 禁用态与 title，和面板里已有的 diff 布局图标键保持一致。

## 反证选点

| 场景 | 破坏点 |
|---|---|
| 014 | `scope=all` 不追加 `--all` |
| 015 | `ref` 范围忽略引用，仍读 HEAD |
| 016 | 跳过引用白名单校验，直接使用传入字符串 |
| 017 | 忽略 `firstParent`，不追加 `--first-parent` |
| 018 | `parseGitRefEntries` 把标签当成分支（或丢掉 remote 分类） |
| 019 | `/api/git/refs` 跳过 `requireGitCwd` |
| 020 | 面板的参数构造丢掉 `ref` 或 `firstParent` |
