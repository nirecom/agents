#!/usr/bin/env bash
# tests/agents/feature-clarify-intent/companion-precheck-series.sh
# Tests: skills/_shared/judge-decomposition.md, skills/clarify-intent/scripts/precheck-companions.sh
# Tags: workflow, clarify-intent, companion-issues, precheck, decomposition, scope:issue-specific
# L3 gap (what this test does NOT catch): a live clarify-intent run invoking the script, and
#   the batch multiSelect AskUserQuestion rendering.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
#   bin/check-verification-gate.sh category: skill-orchestration.
# Companion precheck contracts (#1048): CI-JD-* provenance,
#   PC-SH-* precheck-companions.sh behaviour. Exit status: non-zero when any assertion fails.

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
# shellcheck source=../../lib/harness.sh
. "$LOCAL_REPO_ROOT/tests/lib/harness.sh"
# shellcheck source=../../lib/script-checkout-fixture.sh
. "$LOCAL_REPO_ROOT/tests/lib/script-checkout-fixture.sh"

# Fixture isolation (rules/test/fixture-isolation.md): both dirs pinned before the first
# precheck run, inherited session id dropped, cleanup trap on a readonly root.
_PC_ISOLATION_ROOT="$(make_tmp)"; readonly _PC_ISOLATION_ROOT
harness_isolate "$_PC_ISOLATION_ROOT"
trap 'rm -rf "$_PC_ISOLATION_ROOT"' EXIT
unset CLAUDE_CODE_SESSION_ID

JUDGE_DECOMP="$LOCAL_REPO_ROOT/skills/_shared/judge-decomposition.md"
PRECHECK="$LOCAL_REPO_ROOT/skills/clarify-intent/scripts/precheck-companions.sh"

echo "=== clarify-intent companion precheck contracts (#1048) ==="
echo ""

# CI-JD-1..3: provenance annotations in judge-decomposition.md
assert_contains "$JUDGE_DECOMP" '\[origin: seed\]' \
    "CI-JD-1: judge-decomposition.md contains [origin: seed] provenance annotation (pre-implementation until rework)"
assert_contains "$JUDGE_DECOMP" '\[origin: companion #' \
    "CI-JD-2: judge-decomposition.md contains [origin: companion #<N>] annotation (pre-implementation until rework)"
assert_contains "$JUDGE_DECOMP" '\(companion-driven\)' \
    "CI-JD-3: judge-decomposition.md contains (companion-driven) text (pre-implementation until rework)"

# ---------------------------------------------------------------------------
# PC-SH-*: behavioral tests for precheck-companions.sh. Mock strategy: the script runs from a
# checkout copy, next to a companion-search.sh mock (also on PATH, with a permissive gh mock), so
# both $AGENTS_MAIN_ROOT-based and dirname-$0 sibling resolution hit the mock.
# The mock is placed AFTER the copy (the copy never overwrites, the mock does).
# The whole file already runs under a 120s alarm (re-exec guard in _lib.sh).
# ---------------------------------------------------------------------------
if [ -f "$PRECHECK" ]; then
    PC_TMP="$(mktemp -d)"
    PC_AGENTS_ROOT="$PC_TMP/checkout"
    PC_SCRIPTS="$PC_AGENTS_ROOT/skills/clarify-intent/scripts"
    PC_RUN="$PC_SCRIPTS/precheck-companions.sh"
    mkdir -p "$PC_TMP/mock-bin"
    script_checkout_fixture_copy "$PC_AGENTS_ROOT" bin hooks skills/clarify-intent \
        || fail "PC-SH: script_checkout_fixture_copy failed -- no precheck case was exercised"
    mkdir -p "$PC_SCRIPTS"
    # The copy takes tracked files only; the script's own parts may not be staged yet.
    for PC_REL in skills/clarify-intent/scripts/precheck-companions bin/github-issues/lib; do
        [ -d "$LOCAL_REPO_ROOT/$PC_REL" ] || continue
        mkdir -p "$PC_AGENTS_ROOT/$PC_REL"
        cp -R "$LOCAL_REPO_ROOT/$PC_REL/." "$PC_AGENTS_ROOT/$PC_REL/"
    done

    write_companion_search_mock() {
        # $1 = variant: "one" (one verified sibling) | "failed" (the extraction failed, exit 4)
        if [ "$1" = "failed" ]; then
            printf '#!/usr/bin/env bash\nexit 4\n' > "$PC_SCRIPTS/companion-search.sh"
        else
            printf '#!/usr/bin/env bash\nprintf "201\\tSome title\\txref,file:a.js\\tOPEN\\tsibling\\tchecked\\n"\nexit 0\n' > "$PC_SCRIPTS/companion-search.sh"
        fi
        chmod +x "$PC_SCRIPTS/companion-search.sh"
        cp "$PC_SCRIPTS/companion-search.sh" "$PC_TMP/mock-bin/companion-search.sh"
    }

    # Permissive gh mock (empty-ish JSON for any query).
    printf '#!/usr/bin/env bash\necho "{}"\nexit 0\n' > "$PC_TMP/mock-bin/gh"
    chmod +x "$PC_TMP/mock-bin/gh"

    ORIG_PATH="$PATH"
    ORIG_AGENTS_ROOT="${AGENTS_MAIN_ROOT:-}"
    export PATH="$PC_TMP/mock-bin:$PATH"
    export AGENTS_MAIN_ROOT="$PC_AGENTS_ROOT"

    # PC-SH-1: candidates exist → exit 0; RUN_ID, STATUS, then the candidate's row of 8 columns
    write_companion_search_mock one
    OUT=$(bash "$PC_RUN" --seed 100 --exclude 100 2>/dev/null | tr -d '\r'; exit "${PIPESTATUS[0]}")
    RC=$?
    HEAD_LINES="$(printf '%s\n' "$OUT" | sed -n '1,2p' | sed 's/^RUN_ID=[A-Za-z0-9_-][A-Za-z0-9_-]*$/RUN_ID/' | tr '\n' ' ')"
    ROW="$(printf '%s\n' "$OUT" | grep $'^201\t')"
    COL_COUNT=$(printf '%s\n' "$ROW" | awk -F'\t' '{print NF}')
    if [ "$RC" -eq 0 ] && [ "$HEAD_LINES" = "RUN_ID STATUS=complete " ] && [ "$COL_COUNT" = 8 ]; then
        pass "PC-SH-1: precheck-companions.sh exits 0 and prints RUN_ID, STATUS and a row of 8 tab-separated columns"
    else
        fail "PC-SH-1: expected exit=0, RUN_ID + STATUS=complete and one 8-col row; got rc=$RC cols=${COL_COUNT:-0} out='$OUT'"
    fi

    # PC-SH-2: the extraction's sibling and WIP verdicts reach the row as they are.
    if [ "$(printf '%s\n' "$ROW" | cut -f5,8)" = $'sibling\tchecked' ]; then
        pass "PC-SH-2: the row carries the sibling verdict (column 5) and the WIP verdict (column 8)"
    else
        fail "PC-SH-2: expected sibling / checked in columns 5 and 8; got out='$OUT'"
    fi

    # PC-SH-3: a failed extraction (exit 4) is never reported as "no candidates" (exit 1)
    write_companion_search_mock failed
    bash "$PC_RUN" --seed 100 --exclude 100 >/dev/null 2>&1
    RC3=$?
    if [ "$RC3" -eq 4 ]; then
        pass "PC-SH-3: the extraction failed (companion-search exits 4) → precheck exits 4"
    else
        fail "PC-SH-3: expected exit=4 when the extraction fails; got rc=$RC3"
    fi

    # PC-SH-4: --session <sid> → <WORKFLOW_STATE_DIR>/<sid>.control/companion-precheck.json with
    # the printed RUN_ID, the baseline verdict/signals and the per-candidate entries. The path is
    # resolved through bin/workflow-control-dir from the script's own checkout.
    PC4_SID="pc-sh-4-session"
    PC4_SNAPSHOT="$WORKFLOW_STATE_DIR/$PC4_SID.control/companion-precheck.json"
    if [ -f "$PC_AGENTS_ROOT/bin/workflow-control-dir" ]; then
        write_companion_search_mock one
        PC4_RUN="$PC_RUN"
        PC4_ID="$(bash "$PC4_RUN" --seed 100 --exclude 100 --session "$PC4_SID" 2>/dev/null | tr -d '\r' | sed -n '1s/^RUN_ID=//p'; exit "${PIPESTATUS[0]}")"
        RC4=$?
        PC4_WANT="2|${PC4_ID:-<none printed>}|100|complete|wf-code|array|1|201|sibling|checked|no-purity"
        PC4_SHAPE="$(jq -r '[(.schema_version|tostring), .run_id, (.seed|tostring), .status, .baseline_verdict,
            (.baseline_signals|type), (.candidates|length|tostring), (.candidates[0].number|tostring),
            .candidates[0].sibling, .candidates[0].wip,
            (if .candidates[0]|has("purity") then "purity" else "no-purity" end)] | join("|")' "$PC4_SNAPSHOT" 2>/dev/null | tr -d '\r')"
        if [ "$RC4" -eq 0 ] && [ "$PC4_SHAPE" = "$PC4_WANT" ]; then
            pass "PC-SH-4: --session writes <sid>.control/companion-precheck.json with this run's id, seed, status, baseline and candidates"
        else
            fail "PC-SH-4: expected exit=0 + snapshot shape $PC4_WANT at $PC4_SNAPSHOT; got rc=$RC4 shape=$PC4_SHAPE"
        fi

        # PC-SH-5: SECURITY -- --output-file is accepted only as the legacy session-prefixed
        # plans-dir path; an arbitrary path is refused (exit 2) and nothing is written there,
        # so the flag cannot drop a file anywhere the caller names.
        PC5_TARGET="$PC_TMP/arbitrary/elsewhere.json"
        mkdir -p "$PC_TMP/arbitrary"
        bash "$PC4_RUN" --seed 100 --exclude 100 --output-file "$PC5_TARGET" >/dev/null 2>&1
        RC5=$?
        if [ "$RC5" -eq 2 ] && [ ! -e "$PC5_TARGET" ]; then
            pass "PC-SH-5: an arbitrary --output-file path is rejected with exit 2 and no file is written"
        else
            fail "PC-SH-5: expected exit=2 and no file at the arbitrary path; got rc=$RC5 exists=$([ -e "$PC5_TARGET" ] && echo yes || echo no)"
        fi

        # PC-SH-5b: CONTROL for PC-SH-5 -- the one accepted legacy shape (the session-prefixed
        # companion-precheck.json path in the plans dir) is mapped onto the control dir: the
        # snapshot lands in <sid>.control/, never at the legacy plans-dir path itself.
        PC5B_SID="pc-sh-5b-session"
        PC5B_LEGACY="$WORKFLOW_PLANS_DIR/$PC5B_SID-companion-precheck.json"
        PC5B_SNAPSHOT="$WORKFLOW_STATE_DIR/$PC5B_SID.control/companion-precheck.json"
        bash "$PC4_RUN" --seed 100 --exclude 100 --session "$PC5B_SID" --output-file "$PC5B_LEGACY" >/dev/null 2>&1
        RC5B=$?
        PC5B_SEED="$(jq -r '"\(.schema_version)|\(.seed)"' "$PC5B_SNAPSHOT" 2>/dev/null | tr -d '\r')"
        if [ "$RC5B" -eq 0 ] && [ "$PC5B_SEED" = "2|100" ] && [ ! -e "$PC5B_LEGACY" ]; then
            pass "PC-SH-5b: the legacy session-prefixed plans-dir --output-file is accepted and writes the snapshot into <sid>.control/"
        else
            fail "PC-SH-5b: expected exit=0, schema|seed 2|100 at $PC5B_SNAPSHOT and nothing at the legacy path; got rc=$RC5B schema|seed=$PC5B_SEED legacy_exists=$([ -e "$PC5B_LEGACY" ] && echo yes || echo no)"
        fi
    else
        fail "PC-SH-4: script_checkout_fixture_copy failed -- the --session route was not exercised"
        fail "PC-SH-5: script_checkout_fixture_copy failed -- the --output-file rejection was not exercised"
        fail "PC-SH-5b: script_checkout_fixture_copy failed -- the legacy --output-file route was not exercised"
    fi

    export PATH="$ORIG_PATH"
    if [ -n "$ORIG_AGENTS_ROOT" ]; then export AGENTS_MAIN_ROOT="$ORIG_AGENTS_ROOT"; else unset AGENTS_MAIN_ROOT; fi
    rm -rf "$PC_TMP"
else
    fail "PC-SH-1: precheck-companions.sh not yet present (expected RED before /write-code)"
    fail "PC-SH-2: precheck-companions.sh not yet present (expected RED before /write-code)"
    fail "PC-SH-3: precheck-companions.sh not yet present (expected RED before /write-code)"
    fail "PC-SH-4: precheck-companions.sh not yet present (expected RED before /write-code)"
    fail "PC-SH-5: precheck-companions.sh not yet present (expected RED before /write-code)"
    fail "PC-SH-5b: precheck-companions.sh not yet present (expected RED before /write-code)"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"

[ "$FAIL" -eq 0 ]
