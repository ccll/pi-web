#!/usr/bin/env bash
# 跑一个 OpenSpec change 里每条场景的 VERIFY 命令，任何一条红即退出 1。
#
# 用法： fork/verify-scenarios.sh [change-name]
# 缺省 change 为 git-history-panel。同步上游之后、部署之前跑它，
# 一条红就是 fork 的 delta 被冲突解决弄坏了。
set -uo pipefail

change=${1:-git-history-panel}
root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "not in a git work tree" >&2; exit 2; }
cd "$root"

specs=$(ls openspec/changes/"$change"/specs/*/spec.md 2>/dev/null)
if [ -z "$specs" ]; then
  echo "no spec under openspec/changes/$change/specs/" >&2
  exit 2
fi

# VERIFY 行里的命令原样取出：- **VERIFY** `cmd`
commands=$(grep -hoP '(?<=- \*\*VERIFY\*\* `).*(?=`$)' $specs)
if [ -z "$commands" ]; then
  echo "no VERIFY line in $change" >&2
  exit 2
fi

failed=0
total=0
while IFS= read -r cmd; do
  total=$((total + 1))
  if eval "$cmd" >/dev/null 2>&1; then
    printf '  ok    %s\n' "$cmd"
  else
    printf '  FAIL  %s\n' "$cmd"
    failed=$((failed + 1))
  fi
done <<< "$commands"

echo "$change: $((total - failed))/$total scenarios green"
[ "$failed" -eq 0 ]
