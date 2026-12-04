# shellcheck shell=bash
# Tests: skills/migrate-tracker/scripts/run-issue-setup.sh
# Tags: TL2, bin, migrate, github-issues, scope:issue-specific
# Sourced by tests/bin/feature-2473-commit-path.sh: run-issue-setup.sh --step record-done commits
# migrate.tracker done, its refusals write nothing, and a malformed --repo is refused on every step.
# Uses common.sh (fx, FAKE / ris_ready with the mock preflight).

case_begin "CP-tracker-route" "skills/migrate-tracker/scripts/run-issue-setup.sh"
if ! ris_ready; then
  fail "CP-tracker-route" "$NO_RIS"
else
  R="$(fx tracker-route)"
  printf 'labels: [changed]\n' >"$R/.github/labels.yml"
  bash "$FAKE/$RIS_REL" --step record-done --repo o/r --root "$R" >"$TMPBASE/out" 2>&1; rc=$?
  check "tracker route: record-done succeeds" '[ "$rc" -eq 0 ]' "rc=$rc $(tail -3 "$TMPBASE/out")"
  check "tracker route: HEAD holds migrate.tracker done" 'head_json "$R" "j.migrate && j.migrate.tracker===\"done\""'
  check "tracker route: the commit holds .agents.json only (labels.yml not staged)" '[ "$(head_files "$R")" = ".agents.json" ] && [ -n "$(dirty "$R" .github/labels.yml)" ]' "files=[$(head_files "$R")]"
  check "tracker route: subject names /migrate-tracker" 'subject "$R" | grep -q "/migrate-tracker"' "subject=$(subject "$R")"
  check "tracker route: .agents.json is clean and the commit is pushed" 'committed_clean "$R" && pushed "$R"'
fi
case_end

case_begin "CP-record-done-refusals" "skills/migrate-tracker/scripts/run-issue-setup.sh"
if ! ris_ready; then
  fail "CP-record-done-refusals" "$NO_RIS"
else
  for spec in "no-root:x:o/r:0" "origin-mismatch:2:other/x:0" "no-board:1:o/r:1"; do
    IFS=: read -r label want repo board <<<"$spec"
    R="$(fx "rd-$label")"
    n0="$(count "$R")"
    if [ "$label" = "no-root" ]; then
      (cd "$R" && GH_MOCK_PROJECT_RC="$board" bash "$FAKE/$RIS_REL" --step record-done --repo "$repo") >"$TMPBASE/out" 2>&1
    else
      GH_MOCK_PROJECT_RC="$board" bash "$FAKE/$RIS_REL" --step record-done --repo "$repo" --root "$R" >"$TMPBASE/out" 2>&1
    fi
    rc=$?
    if [ "$want" = "x" ]; then ok_rc='[ "$rc" -ne 0 ]'; else ok_rc='[ "$rc" -eq "$want" ]'; fi
    check "record-done $label: refused (rc=$rc)" "$ok_rc" "$(tail -3 "$TMPBASE/out")"
    check "record-done $label: no .agents.json written, no commit added" '[ ! -e "$R/.agents.json" ] && [ "$(count "$R")" -eq "$n0" ]'
  done
fi
case_end

# A --repo that is not whole-string OWNER/REPO is refused before any dispatch on every step. The mock
# preflight logs nothing, so check-project's rc=2 is the proof it was not reached: a run reaching it
# answers the mock rc 0, as the sanctioned counterpart below shows.
case_begin "CP-repo-format-refusals" "skills/migrate-tracker/scripts/run-issue-setup.sh"
if ! ris_ready; then
  fail "CP-repo-format-refusals" "$NO_RIS"
else
  R="$(fx repo-format)"
  n0="$(count "$R")"
  CANARY="$TMPBASE/repo-canary"
  for bad in $'o/r\nx' $'o/r\n' "o/r;touch $CANARY" 'o/r$(touch '"$CANARY"')' 'o/r`touch '"$CANARY"'`' 'o/r|x' 'o/r x' 'o/r&x' 'noslash' 'o/r/x' '/r' 'o/'; do
    printf -v shown '%q' "$bad"
    for step in labels check-project ensure-project record-done; do
      GH_MOCK_PROJECT_RC=0 bash "$FAKE/$RIS_REL" --step "$step" --repo "$bad" --root "$R" >"$TMPBASE/out" 2>&1; rc=$?
      check "bad --repo $shown $step: exit 2 with the invalid --repo line, no canary, no .agents.json, no commit" '[ "$rc" -eq 2 ] && grep -q "^Error: invalid --repo value" "$TMPBASE/out" && [ ! -e "$CANARY" ] && [ ! -e "$R/.agents.json" ] && [ "$(count "$R")" -eq "$n0" ]' "rc=$rc $(tail -3 "$TMPBASE/out")"
    done
  done
  GH_MOCK_PROJECT_RC=0 bash "$FAKE/$RIS_REL" --step check-project "--repo=o/r;x" --root "$R" >"$TMPBASE/out" 2>&1; rc=$?
  check "bad --repo=VALUE form: exit 2 with the invalid --repo line" '[ "$rc" -eq 2 ] && grep -q "^Error: invalid --repo value" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
  check "bad --repo: gh and glab were not started (forge.log empty)" '[ ! -s "$TMPBASE/forge.log" ]' "$(cat "$TMPBASE/forge.log" 2>/dev/null)"
  GH_MOCK_PROJECT_RC=0 bash "$FAKE/$RIS_REL" --step check-project --repo o/r --root "$R" >"$TMPBASE/out" 2>&1; rc=$?
  check "sanctioned --repo o/r check-project: reaches the mock preflight, exit 0" '[ "$rc" -eq 0 ] && ! grep -q "invalid --repo" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
  bash "$FAKE/$RIS_REL" --step labels --repo my-org.x/re_po.y --root "$R" --dry-run >"$TMPBASE/out" 2>&1; rc=$?
  check "sanctioned dotted/hyphenated --repo: exit 0, planned, no invalid --repo" '[ "$rc" -eq 0 ] && ! grep -q "invalid --repo" "$TMPBASE/out" && grep -q "would sync the labels of my-org.x/re_po.y" "$TMPBASE/out"' "rc=$rc $(cat "$TMPBASE/out")"
fi
case_end
