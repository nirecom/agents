#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "detect-restart-fixture.sh: source only" >&2; exit 1; fi
# tests/lib/detect-restart-fixture.sh — stub gh and runner for detect-restart.sh (#3353), used by
# tests/skills/feature-2303-1076-detect-restart.sh and tests/skills/feature-3353-detect-restart-installer.sh.
# The sourcing test loads tests/lib/harness.sh and calls harness_isolate first.

_DR_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=cli-stub.sh
. "$_DR_LIB_DIR/cli-stub.sh"

# Shas the stub reports for the PR's base tip and head; neither exists in a fixture repo.
DR_BASE_TIP="1111111111111111111111111111111111111111"
DR_HEAD="2222222222222222222222222222222222222222"

# dr_init <dir> — builds the stub gh and the neutral cwd under <dir>.
dr_init() {
  cli_stub_make "$1/gh-bin" gh || return 1
  DR_PRELOAD="$(np "$_DR_LIB_DIR/detect-restart-gh-stub.js")"
  DR_NEUTRAL="$1/neutral"
  mkdir -p "$DR_NEUTRAL"
}

# dr_answers <state-dir> <merge-base sha> [<changed_files>] — the pull and compare answers;
# files.jsonl must already be there, and its line count is the default changed_files.
dr_answers() {
  local count="${3:-$(grep -c . "$1/files.jsonl")}"
  printf '{"base":{"ref":"main","sha":"%s"},"head":{"ref":"feature/x","sha":"%s"},"changed_files":%s}\n' \
    "$DR_BASE_TIP" "$DR_HEAD" "$count" > "$1/pull.json"
  printf '{"status":"diverged","base_commit":{"sha":"%s"},"merge_base_commit":{"sha":"%s"}}\n' \
    "$DR_BASE_TIP" "$2" > "$1/compare.json"
  [ -f "$1/diff.txt" ] || : > "$1/diff.txt"
}

# dr_run <script> <worktree> <state-dir> <fail-mode> <pr> — writes stdout to <state-dir>/out and
# the exit code to <state-dir>/rc.
dr_run() {
  local rc=0
  (cd "$DR_NEUTRAL" && run_with_timeout 90 env PATH="$CLI_STUB_DIR:$PATH" \
    NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require \"$DR_PRELOAD\"" \
    STUB_GH_DIR="$(np "$3")" STUB_GH_WT="$2" STUB_GH_FAIL="$4" \
    bash "$1" "$5" "$2") > "$3/out" 2> "$3/err" || rc=$?
  printf '%s\n' "$rc" > "$3/rc"
}

# dr_commit <repo> — commits the whole tree with a fixture identity and prints the sha.
dr_commit() {
  git -C "${1:?}" add -A -f . &&
    git -C "${1:?}" -c user.name=fixture -c user.email=fixture@example.com commit -q --allow-empty -m base &&
    git -C "${1:?}" rev-parse HEAD
}

# dr_git_init <dir> — a hook-less fixture repo that keeps file bytes as written.
dr_git_init() {
  harness_git_init "${1:?}" && git -C "${1:?}" config core.autocrlf false
}
