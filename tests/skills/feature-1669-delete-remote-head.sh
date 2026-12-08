#!/usr/bin/env bash
# feature-1669-delete-remote-head.sh — #1669 D4/D9: the MM-3c remote-head delete CLI (decision order, fail-open contract).
# Tests: skills/merge-to-main/scripts/delete-remote-head.sh
# Tags: scope:issue-specific, merge-to-main, remote-head, skill, deliver, fail-open, TL2
# TL2: the CLI run from a neutral cwd against fixture repos (github / gitlab / no origin) and a fake
# gh first on PATH (tests/bin/feature-1669-remote-ref-delete/_gh-stub.sh). Contract: stdout is exactly
# REMOTE_HEAD=deleted|skipped|failed + REMOTE_HEAD_REASON=<token>; exit 0 except bad args (exit 2).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-1669-remote-ref-delete/_lib.sh"

# TL3 gap (not caught here): the real GitHub answers this CLI branches on — `isCrossRepository` on a
# real fork PR, the ref API's response shape (`.object.sha`), and the exact stderr text gh prints for a
# missing ref (the `HTTP 404` the already-gone branch keys on) versus auth / rate-limit / 5xx failures.
# Closest-to-action mitigation: any other failure reads as lookup-failed with a WARN, never as a
# silent skip; /sweep-branches collects what MM-3c left. category: forge-api-shape.

F_TMP="$(make_tmp)"
readonly F_TMP
trap 'cd / || true; rm -rf "$F_TMP"' EXIT
harness_isolate "$F_TMP"
CLI="$SCRIPT_CHECKOUT_ROOT/skills/merge-to-main/scripts/delete-remote-head.sh"

# mk_repo <dir> [origin-url] — a one-commit fixture repo on F1669_BRANCH (the PR head); no URL
# leaves it without an origin.
mk_repo() {
  harness_git_init "$1"
  git -C "$1" config user.email t@example.com
  git -C "$1" config user.name t
  git -C "$1" commit -q --allow-empty -m base
  git -C "$1" checkout -q -b "$F1669_BRANCH"
  [ -n "${2:-}" ] && git -C "$1" remote add origin "$2"
  return 0
}
mk_repo "$F_TMP/gh-wt" "https://github.com/example/repo.git"
mk_repo "$F_TMP/gl-wt" "https://gitlab.com/example/repo.git"
mk_repo "$F_TMP/no-origin-wt"
GH_WT="$(np "$F_TMP/gh-wt")"
f1669_stub_init "$F_TMP/stub"
mkdir -p "$F_TMP/cwd"
cd "$F_TMP/cwd" || exit 1

# run_cli [arg...] — the CLI from the neutral cwd; sets RC, OUT, ERR.
run_cli() {
  run_with_timeout 60 bash "$CLI" "$@" > "$F_TMP/out" 2> "$F_TMP/err"
  RC=$?
  OUT="$(cat "$F_TMP/out")"
  ERR="$(cat "$F_TMP/err")"
}

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$3] got=[$2] rc=${RC:-?} err=[${ERR:-}]"; fi; }
has() { case "$2" in *"$3"*) pass "$1" ;; *) fail "$1" "missing [$3] in [$2]" ;; esac; }
lacks() { case "$2" in *"$3"*) fail "$1" "unexpected [$3] in [$2]" ;; *) pass "$1" ;; esac; }

# expect <label> <REMOTE_HEAD> <REASON> — exit 0 and stdout exactly the two KEY=VALUE lines.
expect() {
  check "$1: exit 0" "$RC" "0"
  check "$1: stdout is exactly the two contract lines" "$OUT" "REMOTE_HEAD=$2
REMOTE_HEAD_REASON=$3"
}
# warned <label> <reason> — one WARN line naming the head branch and the reason.
warned() {
  has "$1: WARN line" "$ERR" "WARN: remote head branch ${3:-$F1669_BRANCH} not deleted ($2)"
}
no_delete() { check "$1: no DELETE" "$(f1669_log deleted.log)" ""; }
# gh_cwds — the distinct working directories the fake gh ran in, node-normalized (D3: cd to the worktree).
gh_cwds() {
  local line
  while IFS= read -r line; do np "$line"; done < <(f1669_log cwd.log) | sort -u
}

case_begin "CLI file is present" "skills/merge-to-main/scripts/delete-remote-head.sh"
if [ -f "$CLI" ]; then pass "delete-remote-head.sh exists"; else fail "delete-remote-head.sh exists" "missing: $CLI"; fi
case_end

case_begin "merged same-repo PR at the recorded SHA is deleted once" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
run_cli "$GH_WT" 42
expect "a" deleted deleted
check "a: no WARN" "$ERR" ""
check "a: DELETE endpoint" "$(f1669_log deleted.log)" "repos/example/repo/git/refs/heads/$F1669_BRANCH"
check "a: exactly one DELETE" "$(f1669_count calls.log '(-X ?|--method[ =])DELETE')" "1"
check "a: pr view asked for PR 42" "$(f1669_count calls.log '^pr view 42( |$)')" "1"
check "a: every gh call ran in the worktree" "$(gh_cwds)" "$GH_WT"
case_end

case_begin "head moved since the merge is skipped without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_ref "$F1669_BRANCH" "fedcba9876543210fedcba9876543210fedcba98"
run_cli "$GH_WT" 42
expect "b" skipped head-moved
warned "b" head-moved
no_delete "b"
case_end

case_begin "fork PR is skipped without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_pr MERGED "$F1669_BRANCH" "$F1669_SHA" true
run_cli "$GH_WT" 42
expect "c" skipped fork
warned "c" fork
no_delete "c"
case_end

case_begin "unmerged PR is skipped without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_pr OPEN "$F1669_BRANCH" "$F1669_SHA" false
run_cli "$GH_WT" 42
expect "d" skipped not-merged
warned "d" not-merged
no_delete "d"
case_end

case_begin "ref already gone (HTTP 404) is a silent skip" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_flag ref_404
run_cli "$GH_WT" 42
expect "e" skipped already-gone
check "e: no WARN" "$ERR" ""
no_delete "e"
case_end

case_begin "ref lookup failing other than 404 is lookup-failed with a WARN" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_flag ref_500
run_cli "$GH_WT" 42
expect "f" failed lookup-failed
warned "f" lookup-failed
no_delete "f"
case_end

case_begin "DELETE failure is delete-failed with a WARN and exit 0" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_flag delete.fail
run_cli "$GH_WT" 42
expect "g" failed delete-failed
warned "g" delete-failed
case_end

case_begin "gitlab origin is non-github, asks for manual deletion, and calls no gh" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
run_cli "$(np "$F_TMP/gl-wt")" 42
expect "h" skipped non-github
has "h: WARN line" "$ERR" "(non-github)"
if printf '%s' "$ERR" | grep -qi 'manual'; then pass "h: WARN says manual deletion"; else fail "h: WARN says manual deletion" "err=[$ERR]"; fi
check "h: no gh call" "$(f1669_log calls.log)" ""
case_end

case_begin "no origin is forge-unknown, asks for manual deletion, and calls no gh" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
run_cli "$(np "$F_TMP/no-origin-wt")" 42
expect "fu" skipped forge-unknown
has "fu: WARN line" "$ERR" "(forge-unknown)"
if printf '%s' "$ERR" | grep -qi 'manual'; then pass "fu: WARN says manual deletion"; else fail "fu: WARN says manual deletion" "err=[$ERR]"; fi
check "fu: no gh call" "$(f1669_log calls.log)" ""
case_end

case_begin "bad arguments exit 2 with usage and no gh call" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
run_cli "$GH_WT" abc
check "i: non-numeric PR exits 2" "$RC" "2"
if printf '%s' "$ERR" | grep -qi 'usage'; then pass "i: usage on stderr"; else fail "i: usage on stderr" "err=[$ERR]"; fi
run_cli "$(np "$F_TMP/does-not-exist")" 42
check "i: missing path exits 2" "$RC" "2"
run_cli
check "i: no arguments exits 2" "$RC" "2"
check "i: no gh call" "$(f1669_log calls.log)" ""
case_end

case_begin "pr view failure is lookup-failed with a WARN" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_flag pr_view.fail
run_cli "$GH_WT" 42
expect "pv" failed lookup-failed
has "pv: WARN line" "$ERR" "(lookup-failed)"
no_delete "pv"
case_end

case_begin "invalid head name is invalid-name without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_pr MERGED "a b" "$F1669_SHA" false
run_cli "$GH_WT" 42
expect "in" failed invalid-name
has "in: WARN line" "$ERR" "(invalid-name)"
no_delete "in"
case_end

case_begin "PR head other than the worktree's branch is branch-mismatch without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_pr MERGED "feature/other" "$F1669_SHA" false
f1669_ref "feature/other" "$F1669_SHA"
run_cli "$GH_WT" 42
expect "bm" skipped branch-mismatch
has "bm: WARN line" "$ERR" "(branch-mismatch)"
no_delete "bm"
case_end

case_begin "head name with # is invalid-name without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_pr MERGED "release#1" "$F1669_SHA" false
run_cli "$GH_WT" 42
expect "hash" failed invalid-name
no_delete "hash"
case_end

case_begin "unresolved repo identity is repo-unresolved without a DELETE" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_flag repo_view.fail
run_cli "$GH_WT" 42
expect "ru" failed repo-unresolved
warned "ru" repo-unresolved
no_delete "ru"
case_end

case_begin "SHA comparison ignores case" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
f1669_ref "$F1669_BRANCH" "0123456789ABCDEF0123456789ABCDEF01234567"
run_cli "$GH_WT" 42
expect "ci" deleted deleted
check "ci: one DELETE" "$(f1669_count calls.log '(-X ?|--method[ =])DELETE')" "1"
case_end

case_begin "re-run after a delete is already-gone and exits 0" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
run_cli "$GH_WT" 42
expect "rerun-1" deleted deleted
run_cli "$GH_WT" 42
expect "rerun-2" skipped already-gone
check "rerun-2: no WARN" "$ERR" ""
check "rerun: still exactly one DELETE" "$(f1669_count calls.log '(-X ?|--method[ =])DELETE')" "1"
case_end

case_begin "worktree path with a space is still deleted from that worktree" "skills/merge-to-main/scripts/delete-remote-head.sh"
f1669_stub_reset
mk_repo "$F_TMP/gh wt space" "https://github.com/example/repo.git"
SPACE_WT="$(np "$F_TMP/gh wt space")"
run_cli "$SPACE_WT" 42
expect "sp" deleted deleted
check "sp: no WARN" "$ERR" ""
check "sp: exactly one DELETE" "$(f1669_count calls.log '(-X ?|--method[ =])DELETE')" "1"
check "sp: every gh call ran in the spaced worktree" "$(gh_cwds)" "$SPACE_WT"
case_end

# One delete path (D1/D3): the CLI deletes only through the shared primitive, never a DELETE of its own.
case_begin "CLI deletes only through the shared remote_ref_delete primitive" "skills/merge-to-main/scripts/delete-remote-head.sh"
if grep -qE '^[[:space:]]*(\.|source)[[:space:]].*bin/lib/remote-ref-delete\.sh' "$CLI" 2>/dev/null; then
  pass "sources bin/lib/remote-ref-delete.sh"
else
  fail "sources bin/lib/remote-ref-delete.sh" "no source line in $CLI"
fi
if grep -vE '^[[:space:]]*#' "$CLI" 2>/dev/null | grep -qE '(^|[^_[:alnum:]])remote_ref_delete([^_[:alnum:]]|$)'; then
  pass "calls remote_ref_delete"
else
  fail "calls remote_ref_delete" "no call in $CLI"
fi
own_delete="MISSING_FILE"
[ -f "$CLI" ] && own_delete="$(grep -vE '^[[:space:]]*#' "$CLI" | grep -cE 'git/refs/heads|(-X|--method)[ =]?DELETE' || true)"
check "no DELETE or git/refs/heads of its own" "${own_delete:-0}" "0"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
