# shellcheck shell=bash
# Tests: skills/migrate-tracker/scripts/run-issue-setup.sh
# Tags: TL2, scope:issue-specific, issue-3205, pm-field, migrate, projects-v2
# Sourced by tests/bin/feature-2473-commit-path.sh. #3205 MT-1b's backend: --step delete-deprecated reaches
# scripts/delete-deprecated.js with --repo, hands it --apply / --keep, and is a no-op (ABSENT=, no gh) off GitHub.
# gh is fake-gh.js board mode on a PATH dir, HOME and cwd of this fragment only, so forge.log stays untouched.
# delete-deprecated.js alone: tests/bin/feature-3205-tracker-pm-field-retire.js; MT-1b prompt contract:
# tests/skills/feature-2473-migrate-subskills-skill.sh.
# TL3 gap: the real GitHub board API, and the model following MT-1b of skills/migrate-tracker/SKILL.md.

DD_RIS="$SCRIPT_CHECKOUT_ROOT/$RIS_REL"
DD_BIN="$TMPBASE/dd-bin"
DD_HOME="$TMPBASE/dd-home"
DD_FAKE_GH="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2941-pm-state-cli/fake-gh.js"
command -v cygpath >/dev/null 2>&1 && DD_FAKE_GH="$(cygpath -m "$DD_FAKE_GH")"
mkdir -p "$DD_BIN" "$DD_HOME"
printf '#!/bin/bash\nexec node %q "$@"\n' "$DD_FAKE_GH" >"$DD_BIN/gh"
chmod +x "$DD_BIN/gh"
DD_LOG="$TMPBASE/dd-gh.log"
DD_BOARD="$TMPBASE/dd-board.json"
printf '{}' >"$TMPBASE/dd-map.json"
printf '{}' >"$TMPBASE/dd-store.json"
KEPT="$WORKFLOW_STATE_DIR/tracker-pm-field-kept.json"

DD_THREE='{"id":"PVTF_Content_Date","name":"Content Date","dataType":"DATE"},{"id":"PVTF_Status","name":"Status","dataType":"SINGLE_SELECT","options":[{"id":"o1","name":"Todo"},{"id":"o2","name":"In Progress"},{"id":"o3","name":"Done"}]},{"id":"PVTF_session_id","name":"session-id","dataType":"TEXT"}'
set_board() { if [ "$1" = with-pm ]; then printf '{"fields":[%s,{"id":"PVTF_pm","name":"pm","dataType":"TEXT"}]}' "$DD_THREE"; else printf '{"fields":[%s]}' "$DD_THREE"; fi >"$DD_BOARD"; }
board_has_pm() { grep -q '"name":"pm"' "$DD_BOARD"; }

# dd_checkout <name> <origin> -> prints a fresh git checkout $TMPBASE/<name> whose origin is <origin>. The name is
# an argument because a counter would not survive the $(...) subshell this runs in.
dd_checkout() {
  local d="$TMPBASE/${1:?}"
  harness_git_init "$d"
  git -C "$d" remote add origin "${2:?}"
  printf '%s' "$d"
}
# dd_run <step> <repo> <dir> [flag...] -> sets RC, OUT (stdout), ERR (stderr); the gh log starts empty.
dd_run() {
  local step="$1" repo="$2" dir="$3"
  shift 3
  : >"$DD_LOG"
  RC=0
  (cd "$TMPBASE" && PATH="$DD_BIN:$PATH" HOME="$DD_HOME" USERPROFILE="$DD_HOME" PM_FAKE_GH_LOG="$DD_LOG" \
    PM_FAKE_GH_MAP="$TMPBASE/dd-map.json" PM_FAKE_GH_PM_STORE="$TMPBASE/dd-store.json" PM_FAKE_GH_BOARD="$DD_BOARD" \
    bash "$DD_RIS" --step "$step" --repo "$repo" --root "$dir" "$@") >"$TMPBASE/dd-out" 2>"$TMPBASE/dd-err" || RC=$?
  OUT="$(cat "$TMPBASE/dd-out")"
  ERR="$(cat "$TMPBASE/dd-err")"
}
run_step() { dd_run delete-deprecated "$@"; }
gh_calls() { grep -c '' "$DD_LOG" || true; }
gh_deletes() { grep -c 'field-delete\|deleteProjectV2Field' "$DD_LOG" || true; }
has_line() { grep -Eq -- "$2" <<<"$1"; }
CTX() { printf 'rc=%s\nstdout=%s\nstderr=%s\ngh=%s' "$RC" "$OUT" "$ERR" "$(cat "$DD_LOG")"; }

case_begin "run-issue-setup-delete-deprecated-github" "skills/migrate-tracker/scripts/run-issue-setup.sh"
GH_DIR="$(dd_checkout dd-repo-github https://github.com/o/r.git)"

set_board with-pm
run_step o/r "$GH_DIR"
check "W1 no flag: exit 0" '[ "$RC" -eq 0 ]' "$(CTX)"
check "W1 no flag: delete-deprecated.js names the pm field of the repo's board" 'has_line "$OUT" "^DEPRECATED_FIELD=o/1 PVTF_pm$"' "$(CTX)"
check "W1 no flag: no DELETED= / KEPT=, no field-delete, the pm field stays" '! has_line "$OUT" "^(DELETED|KEPT)=" && [ "$(gh_deletes)" -eq 0 ] && board_has_pm' "$(CTX)"

set_board with-pm
run_step o/r "$GH_DIR" --apply
check "W2 --apply: exit 0, DEPRECATED_FIELD= then DELETED=" '[ "$RC" -eq 0 ] && has_line "$OUT" "^DEPRECATED_FIELD=o/1 PVTF_pm$" && has_line "$OUT" "^DELETED=$"' "$(CTX)"
check "W2 --apply: one field-delete of PVTF_pm, and the board loses the pm field" '[ "$(gh_deletes)" -eq 1 ] && grep -q "field-delete.*PVTF_pm" "$DD_LOG" && ! board_has_pm' "$(CTX)"

rm -f "$KEPT"
set_board with-pm
run_step o/r "$GH_DIR" --keep
check "W3 --keep: exit 0, KEPT=, no DELETED=" '[ "$RC" -eq 0 ] && has_line "$OUT" "^KEPT=$" && ! has_line "$OUT" "^DELETED="' "$(CTX)"
check "W3 --keep: no field-delete, the pm field stays" '[ "$(gh_deletes)" -eq 0 ] && board_has_pm' "$(CTX)"
check "W3 --keep: the board o/1 is recorded in the pinned state root" '[ -f "$KEPT" ] && grep -q "o/1" "$KEPT"' "$(CTX); kept=$(cat "$KEPT" 2>/dev/null || true)"
rm -f "$KEPT"

set_board three
run_step o/r "$GH_DIR" --apply
check "W4 a board without pm, --apply: exit 0, ABSENT=, nothing deleted" '[ "$RC" -eq 0 ] && has_line "$OUT" "^ABSENT=$" && ! has_line "$OUT" "^DEPRECATED_FIELD=" && [ "$(gh_deletes)" -eq 0 ]' "$(CTX)"

set_board with-pm
run_step o/r "$GH_DIR" --apply --keep
check "W5 --apply with --keep: exit 2, no gh call" '[ "$RC" -eq 2 ] && [ "$(gh_calls)" -eq 0 ] && board_has_pm' "$(CTX)"
dd_run repair o/r "$GH_DIR" --apply
check "W5 --apply with another step: exit 2 naming delete-deprecated, no gh call" '[ "$RC" -eq 2 ] && has_line "$ERR" "--apply applies to --step delete-deprecated only" && [ "$(gh_calls)" -eq 0 ]' "$(CTX)"

run_step o/r "$GH_DIR" --dry-run --apply
check "W6 --dry-run --apply: the plan line names --apply, no gh call, the pm field stays" '[ "$RC" -eq 0 ] && has_line "$OUT" "^\[dry-run\] would look for the retired pm field on the board of o/r \(github\), then run it with --apply$" && [ "$(gh_calls)" -eq 0 ] && board_has_pm' "$(CTX)"
case_end

case_begin "run-issue-setup-delete-deprecated-off-github" "skills/migrate-tracker/scripts/run-issue-setup.sh"
GL_DIR="$(dd_checkout dd-repo-gitlab https://gitlab.com/g/p.git)"
UK_DIR="$(dd_checkout dd-repo-unknown https://git.example.invalid/o/r.git)"
for target in "gitlab g/p $GL_DIR" "unknown o/r $UK_DIR"; do
  read -r label repo dir <<<"$target"
  for flag in "" --apply --keep; do
    rm -f "$KEPT"
    set_board with-pm
    run_step "$repo" "$dir" ${flag:+"$flag"}
    name="W7 off GitHub ($label) ${flag:-no flag}"
    check "$name: exit 0 and ABSENT= only" '[ "$RC" -eq 0 ] && has_line "$OUT" "^ABSENT=$" && ! has_line "$OUT" "^(DEPRECATED_FIELD|DELETED|KEPT)="' "$(CTX)"
    check "$name: an info line names the no-op" 'has_line "$ERR" "delete-deprecated: the retired pm field exists on GitHub boards only; nothing to do on (gitlab|unknown)"' "$(CTX)"
    check "$name: no gh call, no keep record, the pm field stays" '[ "$(gh_calls)" -eq 0 ] && [ ! -f "$KEPT" ] && board_has_pm' "$(CTX)"
  done
done
case_end
