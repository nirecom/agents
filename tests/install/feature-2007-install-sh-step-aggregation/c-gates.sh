#!/usr/bin/env bash
# c-gates.sh — install.sh's own skips and refusals stay out of the Failed list and the nightly line (#2007).
# Tests: install.sh
# Tags: TL2, installer, step-aggregation, fail-safe, scope:issue-specific, pwsh-not-required
set -uo pipefail
_C_GATES_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$_C_GATES_SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# With no claude on PATH the session-sync gate skips the step itself; a skip is not a failure.
case_begin "session-sync-skip-is-not-a-failure" "install.sh"
SB="$(make_sandbox no-claude)"
ck "fixture: claude is not resolvable on the filtered PATH" "no" "$(PATH="$SB/shim:$(path_without_claude)" bash -c 'type claude >/dev/null 2>&1 && echo yes || echo no')"
run_install "$SB" no-claude
ck "no claude: install.sh exits 0" "0" "$(cat "$SB/rc.txt")"
ck_out "no claude: the skip message is printed" "$SB" yes "Claude Code not found. Session sync skipped."
ck "no claude: the session-sync-init step is not run" "no" "$(called "$SB" session-sync-init)"
ck_out "no claude: no Failed heading" "$SB" no "=== Failed ("
ck_out "no claude: Done is printed" "$SB" yes "=== Done ==="
case_end

# The Windows-shell refusal comes before any step; the nightly line must not be printed for it.
case_begin "windows-shell-refusal-prints-no-nightly-line" "install.sh"
SB="$(make_sandbox mingw "MINGW64_NT-10.0")"
run_install "$SB"
ck "MINGW: install.sh exits 1" "1" "$(cat "$SB/rc.txt")"
ck_out "MINGW: the refusal names install.ps1" "$SB" yes "Use install.ps1 instead"
ck_out "MINGW: no nightly jobs schedule line" "$SB" no "Nightly jobs schedule:"
ck "MINGW: no step ran" "" "$(ls "$SB/calls")"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
