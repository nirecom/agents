#!/usr/bin/env bash
# bin/lib/cron-jobs/test-duration-total.sh <repo root> — how long this PC's test suite takes (#3383): the sum of the
# median run time of every test file, from the duration ledger. Prints `total_seconds=<n> files=<n> missing=<n>`,
# missing being the files without a recorded run (0 seconds each). Exit 3: the ledger is absent or unreadable.
set -euo pipefail

repo="${1:?usage: test-duration-total.sh <repo root>}"
repo="${repo%/}"
lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=bin/lib/test-dup-group.sh
. "$lib_dir/test-dup-group.sh"
# shellcheck source=bin/lib/test-heavy-judge.sh
. "$lib_dir/test-heavy-judge.sh"

work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT

tdg_use_root "$repo"
for d in ${_TDG_TEST_DIRS[@]+"${_TDG_TEST_DIRS[@]}"}; do
  tlr_list_dir_into "$repo/$d" supported || continue
  for f in ${TLR_LIST[@]+"${TLR_LIST[@]}"}; do
    f="${f#"$repo"/}"
    tdg_is_runner "$f" || printf '%s\n' "$f"
  done
done >"$work/paths"

thj_judge "$repo" "$work/paths" "$work/rows"
IFS= read -r header <"$work/rows"
reason="${header#*reason=}"
reason="${reason%% *}"
if [[ "$reason" != "ok" ]]; then
  echo "test-duration-total: the duration ledger of this PC is $reason" >&2
  exit 3
fi
awk -F'\t' '
  substr($0, 1, 1) == "#" { next }
  { files++; if ($5 ~ /^[0-9]+$/) total += $5; else missing++ }
  END { printf "total_seconds=%d files=%d missing=%d\n", total, files, missing }' "$work/rows"
