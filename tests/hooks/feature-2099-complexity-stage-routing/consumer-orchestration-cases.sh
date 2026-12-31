#!/bin/bash
# tests/hooks/feature-2099-complexity-stage-routing/consumer-orchestration-cases.sh
# Tests: skills/make-detail-plan/SKILL.md, skills/write-tests/SKILL.md, skills/write-code/SKILL.md, bin/workflow/read-complexity-evaluation, bin/workflow/read-session-facts, bin/workflow/derive-complexity-level
# Tags: complexity, routing, consumers, integration, model-selection, scope:issue-specific
# Sourced by the feature-2099-complexity-stage-routing-*.sh entrypoints — helpers come from there.
# Runs each consumer's OWN extracted stored-evaluation read command and maps it to
# a model; the NONE branch (skills/_shared/jev-two-stage-judge.md, #2460) is pinned
# statically in consumers-static.sh, not executed here.

# D2099_CONSUMERS (every consumer row) lives in consumer-read-cli.sh (sourced first).

# The consumers that still READ a stored evaluation (#2460: WCD-3 judges every
# time, so write-code has no stored-read path left to execute).
D2099_STORED_CONSUMERS="make-detail-plan|detail|MDP-3|MDP-4
write-tests|write_tests|WT-6|WT-7"

# Both drivers hand the model to the launch themselves (#3331), so the model below IS
# the one the launch line carries: tests/skills/feature-3331-make-detail-plan-driver.js
# and feature-3267-write-tests-gate.js pin that line.

# d2099_skill_file, the read and its answer normalization: consumer-read-cli.sh (sourced first).

# d2099_orch_model — runs the consumer's own driver, parses the model= line.
# FALLBACK when the reader answered NONE (the shared-procedure branch).
d2099_orch_model() {
    local f="$1" sid="$2" out first model
    out=$(d2099_consumer_read "$f" "$sid")
    first=$(printf '%s\n' "$out" | head -1)
    [ "$first" = "__NO_COMMAND__" ] && { echo "NO_COMMAND_IN_SKILL"; return; }
    [ "$first" = "NONE" ] && { echo "FALLBACK"; return; }
    model=$(printf '%s\n' "$out" | grep '^model=' | head -1 | sed 's/^model=//')
    [ -n "$model" ] && { echo "$model"; return; }
    case "$first" in
        level=*) echo "NO_MODEL_LINE_FOR:${first#level=}" ;;
        *) echo "UNPARSEABLE:$first" ;;
    esac
}

# CO-3..CO-5b: a recorded evaluation must reach the Agent tool as the model that
# stage's routing row implies. Per-stage levels come from the end-state table:
# S1b low/low (detail/write_tests), S2 high/high, S3 low/high, none low/low.
d2099_orch_recorded_selects_model() {
    local sid sid_zero sid_arch sid_sec name stage step want
    sid=$(new_session orchwide)
    run_with_timeout node "$BIN_RECORD" --session "$sid" --signals "S1b-wide-change" >/dev/null 2>&1
    while IFS='|' read -r name stage step _; do
        [ -n "$name" ] || continue
        # S1b left write_tests' solo set in #2460, so it is low on both readers.
        assert_eq "CO-3 $step hands the Agent tool 'sonnet' for a recorded S1b-wide-change evaluation" \
            "sonnet" "$(d2099_orch_model "$(d2099_skill_file "$name")" "$sid")"
    done <<EOF
$D2099_STORED_CONSUMERS
EOF

    sid_zero=$(new_session orchzero)
    run_with_timeout node "$BIN_RECORD" --session "$sid_zero" --signals "" >/dev/null 2>&1
    while IFS='|' read -r name stage step _; do
        [ -n "$name" ] || continue
        assert_eq "CO-4 $step hands the Agent tool 'sonnet' for a recorded zero-signal evaluation" \
            "sonnet" "$(d2099_orch_model "$(d2099_skill_file "$name")" "$sid_zero")"
    done <<EOF
$D2099_STORED_CONSUMERS
EOF

    # S2-architecture is high on every stage: the uniform-high control.
    sid_arch=$(new_session orcharch)
    run_with_timeout node "$BIN_RECORD" --session "$sid_arch" --signals "S2-architecture" >/dev/null 2>&1
    while IFS='|' read -r name stage step _; do
        [ -n "$name" ] || continue
        assert_eq "CO-5 $step hands the Agent tool 'opus' for a recorded S2-architecture evaluation (high on every stage)" \
            "opus" "$(d2099_orch_model "$(d2099_skill_file "$name")" "$sid_arch")"
    done <<EOF
$D2099_STORED_CONSUMERS
EOF

    # S3-security splits the two readers: detail low, write_tests high — so a
    # reader keyed to the wrong stage column is caught.
    sid_sec=$(new_session orchsec)
    run_with_timeout node "$BIN_RECORD" --session "$sid_sec" --signals "S3-security" >/dev/null 2>&1
    while IFS='|' read -r name stage step _; do
        [ -n "$name" ] || continue
        case "$stage" in detail) want="sonnet" ;; *) want="opus" ;; esac
        assert_eq "CO-5b $step hands the Agent tool '$want' for a recorded S3-security evaluation" \
            "$want" "$(d2099_orch_model "$(d2099_skill_file "$name")" "$sid_sec")"
    done <<EOF
$D2099_STORED_CONSUMERS
EOF
}

# CO-6: an unrecorded session must land in the NONE branch (the shared judge
# procedure), never on a model.
d2099_orch_none_fallback() {
    local sid name step
    sid=$(new_session orchnone)   # created, never recorded into
    while IFS='|' read -r name _ step _; do
        [ -n "$name" ] || continue
        assert_eq "CO-6 $step: an unrecorded session lands in the fallback, not on a model" \
            "FALLBACK" "$(d2099_orch_model "$(d2099_skill_file "$name")" "$sid")"
    done <<EOF
$D2099_STORED_CONSUMERS
EOF
}

# CO-9/CO-10: the last link. Without this a skill could compute the right model
# and then dispatch a hardcoded one. write-code included: WCD-4 still takes its
# model from WCD-3. The other two are covered by CO-3..CO-6 and their driver tests.
d2099_orch_agent_handoff() {
    local name step launch f
    while IFS='|' read -r name _ step launch; do
        [ "$name" = "write-code" ] || continue
        f=$(d2099_skill_file "$name")
        assert_eq "CO-9 $launch passes the model computed in $step to the Agent tool" "yes" \
            "$(d2099_section_has_re "$f" "$launch" "model: <[^>]*$step[^>]*>")"
        assert_eq "CO-10 $launch never hardcodes a model instead" "no" \
            "$(d2099_has_re "$f" 'model: *"?(opus|sonnet)"?[ ,)]')"
    done <<EOF
$D2099_CONSUMERS
EOF
}

# SKIPPED: the REAL Agent tool call at MDP-4 / WT-7 / WCD-4 and its `model:`.
# Because: `Agent(...)` exists only inside a live Claude Code session; no process,
#   argv, env or file carries that value for bash.
# L3 gap: an orchestrator that is told the right model and hands Agent something
#   else, and the shared-procedure branch end to end. Closest substitute:
#   CO-3..CO-10 plus live-e2e-cases.sh (RUN_TL3).

case_begin "orchestration-recorded-selects-model" "bin/workflow/read-complexity-evaluation"
d2099_orch_recorded_selects_model
case_end

case_begin "orchestration-none-fallback" "bin/workflow/read-complexity-evaluation"
d2099_orch_none_fallback
case_end

case_begin "orchestration-agent-handoff" "skills/write-code/SKILL.md"
d2099_orch_agent_handoff
case_end
