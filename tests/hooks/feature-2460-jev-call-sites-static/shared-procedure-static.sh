#!/bin/bash
# tests/hooks/feature-2460-jev-call-sites-static/shared-procedure-static.sh
# Tests: agents/complexity-judge.md, agents/plan-skip-judge.md
# Tags: complexity, prompt-static, jev, shared-procedure, stage-5, scope:issue-specific
# Sourced by ../feature-2460-jev-call-sites-static.sh — helpers come from there.
# The shared procedure's own steps are bin/lib/procedure-steps/jev-judge.js since #3331, run by
# the "jev-results" case of tests/bin/feature-3331-procedure-steps-gate.js.

# CS-61..62 (#2701): the snapshot -> Jev input rename leaves no old name behind. Every token is
# Jev-specific, so an unrelated snapshot (shell, cap, reconciled state, test-overrides) does not match.
D2460_SNAP_TOKENS='SNAPSHOT_FILE|buildSnapshot|snapshot_file|snapshot_sha256|-snapshot\.md|snapshot\.js|require\("\./snapshot"\)|Jev snapshot|snapshot (may )?carr|Snapshot section order|Snapshots the stage|gate, snapshot,'
d2460jj_jev_input_rename() {
    local r="$SCRIPT_CHECKOUT_ROOT" hits d
    local -a paths=()
    for d in agents skills hooks/lib/jev docs/architecture/jev docs/architecture/jev.md bin/workflow; do paths+=("$r/$d"); done
    hits=$(grep -rnE "$D2460_SNAP_TOKENS" "${paths[@]}" 2>/dev/null | sed "s#^$r/##" | head -5)
    assert_eq "CS-61 no snapshot-era Jev name in agents/ skills/ hooks/lib/jev/ docs/architecture/jev(.md) bin/workflow/" "none" "${hits:-none}"
    assert_eq "CS-62 hooks/lib/jev/two-stage/snapshot.js is gone" "absent" \
        "$([ -e "$r/hooks/lib/jev/two-stage/snapshot.js" ] && echo present || echo absent)"
}

# CS-63: both backup subagents take the Jev input file and say so in their ## Input section.
d2460jj_judge_agents_input() {
    local a f input
    for a in complexity-judge plan-skip-judge; do
        f="$SCRIPT_CHECKOUT_ROOT/agents/$a.md"
        input=$(sed -n '/^## Input[[:space:]]*$/,/^## /p' "$f" 2>/dev/null)
        assert_eq "CS-63 agents/$a.md: JEV_INPUT_FILE named, ## Input says Jev input" "file=yes input=yes" \
            "file=$(grep -qF 'JEV_INPUT_FILE' "$f" && echo yes || echo no) input=$(printf '%s\n' "$input" | grep -qF 'Jev input' && echo yes || echo no)"
    done
}

case_begin "jev-input-rename-sweep" "agents/complexity-judge.md"
d2460jj_jev_input_rename
case_end

case_begin "judge-agents-jev-input" "agents/complexity-judge.md"
d2460jj_judge_agents_input
case_end
