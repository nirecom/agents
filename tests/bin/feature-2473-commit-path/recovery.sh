# shellcheck shell=bash
# Tests: bin/github-issues/migration/commit-migration-artifacts.sh, bin/migrate-needs
# Tags: TL2, bin, migrate, github-issues, scope:issue-specific
# Sourced by tests/bin/feature-2473-commit-path.sh: --skill is required, and --skill migrate recovers
# a left-over .agents.json. Uses common.sh.

case_begin "CP-skill-required" "bin/github-issues/migration/commit-migration-artifacts.sh"
for args in "" "--skill nonsense"; do
  name="skill-${args:-none}"
  R="$(fx "${name// /-}")"
  printf '%s\n' "$DONE_JSON" >"$R/.agents.json"
  n0="$(count "$R")"
  # shellcheck disable=SC2086
  bash "$CMA" "$R" $args --no-push >"$TMPBASE/out" 2>&1; rc=$?
  check "--skill '${args:-<absent>}': exit 1" '[ "$rc" -eq 1 ]' "rc=$rc $(tail -2 "$TMPBASE/out")"
  check "--skill '${args:-<absent>}': nothing committed" '[ "$(count "$R")" -eq "$n0" ]'
done
case_end

case_begin "CP-recovery-skill-migrate" "bin/github-issues/migration/commit-migration-artifacts.sh"
R="$(fx recovery)"
printf '%s\n' "$DONE_JSON" >"$R/.agents.json"
bash "$CMA" "$R" --skill migrate --no-push >"$TMPBASE/out" 2>&1; rc=$?
check "recovery: --skill migrate commits the left-over .agents.json" '[ "$rc" -eq 0 ] && [ "$(head_files "$R")" = ".agents.json" ]' "rc=$rc $(tail -2 "$TMPBASE/out")"
mn="$(cd "$R" && node "$MN" --root "$(np "$R")" 2>&1)"
check "recovery: bin/migrate-needs then reports NEEDED empty and UNCOMMITTED=0" 'printf "%s\n" "$mn" | grep -qx "NEEDED=" && printf "%s\n" "$mn" | grep -qx "UNCOMMITTED=0"' "$mn"
case_end
