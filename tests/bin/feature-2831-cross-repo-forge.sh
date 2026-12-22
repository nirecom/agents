#!/bin/bash
# Tests: bin/github-issues/sync-labels.sh, bin/github-issues/ensure-board-card.sh
# Tags: TL2, scope:issue-specific, issue-2831, issue-create, cross-repo, forge-detection, gh-stub
set -u

# #2831: an explicit --repo owner/repo names a github.com repository, so forge detection must come
# from that repository, not from the cwd. A GitLab cwd or a non-checkout cwd must not divert a
# cross-repo sync-labels / ensure-board-card into the gitlab or "unsupported forge" branch.
# Without --repo the cwd still decides (the legacy path stays intact).
# PATH-first gh / glab mocks log their argv; no real forge is reached.
# # TL3 gap
#   - Real gh label / Projects v2 calls against github.com are not exercised; mitigation: the
#     detail plan's user verification files one cross-repo issue by hand.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPROOT="$(make_tmp)"
readonly TMPROOT
trap 'rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT"
unset GH_REPO

GI="$SCRIPT_CHECKOUT_ROOT/bin/github-issues"
GLCWD="$TMPROOT/gitlab-cwd"
PLAIN="$TMPROOT/plain-dir"
LOGS="$TMPROOT/logs"
mkdir -p "$TMPROOT/mock-bin" "$PLAIN" "$LOGS"
export MOCK_LOG_DIR="$LOGS"

harness_git_init "${GLCWD:?}"
git -C "${GLCWD:?}" remote add origin "git@gitlab.com:example-owner/widgets.git"

LABELS="$TMPROOT/labels.yml"
printf '%s\n' '- name: "type:task"' '  color: "0e8a16"' '  description: "A task"' > "$LABELS"

cat > "$TMPROOT/mock-bin/gh" <<'MOCKGH'
#!/usr/bin/env bash
printf 'gh %s\n' "$*" >> "$MOCK_LOG_DIR/gh.log"
case "$1 ${2:-}" in
  "auth status") echo "scopes: 'project', 'repo'"; exit 0 ;;
  "issue view") echo "https://github.com/example-owner/example-repo/issues/7"; exit 0 ;;
esac
exit 0
MOCKGH
cat > "$TMPROOT/mock-bin/glab" <<'MOCKGL'
#!/usr/bin/env bash
printf 'glab %s\n' "$*" >> "$MOCK_LOG_DIR/glab.log"
exit 0
MOCKGL
chmod +x "$TMPROOT/mock-bin/gh" "$TMPROOT/mock-bin/glab"
export PATH="$TMPROOT/mock-bin:$PATH"

# Short-circuit the Projects v2 resolver (no GraphQL).
export _ISSUE_CREATE_INTERNAL_OWNER=example-owner _ISSUE_CREATE_INTERNAL_PROJECT_NUM=1 _ISSUE_CREATE_INTERNAL_PROJECT_ID=PVT_x

reset_logs() {
    : > "$LOGS/gh.log"
    : > "$LOGS/glab.log"
}

# eqv <label> <want> <got>
eqv() {
    if [ "$3" = "$2" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi
}

# run_in <cwd> <script> args... — runs a worker script from <cwd>; sets RC, OUT, ERR.
run_in() {
    local dir="$1"; shift
    local script="$1"; shift
    (cd "$dir" || exit 99; run_with_timeout 60 bash "$GI/$script" "$@" > "$TMPROOT/out" 2> "$TMPROOT/err")
    RC=$?
    OUT="$(cat "$TMPROOT/out")"
    ERR="$(cat "$TMPROOT/err")"
}

check_sync_labels() {
    local label="$1" dir="$2"
    reset_logs
    run_in "$dir" sync-labels.sh --repo example-owner/example-repo --no-delete "$LABELS"
    eqv "$label: sync-labels --repo exits 0 (err=$ERR)" "0" "$RC"
    if grep -q '^gh label list --repo example-owner/example-repo' "$LOGS/gh.log"; then
        pass "$label: gh label list carries --repo"
    else
        fail "$label: gh label list --repo not called"
    fi
    if grep -q '^gh label create --repo example-owner/example-repo type:task' "$LOGS/gh.log"; then
        pass "$label: gh label create carries --repo"
    else
        fail "$label: gh label create --repo not called"
    fi
    if [ -s "$LOGS/glab.log" ]; then fail "$label: glab was called"; else pass "$label: glab not called"; fi
    if printf '%s' "$ERR" | grep -qE 'GitLab mode|unsupported or undetected forge'; then
        fail "$label: diverted into a non-github branch"
    else
        pass "$label: no gitlab / unsupported-forge error"
    fi
}

check_board_card() {
    local label="$1" dir="$2"
    reset_logs
    run_in "$dir" ensure-board-card.sh --repo example-owner/example-repo 7
    eqv "$label: ensure-board-card --repo exits 0" "0" "$RC"
    local last
    last="$(printf '%s\n' "$OUT" | tail -1)"
    if printf '%s' "$last" | grep -q 'reason=gitlab'; then
        fail "$label: skipped as gitlab" "$last"
    else
        pass "$label: not skipped as gitlab"
    fi
    if grep -q '^gh issue view 7 --repo example-owner/example-repo' "$LOGS/gh.log"; then
        pass "$label: gh issue view carries --repo"
    else
        fail "$label: gh issue view --repo not called" "out=$OUT"
    fi
}

case_begin "XF1 sync-labels --repo from a GitLab cwd takes the github branch" "bin/github-issues/sync-labels.sh"
check_sync_labels "XF1" "$GLCWD"
case_end

case_begin "XF2 sync-labels --repo from a non-checkout cwd takes the github branch" "bin/github-issues/sync-labels.sh"
check_sync_labels "XF2" "$PLAIN"
case_end

case_begin "XF3 ensure-board-card --repo from a GitLab cwd does not skip" "bin/github-issues/ensure-board-card.sh"
check_board_card "XF3" "$GLCWD"
case_end

case_begin "XF4 ensure-board-card --repo from a non-checkout cwd does not skip" "bin/github-issues/ensure-board-card.sh"
check_board_card "XF4" "$PLAIN"
case_end

case_begin "XF5 ensure-board-card rejects a malformed --repo before forge detection" "bin/github-issues/ensure-board-card.sh"
reset_logs
run_in "$GLCWD" ensure-board-card.sh --repo 'example-owner/bad;repo' 7
eqv "XF5: malformed --repo exits 2" "2" "$RC"
if [ -s "$LOGS/gh.log" ]; then fail "XF5: gh was called for a malformed --repo"; else pass "XF5: gh not called"; fi
case_end

case_begin "XF6 sync-labels without --repo keeps the legacy gitlab branch" "bin/github-issues/sync-labels.sh"
reset_logs
run_in "$GLCWD" sync-labels.sh --no-delete "$LABELS"
eqv "XF6: sync-labels exits 0 (err=$ERR)" "0" "$RC"
if grep -q '^glab api projects/example-owner%2Fwidgets/labels' "$LOGS/glab.log"; then
    pass "XF6: sync-labels used glab on the cwd project"
else
    fail "XF6: glab not called on the cwd project"
fi
if grep -q '^gh label' "$LOGS/gh.log"; then fail "XF6: gh label called"; else pass "XF6: gh label not called"; fi
case_end

case_begin "XF7 ensure-board-card without --repo keeps the legacy gitlab skip" "bin/github-issues/ensure-board-card.sh"
reset_logs
run_in "$GLCWD" ensure-board-card.sh 7
eqv "XF7: ensure-board-card exits 0" "0" "$RC"
eqv "XF7: skips as gitlab" "BOARD_CARD=skipped issue=7 reason=gitlab" "$(printf '%s\n' "$OUT" | tail -1)"
case_end

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
