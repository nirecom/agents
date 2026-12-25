#!/usr/bin/env bash
# bin/sweep-issues/run-evidence-test.sh — runs ONE test named as evidence and says whether it passed.
# The only place that decides which files may run and what counts as a pass: exit 0, no FAIL, no
# SKIP and at least one PASS. The last line is always EVIDENCE-TEST:, except on a usage error.
# SECURITY: the path derives from issue text anyone can write, so it runs only as a tracked bash
# test under tests/ that lies inside --repo-root after links are resolved.
# Exit: 0 pass or dry-run / 1 not-pass / 2 usage error / 3 refused.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

TEST_PATH=""
REPO_ROOT=""
ISSUE="-"
TIMEOUT_SECONDS=120
DRY_RUN=0

usage() {
  printf 'Usage: bin/sweep-issues/run-evidence-test.sh --test PATH --repo-root DIR [--issue N]\n'
  printf '                                             [--timeout-seconds 120] [--dry-run]\n'
}
usage_error() { printf 'ERROR: %s\n' "$1" >&2; usage >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --test|--repo-root|--issue|--timeout-seconds)
      [[ -n "${2:-}" ]] || usage_error "$1 requires an argument"
      case "$1" in
        --test) TEST_PATH="$2" ;;
        --repo-root) REPO_ROOT="$2" ;;
        --issue) ISSUE="$2" ;;
        --timeout-seconds) TIMEOUT_SECONDS="$2" ;;
      esac
      shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage_error "unknown argument: $1" ;;
  esac
done
[[ -n "$TEST_PATH" ]] || usage_error "--test is required"
[[ -n "$REPO_ROOT" ]] || usage_error "--repo-root is required"
[[ "$ISSUE" =~ ^([0-9]+|-)$ ]] || usage_error "--issue must be a number, got: $ISSUE"
[[ "$TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || usage_error "--timeout-seconds must be a positive integer, got: $TIMEOUT_SECONDS"

# A line break in a refused path must not start an output line of its own.
FIELDS="issue=$ISSUE token=${TEST_PATH//[[:cntrl:]]/ }"

finish() { printf 'EVIDENCE-TEST: %s result=%s exit=%s pass=%s fail=%s skip=%s\n' "$FIELDS" "$@"; }
refuse() {
  printf 'EVIDENCE-REJECT: %s reason=%s\n' "$FIELDS" "$1"
  finish refused - 0 0 0
  exit 3
}

[[ "$(node "$SCRIPT_DIR/scan-stale-paths.js" --check-tokens "$TEST_PATH")" == "accept"$'\t'"$TEST_PATH" ]] || refuse invalid-path
[[ "$TEST_PATH" == tests/* ]] || refuse not-under-tests

# shellcheck source=../lib/test-language-registry.sh
source "$BIN_DIR/lib/test-language-registry.sh"
is_bash_test() {
  tlr_load && tlr_match "$TEST_PATH" && [[ "$TLR_STATUS" == supported ]] || return 1
  [[ ",$(tlr_field "$TLR_ID" codeLanguage.shebangInterpreters)," == *,bash,* ]]
}
is_bash_test || refuse not-a-bash-test

root_real="$(cd "$REPO_ROOT" 2>/dev/null && pwd -P)" || refuse outside-repo-root
dir_real="$(cd "$root_real/$(dirname -- "$TEST_PATH")" 2>/dev/null && pwd -P)" || refuse not-a-regular-file
[[ "$dir_real/" == "$root_real"/* ]] || refuse outside-repo-root
resolved="$dir_real/$(basename -- "$TEST_PATH")"
[[ -f "$resolved" && ! -L "$resolved" ]] || refuse not-a-regular-file
git -C "$root_real" ls-files --error-unmatch -- "$TEST_PATH" >/dev/null 2>&1 || refuse not-tracked

if [[ "$DRY_RUN" == 1 ]]; then
  printf 'EVIDENCE-RUN: %s skipped=dry-run would_run="bash %s" timeout=%ss\n' "$FIELDS" "$TEST_PATH" "$TIMEOUT_SECONDS"
  finish dry-run - 0 0 0
  exit 0
fi

printf 'EVIDENCE-RUN: %s starting (timeout %ss)\n' "$FIELDS" "$TIMEOUT_SECONDS"
run_rc=0
run_out="$( (cd "$root_real" && bash "$BIN_DIR/run-with-timeout.sh" "$TIMEOUT_SECONDS" bash "$resolved" </dev/null) 2>&1 )" || run_rc=$?
printf 'EVIDENCE-RUN: %s exit=%s\n' "$FIELDS" "$run_rc"

count_lines() { grep -acE "^[[:space:]]*($1)" <<< "$run_out" || true; }
pass_n="$(count_lines 'PASS:')"
fail_n="$(count_lines 'FAIL:|not ok')"
skip_n="$(count_lines 'SKIP')"
printf 'EVIDENCE-ASSERT: %s pass=%s fail=%s\n' "$FIELDS" "$pass_n" "$fail_n"
while IFS= read -r line; do
  printf 'EVIDENCE-ASSERT: %s %s\n' "$FIELDS" "$line"
done < <(grep -aE 'OBSERVED|not ok|SKIP' <<< "$run_out" || true)

if [[ "$run_rc" == 0 && "$fail_n" == 0 && "$skip_n" == 0 && "$pass_n" -gt 0 ]]; then
  finish pass "$run_rc" "$pass_n" "$fail_n" "$skip_n"
  exit 0
fi
finish not-pass "$run_rc" "$pass_n" "$fail_n" "$skip_n"
exit 1
