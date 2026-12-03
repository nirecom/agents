#!/usr/bin/env bash
# bin/lib/audit-test-debt/heavy.sh <repo> <dur-dir> <paths-file> — the test debt audit's adapter onto
# thj_judge (bin/lib/test-heavy-judge.sh): it points RUN_ALL_DUR_DIR at the test compute node's own
# duration ledger and prints thj_judge's TSV for the listed paths on stdout. Read-only.
set -euo pipefail

repo="${1:?usage: heavy.sh <repo> <dur-dir> <paths-file>}"
dur_dir="${2:?usage: heavy.sh <repo> <dur-dir> <paths-file>}"
paths_file="${3:?usage: heavy.sh <repo> <dur-dir> <paths-file>}"

export RUN_ALL_DUR_DIR="$dur_dir"
lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=bin/lib/test-heavy-judge.sh
. "$lib_dir/test-heavy-judge.sh"

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
thj_judge "$repo" "$paths_file" "$out"
cat "$out"
