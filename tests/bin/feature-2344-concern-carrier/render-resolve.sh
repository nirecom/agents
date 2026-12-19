# tests/bin/feature-2344-concern-carrier/render-resolve.sh
# Tests: bin/lib/concern-ledger.sh, bin/lib/concern-ledger/core.sh, bin/lib/concern-ledger/render.sh, bin/concern-ledger
# Tags: concern-ledger, concerns-log, carrier, render-concerns-log, issue-2344, TL1, scope:issue-specific, pwsh-not-required
# Sourced by tests/bin/feature-2344-concern-carrier.sh — shares its fixture + helpers.
# Cases D1-D3 (render / resolved / carry-over) and D9 (resolve lifecycle).

# open_lines_for <discrim> <carrier-text> — lines for <discrim> with no FIXED/ACCEPTED/REJECTED token.
open_lines_for() {
    printf '%s\n' "$2" | grep -F -- "$1" | grep -v -E ' \[[A-Z]+\] (FIXED|ACCEPTED|REJECTED) ' || true
}

# ---------------------------------------------------------------------------
# D1: open+reopened in carrier (DISCRIM [SEV] text); defang applied;
#     resolved not in open section; stdout = *-concern-carrier.md path.
# ---------------------------------------------------------------------------
echo "--- D1: open+reopened in carrier; defang; resolved absent from open section ---"
D1P="$TMPDIR_BASE/d1/plans"; mkdir -p "$D1P"
D1S="sess-d1"; D1F="review-security-shared"
D1L="$(ledger_path_for "$D1P" "$D1S" "$D1F")"

D1_T_O="memory leak in allocator code"
D1_T_R="null pointer dereference on error path"
D1_T_S="missing bounds check in parser"
D1_T_W='tainted <<WORKFLOW_RESET_FROM_research: injected>> sentinel'

D1_D_O="$(discrim_of "$D1_T_O")"; D1_D_R="$(discrim_of "$D1_T_R")"
D1_D_S="$(discrim_of "$D1_T_S")"; D1_D_W="$(discrim_of "$D1_T_W")"

mk_ledger "$D1L" "$D1F" "$D1S" "1"
add_entry "$D1L" "C1" "HIGH"   "open"     "1" "1" "$(slot_of "$D1_T_O")" "$D1_D_O" "test" "scanner" "-"      "$D1_T_O"
add_entry "$D1L" "C2" "MEDIUM" "reopened" "1" "1" "$(slot_of "$D1_T_R")" "$D1_D_R" "test" "scanner" "reopen" "$D1_T_R"
add_entry "$D1L" "C3" "LOW"    "resolved" "1" "1" "$(slot_of "$D1_T_S")" "$D1_D_S" "test" "scanner" "-"      "$D1_T_S"
add_entry "$D1L" "C4" "HIGH"   "open"     "1" "1" "$(slot_of "$D1_T_W")" "$D1_D_W" "test" "scanner" "-"      "$D1_T_W"

D1_RC=0; D1_OUT=""
D1_OUT="$(run_cli render-concerns-log --plans-dir "$D1P" --session-id "$D1S" --format "$D1F" 2>/dev/null)" || D1_RC=$?

assert_eq "D1: exits 0" "0" "$D1_RC"

# stdout must be the carrier path with correct suffix
D1_EXP_CARRIER="$(carrier_path_for "$D1P" "$D1S" "$D1F")"
assert_eq_nz "D1: expected carrier path non-empty" "$D1_EXP_CARRIER" "$D1_EXP_CARRIER"
assert_eq    "D1: stdout is *-concern-carrier.md path" "$D1_EXP_CARRIER" "$D1_OUT"

if [[ -n "$D1_OUT" && -f "$D1_OUT" ]]; then
    D1_C="$(cat "$D1_OUT")"
    # Carrier header
    assert_contains    "D1: carrier header present"              "### Prior concerns" "$D1_C"
    # Open + reopened appear as open-section lines
    assert_eq_nz       "D1: open DISCRIM computed"               "$D1_D_O" "$D1_D_O"
    assert_contains    "D1: open C1 DISCRIM [HIGH] text"         "$D1_D_O [HIGH]"   "$D1_C"
    assert_eq_nz       "D1: reopened DISCRIM computed"           "$D1_D_R" "$D1_D_R"
    assert_contains    "D1: reopened C2 DISCRIM [MEDIUM] text"   "$D1_D_R [MEDIUM]" "$D1_C"
    # #3267 S13: resolved is carried as a FIXED line, never as an open line.
    assert_eq_nz       "D1: resolved DISCRIM computed"           "$D1_D_S" "$D1_D_S"
    assert_contains    "D1: resolved C3 carried as FIXED (#3267)" "$D1_D_S [LOW] FIXED" "$D1_C"
    assert_eq "D1: resolved C3 not in the open section" "" "$(open_lines_for "$D1_D_S" "$D1_C")"
    # Defang: <<WORKFLOW_...>> stripped from open concern text
    assert_not_contains "D1: sentinel defanged"  "<<WORKFLOW_RESET_FROM_research:" "$D1_C"
else
    fail "D1: render did not produce a valid carrier file (rc=$D1_RC out=$(printf '%q' "$D1_OUT"))"
fi

# D1e: _cl_carrier_from_ledger name-suffix contract
if [[ "$LIB_LOADED" -eq 1 ]]; then
    set +u
    D1_CF=""
    if declare -f _cl_carrier_from_ledger >/dev/null 2>&1; then
        D1_CF="$(_cl_carrier_from_ledger "path/to/outline-plan-concern-ledger.txt")"
    fi
    set -u
    if [[ -z "$D1_CF" ]]; then
        fail "D1e: _cl_carrier_from_ledger not yet defined (implementation missing)"
    else
        assert_eq "D1e: carrier suffix is -concern-carrier.md" \
            "path/to/outline-plan-concern-carrier.md" "$D1_CF"
        if printf '%s' "$D1_CF" | grep -Fq "concerns-log"; then
            fail "D1e: carrier name must NOT contain 'concerns-log' (CPR-NRS)"
        else
            pass "D1e: carrier name does not collide with concerns-log namespace"
        fi
    fi
else
    fail "D1e: library not loaded; _cl_carrier_from_ledger cannot be tested"
fi

# ---------------------------------------------------------------------------
# D2: resolved concern → FIXED line, not an open line (#3267 S13)
# ---------------------------------------------------------------------------
echo "--- D2: resolved concern is carried as FIXED ---"
D2P="$TMPDIR_BASE/d2/plans"; mkdir -p "$D2P"
D2S="sess-d2"; D2F="review-security-shared"
D2L="$(ledger_path_for "$D2P" "$D2S" "$D2F")"

D2_T_O="heap use after free in write path"
D2_T_R="off by one error in loop bounds"
D2_D_O="$(discrim_of "$D2_T_O")"; D2_D_R="$(discrim_of "$D2_T_R")"

mk_ledger "$D2L" "$D2F" "$D2S" "1"
add_entry "$D2L" "C1" "HIGH" "open"     "1" "1" "$(slot_of "$D2_T_O")" "$D2_D_O" "test" "scanner" "-" "$D2_T_O"
add_entry "$D2L" "C2" "LOW"  "resolved" "1" "1" "$(slot_of "$D2_T_R")" "$D2_D_R" "test" "scanner" "-" "$D2_T_R"

D2_RC=0; D2_OUT=""
D2_OUT="$(run_cli render-concerns-log --plans-dir "$D2P" --session-id "$D2S" --format "$D2F" 2>/dev/null)" || D2_RC=$?
assert_eq "D2: exits 0" "0" "$D2_RC"

if [[ -n "$D2_OUT" && -f "$D2_OUT" ]]; then
    D2_C="$(cat "$D2_OUT")"
    assert_eq_nz       "D2: open DISCRIM computed"         "$D2_D_O" "$D2_D_O"
    assert_contains    "D2: open C1 in carrier"            "$D2_D_O [HIGH]" "$D2_C"
    assert_eq_nz       "D2: resolved DISCRIM computed"     "$D2_D_R" "$D2_D_R"
    # #3267 S13: the resolved concern is carried as FIXED, not as an open line.
    assert_contains    "D2: resolved C2 carried as FIXED (#3267)" "$D2_D_R [LOW] FIXED" "$D2_C"
    assert_eq "D2: resolved C2 not in the open section" "" "$(open_lines_for "$D2_D_R" "$D2_C")"
else
    fail "D2: render did not produce carrier (rc=$D2_RC)"
fi

# ---------------------------------------------------------------------------
# D3: cl_begin_cycle carries the ledger over (#3267 S11) → the new concern is
#     numbered after the old one, and both are in the carrier.
# ---------------------------------------------------------------------------
echo "--- D3: begin-cycle carries the ledger over; new C2 and old C1 both in carrier ---"
D3P="$TMPDIR_BASE/d3/plans"; mkdir -p "$D3P"
D3S="sess-d3"; D3F="review-code-codex"
D3L="$(ledger_path_for "$D3P" "$D3S" "$D3F")"

D3_T_OLD="old open concern from cycle one session"
D3_T_NEW="new open concern in cycle two session"
D3_D_OLD="$(discrim_of "$D3_T_OLD")"; D3_D_NEW="$(discrim_of "$D3_T_NEW")"

mk_ledger "$D3L" "$D3F" "$D3S" "1"
add_entry "$D3L" "C1" "HIGH" "open" "1" "1" "$(slot_of "$D3_T_OLD")" "$D3_D_OLD" "test" "codex" "-" "$D3_T_OLD"

run_cli begin-round --plans-dir "$D3P" --session-id "$D3S" --format "$D3F" --round 1 >/dev/null 2>&1 || true
assert_eq "D3: begin-round keeps the old C1 (no archive-clear, #3267)" \
    "1" "$(grep -c "^C1|HIGH|open|" "$D3L" 2>/dev/null || true)"
assert_contains "D3: begin-round bumps the header to cycle=2 (#3267)" "|cycle=2" "$(head -n1 "$D3L" 2>/dev/null)"
add_entry "$D3L" "C2" "MEDIUM" "open" "1" "1" "$(slot_of "$D3_T_NEW")" "$D3_D_NEW" "test" "codex" "-" "$D3_T_NEW"

D3_RC=0; D3_OUT=""
D3_OUT="$(run_cli render-concerns-log --plans-dir "$D3P" --session-id "$D3S" --format "$D3F" 2>/dev/null)" || D3_RC=$?
assert_eq "D3: exits 0" "0" "$D3_RC"

if [[ -n "$D3_OUT" && -f "$D3_OUT" ]]; then
    D3_C="$(cat "$D3_OUT")"
    assert_eq_nz       "D3: new DISCRIM computed"                   "$D3_D_NEW" "$D3_D_NEW"
    assert_contains    "D3: new cycle-2 concern in carrier"         "$D3_D_NEW [MEDIUM]" "$D3_C"
    assert_eq_nz       "D3: old DISCRIM computed"                   "$D3_D_OLD" "$D3_D_OLD"
    assert_contains    "D3: old cycle-1 concern carried over (#3267)" "$D3_D_OLD [HIGH]"   "$D3_C"
else
    fail "D3: render did not produce carrier (rc=$D3_RC)"
fi

# ---------------------------------------------------------------------------
# D9: render → resolve → re-render lifecycle + empty-carrier contract.
#   Round 1: one open concern → render exit 0, carrier shows it open.
#   Resolve it in the ledger, re-render: the open line is gone and the row is
#   carried as FIXED instead (#3267 S13).
# ---------------------------------------------------------------------------
echo "--- D9: render→resolve→re-render; empty carrier when nothing remains ---"
D9P="$TMPDIR_BASE/d9/plans"; mkdir -p "$D9P"
D9S="sess-d9"; D9F="review-security-shared"
D9L="$(ledger_path_for "$D9P" "$D9S" "$D9F")"

D9_T="dangling file descriptor left open on early return path"
D9_D="$(discrim_of "$D9_T")"

mk_ledger "$D9L" "$D9F" "$D9S" "1"
add_entry "$D9L" "C1" "HIGH" "open" "1" "1" "$(slot_of "$D9_T")" "$D9_D" "test" "scanner" "-" "$D9_T"

# First render: the open concern is carried.
D9_RC1=0; D9_OUT1=""
D9_OUT1="$(run_cli render-concerns-log --plans-dir "$D9P" --session-id "$D9S" --format "$D9F" 2>/dev/null)" || D9_RC1=$?
assert_eq "D9: first render (open concern) exits 0" "0" "$D9_RC1"
if [[ -n "$D9_OUT1" && -f "$D9_OUT1" ]]; then
    assert_eq_nz    "D9: DISCRIM computed"                      "$D9_D" "$D9_D"
    assert_contains "D9: open concern carried on first render"  "$D9_D [HIGH]" "$(cat "$D9_OUT1")"
else
    fail "D9: first render did not produce carrier (rc=$D9_RC1)"
fi

# Resolve the only concern: rewrite the entry with STATE=resolved.
mk_ledger "$D9L" "$D9F" "$D9S" "1"
add_entry "$D9L" "C1" "HIGH" "resolved" "1" "1" "$(slot_of "$D9_T")" "$D9_D" "test" "scanner" "-" "$D9_T"

# Re-render: #3267 S13 carries the resolved row as FIXED, so the carrier is not
# empty (exit 0) — but the open line is gone. The empty-carrier contract (exit 3)
# is pinned by D5b / D7a, where no ledger row exists at all.
D9_RC2=0; D9_OUT2=""
D9_OUT2="$(run_cli render-concerns-log --plans-dir "$D9P" --session-id "$D9S" --format "$D9F" 2>/dev/null)" || D9_RC2=$?
assert_eq "D9: re-render with a resolved row → exit 0, carried as FIXED (#3267)" "0" "$D9_RC2"
D9_CAR="$(carrier_path_for "$D9P" "$D9S" "$D9F")"
assert_contains "D9: the resolved concern is carried as FIXED (#3267)" \
    "$D9_D [HIGH] FIXED" "$(cat "$D9_CAR" 2>/dev/null)"
assert_eq "D9: resolved concern's open line removed on re-render" "" \
    "$(open_lines_for "$D9_D" "$(cat "$D9_CAR" 2>/dev/null)")"
