# tests/bin/bin-codex-review-loop-security-code/_fc-lib.sh
# Tests: bin/run-codex-review-loop
# Tags: concern-ledger, fail-closed, stale-ledger, error-injection, TL2, scope:common
# Shared by the fail-closed*.sh and chain-failure-branches.sh fragments and the
# -fail-closed-4/-5 entrypoints; sourced after _lib.sh. Builds the copied agents
# tree whose CLI can be made to fail.

FC_TEXT="a concern the previous round left open"
FC_NEW="a finding this round produced and must not lose"

# --- a copied agents tree whose CLI can be made to fail ---------------------
FC_ROOT="$TMPDIR_BASE/fc-agents"
mkdir -p "$FC_ROOT/rules"
cp -r "$AGENTS_ROOT/bin" "$FC_ROOT/bin"
# bin/resolve-session-id resolves its bridge module at "$SELF_DIR/../hooks/...",
# so a copied tree that omits hooks/ makes every real resolution fail with rc 3 —
# indistinguishable here from the failures these cases inject.
cp -r "$AGENTS_ROOT/hooks" "$FC_ROOT/hooks"
cp "$AGENTS_ROOT/rules/core-principles.md" "$FC_ROOT/rules/core-principles.md" 2>/dev/null || \
    printf '# stub\n' > "$FC_ROOT/rules/core-principles.md"
# review-code-codex fails closed without its review criteria block.
mkdir -p "$FC_ROOT/skills/_shared"
cp "$AGENTS_ROOT/skills/_shared/review-criteria.md" "$FC_ROOT/skills/_shared/review-criteria.md"
cp "$AGENTS_ROOT/skills/_shared/severity.md" "$FC_ROOT/skills/_shared/severity.md"
cp "$AGENTS_ROOT/rules/prompt.md" "$FC_ROOT/rules/prompt.md"

# fc_shim <subcommand|none> — install a CLI that fails exactly one subcommand.
fc_shim() {
    {
        printf '#!/usr/bin/env bash\n'
        printf 'if [ "${1:-}" = "%s" ]; then\n' "$1"
        printf '  echo "concern-ledger: injected failure on %s" >&2\n' "$1"
        printf '  exit 5\n'
        printf 'fi\n'
        printf 'exec bash "%s" "$@"\n' "$CLI"
    } > "$FC_ROOT/bin/concern-ledger"
    chmod +x "$FC_ROOT/bin/concern-ledger"
}

# fc_env <n> — a plans dir holding one already-valid ledger from the previous
# round plus the recorded counter. The counter reads 1, not 2: a round is
# accepted only when it is exactly one past the recorded one, so the cases below
# drive round 2. Rebinds PLANS/SID so the parent's run_loop targets this fixture.
FCLED=""; FC_BEFORE=""
fc_env() {
    SID="fc$1"
    PLANS="$TMPDIR_BASE/fc-plans-$1"
    export WORKFLOW_STATE_DIR="$TMPDIR_BASE/fc-workflow-$1"
    export WORKFLOW_PLANS_DIR="$PLANS"
    rm -rf "$PLANS" "$WORKFLOW_STATE_DIR"
    mkdir -p "$PLANS/workflow-state" "$WORKFLOW_STATE_DIR"
    printf 'none\n' > "$PLANS/tradeoffs.md"
    FCLED="$(ledger_file "$PLANS" "$SID")"
    {
        printf '#concern-ledger-v2|%s|%s|cycle=1\n' "$LEDGER_FORMAT" "$SID"
        printf 'C1|HIGH|open|1|1|bin/x#fn:security|d15c11|review-code-codex|review-code-codex|-|%s\n' \
            "$FC_TEXT"
    } > "$FCLED"
    # #3143 S10: the record's round-1 row makes round 2 the next one; the counter file is
    # kept only so F1 can see a failed round roll it back.
    seed_row "$SID" "$LOOP_FORMAT" 1
    printf '1\n' > "$(round_file "$PLANS" "$SID")"
    FC_BEFORE="$(digest "$FCLED")"
    RL_REPO="$REPO"
    RL_PATH="$FULL_PATH"
    RL_ROOT="$FC_ROOT"
    RL_CODEX_BODY="$NONE_BODY"
    RL_CODEX_EXIT=0
    RL_EXT_USED=0
    RL_CAP=4
    RL_MAXEXT=0
    RL_EXTRA=()
}

fc_ledger_state() {
    local now
    now="$(digest "$FCLED")"
    if [ -z "$FC_BEFORE" ]; then printf 'no-baseline'
    elif [ "$now" = "$FC_BEFORE" ]; then printf 'unchanged'
    else printf 'rewritten'; fi
}
fc_body() {
    local f="$TMPDIR_BASE/fc-body-$1.txt"
    mk_body "$f" "$(anchored HIGH - "bin/new.sh" "handler" "security" "$FC_NEW")"
    printf '%s' "$f"
}
fc_report() {
    local f="$TMPDIR_BASE/fc-report-$1.txt"
    mk_report "$f" "$(anchored HIGH - "bin/new.sh" "auth" "security" "$FC_NEW")"
    printf '%s' "$f"
}
fc_scan_run() {
    RL_EXTRA=(--prestaged-report "$1" --prestaged-producer security-scanner
              --prestaged-exec PERFORMED)
    run_loop --round 2
    RL_EXTRA=()
}
fc_check2() {
    bash "$CLI" check-finalized --plans-dir "$PLANS" \
        --session-id "$SID" --format "$LEDGER_FORMAT" --round 2 >/dev/null 2>&1
    printf '%s' "$?"
}
