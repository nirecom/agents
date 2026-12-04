# shellcheck shell=bash
# Tests: bin/github-issues/migration/commit-migration-artifacts.sh, bin/repo-settings
# Tags: TL2, bin, migrate, repo-settings, github-issues, scope:issue-specific
# Sourced by tests/bin/feature-2473-commit-path.sh: each /migrate-* skill commits .agents.json via
# commit-migration-artifacts.sh --skill, and a re-run is idempotent. Uses common.sh.

case_begin "CP-tests-route" "bin/github-issues/migration/commit-migration-artifacts.sh"
R="$(fx tests-route)"
printf 'labels: [changed]\n' >"$R/.github/labels.yml"
node "$RS" --root "$(np "$R")" --write-tests "$TESTS_JSON" >/dev/null 2>&1
rc_w=$?
bash "$CMA" "$R" --skill migrate-tests >"$TMPBASE/out" 2>&1; rc=$?
check "tests route: --write-tests and the commit succeed" '[ "$rc_w" -eq 0 ] && [ "$rc" -eq 0 ]' "write=$rc_w commit=$rc $(tail -3 "$TMPBASE/out")"
check "tests route: HEAD holds .agents.json with the tests section" 'head_json "$R" "j.tests && j.tests.categorization===\"flat\""'
check "tests route: the commit holds .agents.json only (labels.yml not staged)" '[ "$(head_files "$R")" = ".agents.json" ] && [ -n "$(dirty "$R" .github/labels.yml)" ]' "files=[$(head_files "$R")]"
check "tests route: subject names /migrate-tests" 'subject "$R" | grep -q "/migrate-tests"' "subject=$(subject "$R")"
check "tests route: .agents.json is clean and the commit is pushed" 'committed_clean "$R" && pushed "$R"'
case_end

case_begin "CP-issues-route-no-push" "bin/github-issues/migration/commit-migration-artifacts.sh"
R="$(fx issues-route)"
before_bare="$(git -C "$R.git" rev-parse main)"
node "$RS" --root "$(np "$R")" --set-migrate issues >/dev/null 2>&1
rc_s=$?
bash "$CMA" "$R" --skill migrate-issues --no-push >"$TMPBASE/out" 2>&1; rc=$?
check "issues route: --set-migrate and the commit succeed" '[ "$rc_s" -eq 0 ] && [ "$rc" -eq 0 ]' "set=$rc_s commit=$rc $(tail -3 "$TMPBASE/out")"
check "issues route: HEAD holds migrate.issues done" 'head_json "$R" "j.migrate && j.migrate.issues===\"done\""'
check "issues route: subject names /migrate-issues" 'subject "$R" | grep -q "/migrate-issues"' "subject=$(subject "$R")"
check "issues route: .agents.json is clean" 'committed_clean "$R"'
check "issues route: --no-push leaves the bare repo where it was" '[ "$(git -C "$R.git" rev-parse main)" = "$before_bare" ] && [ "$(count "$R")" -eq 2 ]'
case_end

case_begin "CP-rerun-idempotent" "bin/github-issues/migration/commit-migration-artifacts.sh"
for skill in migrate-tests migrate-issues migrate-tracker migrate; do
  R="$(fx "rerun-$skill")"
  case "$skill" in
    migrate-tests) node "$RS" --root "$(np "$R")" --write-tests "$TESTS_JSON" >/dev/null 2>&1 ;;
    migrate-issues) node "$RS" --root "$(np "$R")" --set-migrate issues >/dev/null 2>&1 ;;
    migrate-tracker) node "$RS" --root "$(np "$R")" --set-migrate tracker >/dev/null 2>&1 ;;
    migrate) printf '%s\n' "$DONE_JSON" >"$R/.agents.json" ;;
  esac
  bash "$CMA" "$R" --skill "$skill" >"$TMPBASE/out" 2>&1
  rc1=$?
  head1="$(git -C "$R" rev-parse HEAD)"
  bare1="$(git -C "$R.git" rev-parse main 2>/dev/null)"
  bash "$CMA" "$R" --skill "$skill" >"$TMPBASE/out2" 2>&1
  rc2=$?
  check "rerun $skill: the first run commits and pushes .agents.json" '[ "$rc1" -eq 0 ] && [ "$(count "$R")" -eq 2 ] && [ "$bare1" = "$head1" ]' "rc=$rc1 commits=$(count "$R") $(tail -3 "$TMPBASE/out")"
  check "rerun $skill: the second run succeeds and moves neither HEAD nor the bare repo" '[ "$rc2" -eq 0 ] && [ "$(git -C "$R" rev-parse HEAD)" = "$head1" ] && [ "$(git -C "$R.git" rev-parse main 2>/dev/null)" = "$bare1" ] && committed_clean "$R"' "rc=$rc2 $(tail -3 "$TMPBASE/out2")"
done
case_end
