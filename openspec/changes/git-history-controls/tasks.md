# Tasks

## 1. 服务端

- [x] 1.1 `lib/git-types.ts` 增加 `GitLogScope`、`GitRefEntry`、`GitRefsResponse`
- [x] 1.2 `lib/git-log.ts`：`parseGitRefEntries` / `getGitRefs`、`getGitLog` 的 `scope` 与 `firstParent`、`GitRefNotFoundError`
- [x] 1.3 `app/api/git/log/route.ts`：解析并校验 `scope` / `ref` / `firstParent`（SCN-GIT-HISTORY-014..017）
- [x] 1.4 新增 `app/api/git/refs/route.ts`（SCN-GIT-HISTORY-018、019）

## 2. 面板

- [x] 2.1 `components/GitGraphPanel.tsx`：范围选择器（`SidebarMenu`，分组、过滤、手机 sheet）、第一父开关、刷新按钮；查询参数构造导出（SCN-GIT-HISTORY-020）
- [x] 2.2 `app/git-graph.css`：头部控件样式
- [x] 2.3 五种语言 i18n 文案

## 3. 测试与文档

- [x] 3.1 `app/api/git/log/route.test.mjs` 追加四个场景的用例（测试名对应 SCN-GIT-HISTORY-014..017）
- [x] 3.2 新增 `app/api/git/refs/route.test.mjs`（测试名对应 SCN-GIT-HISTORY-018、019）
- [x] 3.3 `components/GitGraphPanel.test.mjs` 追加参数构造用例（测试名对应 SCN-GIT-HISTORY-020）
- [x] 3.4 更新 `docs/agents/git-history.md`

## 4. 验证与见证物

- [x] 4.1 `node_modules/.bin/tsc --noEmit`、`npm run lint`、`npm test` 全绿
- [x] 4.2 `fork/verify-scenarios.sh git-history-controls` 7/7 绿
- [x] 4.3 每条场景做一次反证并写 `evidence/<SCN>.json`
- [x] 4.4 `openspec validate git-history-controls --strict` 与 `ledger.py --change git-history-controls --check` 绿
- [x] 4.5 真浏览器验证刷新、范围切换与 first-parent 开关
