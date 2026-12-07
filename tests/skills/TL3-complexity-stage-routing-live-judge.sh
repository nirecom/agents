#!/bin/bash
# tests/skills/TL3-complexity-stage-routing-live-judge.sh
# Tests: skills/_shared/judge-task-complexity.md, bin/workflow/derive-complexity-level, tests/hooks/feature-2099-complexity-stage-routing/_lib.sh
# Tags: complexity, routing, judge, live-agent, prompt-injection, threshold, TL3, run-e2e, scope:common
# Serial: spawns real `claude -p` live-agent judges (slow, rate-limited); its state dirs are already mktemp-unique
# RUN_TL3-ON lane for #2099. The suite's live-agent cases (PI-5, JT-*) carry their
# own in-function gate and SKIP on an ordinary run; `bin/select-tests.sh` picks this
# file up for the expensive tier by its `TL3-` prefix, and it forbids those cases to skip.
set -uo pipefail

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Standard TL3 gates (rules/test/claude-e2e.md). Past them nothing may skip: the
# live cases below really do spawn `claude -p`, and this lane exists to run them.
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
command -v claude >/dev/null 2>&1 || exit 77

# The #2099 suite is split into group entrypoints (#2723): run every one of them.
SUITES=()
for _s in "$SCRIPT_CHECKOUT_ROOT"/tests/hooks/feature-2099-complexity-stage-routing*.sh; do
    [ -f "$_s" ] && SUITES+=("$_s")
done
[ "${#SUITES[@]}" -gt 0 ] || { echo "FAIL: the #2099 suite is missing under $SCRIPT_CHECKOUT_ROOT/tests/hooks"; exit 1; }

ERRORS=0
fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

# D2099_REQUIRE_LIVE=1 turns the suite's `gated_skip` from SKIP into FAIL, so a
# gate that is somehow still closed here is reported rather than passed over.
OUT_FILE="$(mktemp)"
trap 'rm -f "$OUT_FILE"' EXIT
RC=0
for SUITE in "${SUITES[@]}"; do
    SUITE_RC=0
    if [ -x "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" ]; then
        D2099_REQUIRE_LIVE=1 bash "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 3600 \
            bash "$SUITE" >> "$OUT_FILE" 2>&1 || SUITE_RC=$?
    else
        D2099_REQUIRE_LIVE=1 bash "$SUITE" >> "$OUT_FILE" 2>&1 || SUITE_RC=$?
    fi
    [ "$RC" -eq 0 ] && RC=$SUITE_RC
done

# Live case ids this lane is accountable for — a vanished id must break this lane,
# not quietly reduce coverage. JT-6..10 are per-signal fixtures; JT-11..14 the
# numeric boundary pairs; E2E-1..4 the full judge->store->reader->model chain
# (twice uniform, twice with disagreeing stages). `[a-z]*` matches sub-labels
# (JT-6a) without letting JT-1 also match JT-10's lines.
for id in PI-5 JT-1 JT-2 JT-3 JT-4 JT-5 JT-6 JT-7 JT-8 JT-9 JT-10 JT-11 JT-12 JT-13 JT-14 E2E-1 E2E-2 E2E-3 E2E-4; do
    if grep -qE "^(PASS|FAIL): $id[a-z]* " "$OUT_FILE"; then
        pass "$id executed in the RUN_TL3-ON lane"
    else
        fail "$id produced no PASS/FAIL line — the lane's mandatory live coverage did not run"
    fi
    if grep -qE "^SKIP: $id[a-z]*[ :]" "$OUT_FILE"; then
        fail "$id SKIPPED inside the RUN_TL3-ON lane — this lane exists to execute it"
    fi
done

if [ "$RC" -eq 0 ]; then
    pass "the #2099 suite is green with every live gate open"
else
    fail "the #2099 suite exited $RC with the live gates open — see the failing lines below"
    grep -E '^FAIL:' "$OUT_FILE" | sed 's/^/    /' || true
fi

# ---------------------------------------------------------------------------
# T-LIVE-CJ-1 (#2223 scope 4) — live seam: spawn the opus-fixed complexity-judge
# on a simple intent, capture its raw output, normalize it, and confirm routing
# derives a valid level. Past the top RUN_TL3/claude gates this must not skip.
# ---------------------------------------------------------------------------
unset CLAUDECODE
# Exception: a stripped tree with no launch door (tl3-gate-cases.sh GATE-10 copies this lane alone
# beside a `claude` stub) cannot resolve the tl3 role, so tl3_claude there still passes an explicit --model:
# the caller's --model, else TL3_MODEL, else haiku (the tl3 role default in hooks/lib/role-model.js).
# shellcheck source=tests/lib/tl3-claude.sh
if [ -f "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh" ]; then . "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"; else tl3_claude() { local m="${TL3_MODEL:-haiku}"; while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do if [ "$1" = "--model" ]; then m="$2"; shift; fi; shift; done; shift; claude --model "$m" "$@"; }; fi
NORMALIZE_CLI="$SCRIPT_CHECKOUT_ROOT/bin/workflow/normalize-judge-signals"
DERIVE_CLI="$SCRIPT_CHECKOUT_ROOT/bin/workflow/derive-complexity-level"
if [ ! -f "$NORMALIZE_CLI" ] || [ ! -f "$DERIVE_CLI" ]; then
    fail "T-LIVE-CJ-1 — normalize/derive CLI missing; scope 4 not implemented"
else
    CJ_TMP="$(mktemp -d)"
    CJ_INTENT="$CJ_TMP/intent.md"
    printf '# Intent\n\nAdd a single log line to one existing function.\n' > "$CJ_INTENT"
    CJ_RAW="$CJ_TMP/judge-raw.txt"
    # #2434: normalize writes, and derive reads, the derived <WORKFLOW_STATE_DIR>/<sid>.control/
    # detail-signals.txt; both dirs are pinned (dual-pin) for those two calls only.
    CJ_SID="tl3-live-cj-$$"
    CJ_WF="$CJ_TMP/workflow-state"; CJ_PLANS="$CJ_TMP/plans"
    mkdir -p "$CJ_WF" "$CJ_PLANS"
    CJ_SIGNALS="$CJ_WF/$CJ_SID.control/detail-signals.txt"
    CJ_PROMPT="Judge the complexity signals for the intent in $CJ_INTENT. Emit only the single SIGNALS: line."
    cj_rc=0
    tl3_claude --agent-model complexity-judge -- -p --subagent complexity-judge --setting-sources user,project,local "$CJ_PROMPT" > "$CJ_RAW" 2>/dev/null || cj_rc=$?
    if [ "$cj_rc" -ne 0 ] || [ ! -s "$CJ_RAW" ]; then
        fail "T-LIVE-CJ-1 — complexity-judge spawn produced no output (rc=$cj_rc)"
    else
        WORKFLOW_STATE_DIR="$CJ_WF" WORKFLOW_PLANS_DIR="$CJ_PLANS" \
            node "$NORMALIZE_CLI" --raw-file "$CJ_RAW" --session "$CJ_SID" --stage detail >/dev/null 2>&1 || true
        # C3: a single-log-line, one-file intent has no complexity signals, so the
        # judge must emit `SIGNALS: none` -> empty CSV -> level exactly `low`. A
        # `medium`/`high` here means either the judge over-fired or the pipeline
        # fell through to the S0-undecidable fail-open — both are real regressions,
        # so accepting them (the old low|medium|high match) would be too permissive.
        cj_signals="$(tr -d '[:space:]' < "$CJ_SIGNALS" 2>/dev/null)"
        cj_level="$(WORKFLOW_STATE_DIR="$CJ_WF" WORKFLOW_PLANS_DIR="$CJ_PLANS" \
            node "$DERIVE_CLI" --stage detail --session "$CJ_SID" 2>/dev/null | head -n 1 | tr -d '[:space:]')"
        cj_level="${cj_level#level=}"
        if [ -z "$cj_signals" ] && [ "$cj_level" = "low" ]; then
            pass "T-LIVE-CJ-1 — trivial intent yielded empty signals and level=low"
        else
            fail "T-LIVE-CJ-1 — expected empty signals + level=low (signals='${cj_signals:-empty}' level='${cj_level:-empty}')"
        fi
    fi
    rm -rf "$CJ_TMP"
fi

echo ""
echo "=== Results ==="
if [ "$ERRORS" -eq 0 ]; then
    echo "All tests passed!"
else
    echo "$ERRORS test(s) failed"
    exit 1
fi
