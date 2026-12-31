#!/usr/bin/env bash
# Tests: install/path-exposed-commands.txt, install/win/dotfileslink.ps1, install/linux/dotfileslink.sh, skills/review-code-security/scripts/run-quality-gates.sh
# Tags: install, dotfileslink, path, ssot, security-gate, scope:common, pwsh-not-required, TL2
# The incident: run-quality-gates.sh called gates by bare name with `|| true`; three had no ~/.local/bin shim, so the
# security review was green although they never ran. Each PATH command was written twice, once per installer.
# So one list names them and both installers loop over it. The uv launchers (doc-append ...) are outside the list.
# TL3 gap: only the installers' text is read here. That a launcher runs (the `wsl bash -c` hop), keeps its execute bit,
# and wins the PATH order on a real machine is not seen.
# Closest-to-action mitigation: bin/check-verification-gate.sh category: installer, at the USER_VERIFIED preflight.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

SSOT_REL="install/path-exposed-commands.txt"
SSOT="$SCRIPT_CHECKOUT_ROOT/$SSOT_REL"
WIN="$SCRIPT_CHECKOUT_ROOT/install/win/dotfileslink.ps1"
LINUX="$SCRIPT_CHECKOUT_ROOT/install/linux/dotfileslink.sh"

export TEST_FIXTURE_GROUP=install-path-exposed-commands
_SUBDIR="$SCRIPT_CHECKOUT_ROOT/tests/install/install-path-exposed-commands"
source "$_SUBDIR/lib.sh"
source "$_SUBDIR/list-rows.sh"
source "$_SUBDIR/installer-rows.sh"
source "$_SUBDIR/parser-canary.sh"

# check, ssot_entries, pinned_in_list and T8/T8b/T8c stay in this file, not in the folder:
# tests/skills/feature-confirm-flags-static.sh section 9 and tests/tests/fix-1967-c9-delegation-mutation.sh
# read and mutate them here, by path.
check() { # <desc> <want> <got>
  if [ "$3" = "$2" ]; then pass "$1"; else fail "$1 -- want [$2] got [$3]"; fi
}

# One command per line; `#` comment lines and blank lines tolerated. Trailing whitespace is
# stripped so a stray space cannot silently create a second, different entry.
ssot_entries() {
  [ -f "$SSOT" ] || return 0
  sed -e 's/\r$//' -e 's/[[:space:]]*$//' "$SSOT" \
    | grep -vE '^[[:space:]]*(#|$)' \
    | sed -e 's/^[[:space:]]*//'
}

# The one predicate T8, T8b and T9 go through (CPR-SSOT): how many lines of <list-text> are
# exactly <cmd>. Two hand-written greps is how the pin and its control drift apart.
pinned_in_list() { # <list-text> <cmd>
  printf '%s\n' "$1" | grep -cx -- "$2" || true
}

# The skill script T7 parses. Here because bin/check-root-names/classification.json allows
# the quoted main-worktree path in this file only.
canary_skill_script() { # <bare-name> <full-path-name>
  cat <<EOF
#!/usr/bin/env bash
set -uo pipefail
$1 --base "\$MERGE_BASE" || true
"\${AGENTS_MAIN_ROOT}/bin/$2" --base "\$MERGE_BASE" || true
EOF
}

# ---- T8: the confirm-flags helper is on the list (#1967) --------------------

# Not a fourth name inside T6, which pins one incident: get-config-var is never invoked by
# bare name from skills/**/scripts/*.sh, so T1 cannot see it fall off the list.

# EXECUTED-ROW BUDGET (#1967). A table-driven test whose table is empty, or whose loop is
# never reached, reports zero assertions and still exits 0.
T8_ROWS=0
T8_ROWS_EXPECTED=5   # 2 rows in T8_CASES + 3 rows in T8B_CASES

# Global, incremented inside the loops, asserted from a SEPARATE function on the run list:
# a count asserted at the end of T8's own body would be skipped by the same early `return`
# that makes the loop unreachable, which is one of the two shapes it must catch.

# The named list shapes the case tables below draw on. Every variant except missing-list is
# built FROM the real list, so no case can quietly stop describing what
# install/path-exposed-commands.txt actually holds. missing-list is the "someone deleted the
# SSOT" shape, produced by pointing ssot_entries at a path that does not exist rather than by
# hand-writing an empty string -- that way it exercises the real reader.
t8_list_variant() { # <variant>
  case "$1" in
    present)      printf '%s\n' "$ENTRIES" ;;
    duplicate)    printf '%s\n%s\n' "$ENTRIES" "get-config-var" ;;
    removed)      printf '%s\n' "$ENTRIES" | grep -vx -- "get-config-var" || true ;;
    empty-list)   printf '' ;;
    missing-list) ( SSOT="$SSOT.no-such-file"; ssot_entries ) ;;
    *) echo "HARNESS ERROR: unknown T8 list variant '$1'" >&2; exit 2 ;;
  esac
}

# Table-driven, one row per named case (`case-id|variant|expected-count|label`), because the
# claim under test is about the predicate across a RANGE of list shapes; bespoke one-shot
# functions hide which shapes were never tried.
t8_get_config_var_pinned() {
  local id variant want label
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T8[get-config-var]: the confirm-flags helper is on the list -- $SSOT_REL does not exist"
    return 0
  fi
  while IFS='|' read -r id variant want label; do
    [ -n "$id" ] || continue
    T8_ROWS=$((T8_ROWS + 1))
    check "T8[get-config-var/$id]: $label" \
      "$want" "$(pinned_in_list "$(t8_list_variant "$variant")" "get-config-var")"
  done <<'T8_CASES'
present|present|1|the confirm-flags helper is on the list
duplicate|duplicate|2|a second identical entry is counted, not collapsed (the predicate counts, it does not merely answer yes)
T8_CASES
}

# The negative control for T8's predicate -- the role T7 plays for derive_bare_invocations().
# Each row feeds pinned_in_list a list the entry is NOT on and requires 0: if the predicate
# ever degenerates into something that answers 1 unconditionally, T8 keeps reporting green
# while pinning nothing, and only these rows notice. Three shapes, because "removed" alone
# would not catch a predicate that answers 1 for any input it cannot parse.
t8b_pin_negative_control() {
  local id variant want label
  if [ "$SSOT_PRESENT" -eq 0 ]; then
    fail "T8b[get-config-var]: the pin detects removal from the list -- $SSOT_REL does not exist"
    return 0
  fi
  while IFS='|' read -r id variant want label; do
    [ -n "$id" ] || continue
    T8_ROWS=$((T8_ROWS + 1))
    check "T8b[get-config-var/$id]: $label" \
      "$want" "$(pinned_in_list "$(t8_list_variant "$variant")" "get-config-var")"
  done <<'T8B_CASES'
removed|removed|0|the pin detects removal from the list
empty-list|empty-list|0|an empty list is reported as not pinned
missing-list|missing-list|0|a list file that does not exist is reported as not pinned
T8B_CASES
}

# ---- T8c: the two tables above actually executed their rows (#1967) ---------
# The coverage-integrity assertion for T8/T8b. An empty case table, a heredoc whose
# delimiter drifted, or an early `return` in front of either loop all leave both functions
# reporting nothing at all. Exact equality, not `> 0`: a row silently dropped from either
# table is the same loss of coverage as the whole table going empty, and must be re-budgeted
# deliberately by editing T8_ROWS_EXPECTED.
t8c_row_budget() {
  check "T8c[get-config-var]: T8 and T8b together executed every case row (0 would mean an empty or unreachable table reporting green)" \
    "$T8_ROWS_EXPECTED" "$T8_ROWS"
}

DERIVED="$(derive_bare_invocations)"
ENTRIES="$(ssot_entries)"

# An absent list is a FAILURE, never a skip: a skip would report green on precisely the build
# this file was written to condemn. Every row still runs and still says what it wanted.
SSOT_PRESENT=0
[ -f "$SSOT" ] && SSOT_PRESENT=1

case_begin "every-entry-is-a-usable-command" "install/path-exposed-commands.txt"
t0_list_exists
t1_invocations_covered
t2_entries_are_executable
t5_format
t6_regression_pin
t8_get_config_var_pinned
t8b_pin_negative_control
t8c_row_budget
case_end

case_begin "both-installers-loop-over-the-list" "install/win/dotfileslink.ps1"
t3_installers_loop
t4_platform_symmetry
case_end

case_begin "bare-name-parser-canary" "skills/review-code-security/scripts/run-quality-gates.sh"
t7_parser_canary
case_end

case_begin "native-list-entries-are-usable-commands" "install/linux/dotfileslink.sh"
t9_native_list
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
exit "$FAIL"
