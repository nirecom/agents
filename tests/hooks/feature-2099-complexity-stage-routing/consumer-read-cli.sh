#!/bin/bash
# tests/hooks/feature-2099-complexity-stage-routing/consumer-read-cli.sh
# Tests: tests/hooks/feature-2099-complexity-stage-routing/_lib.sh
# Tags: complexity, routing, consumers, helpers, scope:issue-specific
# Sourced by the feature-2099-complexity-stage-routing-*.sh entrypoints before the consumer
# suites, whose cases call these. No cases of its own: split out of
# consumer-orchestration-cases.sh at the 500-line HARD limit (Pattern A).
# Single-path # Tests: (the sourcing runner) — the calling cases own the targets.
D2099_READ_CLI_LOADED=1

# Every consumer row: skill dir | stage key | level step | Agent-launch step.
# live-e2e-cases.sh walks this table too.
D2099_CONSUMERS="make-detail-plan|detail|MDP-3|MDP-4
write-tests|write_tests|WT-6|WT-7
write-code|write_code|WCD-3|WCD-4"

# What the skill's OWN read command answers, normalized to `level=<v>` then
# `signals=<csv>` (or NONE / a named token). Shared by the signal-forwarding and
# fallback-forwarding suites, which follow this file in separate entrypoints.
d2099sf_read() {
    local f="$1" sid="$2" out first second
    out=$(d2099_consumer_read "$f" "$sid")
    first=$(printf '%s\n' "$out" | sed -n 1p)
    [ "$first" = "__NO_COMMAND__" ] && { echo "NO_READ_COMMAND_IN_SKILL"; return; }
    [ "$first" = "NONE" ] && { echo "NONE"; return; }
    second=$(printf '%s\n' "$out" | sed -n 2p)
    case "$first" in level=*) ;; *) echo "UNPARSEABLE_LEVEL:$first"; return ;; esac
    case "$second" in
        signals=*) printf '%s %s' "$first" "$second" ;;
        '') echo "$first NO_SIGNALS_LINE" ;;
        *) printf '%s UNPARSEABLE_SIGNALS:%s' "$first" "$second" ;;
    esac
}

# The consumer skill's SKILL.md in the checkout under test.
d2099_skill_file() { echo "$SCRIPT_CHECKOUT_ROOT/skills/$1/SKILL.md"; }

# --- how each consumer reads its stored evaluation ----------------------------
# #3331: the drivers of make-detail-plan and write-tests read the record themselves and
# print the model and the signals, so their output is that consumer's read. #2460:
# write-code consumes no stored level (WCD-3 always runs the shared judge procedure);
# its row stays for callers that still walk every consumer.

# A tree the write-tests driver takes its CLIs from: the real facts reader, and stubs for the
# coverage list and the test finder, which scan the whole repository and decide no model.
D2099_WT_ROOT="$TMPDIR_BASE/wt-driver-root"
mkdir -p "$D2099_WT_ROOT/bin/workflow"
printf 'require(%s);\n' "\"$(to_node_path "$SCRIPT_CHECKOUT_ROOT/bin/workflow/read-session-facts")\"" > "$D2099_WT_ROOT/bin/workflow/read-session-facts"
printf 'process.exit(0);\n' > "$D2099_WT_ROOT/bin/test-language-coverage"
printf '#!/bin/bash\nprintf "q1\\tnew\\tno-candidate\\t-\\n"\n' > "$D2099_WT_ROOT/bin/find-tests-for-source.sh"
printf '{"groups":[{"sources":["src/a.js"],"add_lines":1}]}' > "$D2099_WT_ROOT/groups.json"

d2099_wt_driver() {
    CONFIRM_TESTS=off AGENTS_MAIN_ROOT="$(to_node_path "$D2099_WT_ROOT")" run_with_timeout \
        node "$SCRIPT_CHECKOUT_ROOT/skills/write-tests/scripts/write-tests-driver.js" "$@" 2>/dev/null | tr -d '\r'
}

# d2099_wt_start <sid>: the write-tests driver's KEY=VALUE answer at its level step.
d2099_wt_start() {
    d2099_wt_driver --at start --session "$1" >/dev/null
    d2099_wt_driver --at destinations --session "$1" --input "$(to_node_path "$D2099_WT_ROOT/groups.json")"
}

# d2099_driver_read <driver output>: the stored level a driver answers, in the direct
# reader's line shape. A driver prints the model, never the level name: the level is
# the one whose pinned producer alias (_lib.sh) that model is.
d2099_driver_read() {
    local out="$1" model level
    case "$(printf '%s\n' "$out" | sed -n 's/^ACTION=//p')" in
        judge) echo "NONE"; return ;;
        launch-planner|launch-test-writer) ;;
        *) echo "UNEXPECTED_DRIVER_ACTION"; return ;;
    esac
    model=$(printf '%s\n' "$out" | sed -n 's/^MODEL=//p')
    case "$model" in
        "$PRODUCER_HIGH_MODEL") level="high" ;;
        "$PRODUCER_LOW_MODEL") level="low" ;;
        *) level="UNKNOWN_MODEL:$model" ;;
    esac
    printf 'level=%s\nsignals=%s\nmodel=%s\n' "$level" "$(printf '%s\n' "$out" | sed -n 's/^SIGNALS=//p')" "$model"
}

# The stored evaluation as THIS consumer reads it: `level=<v>`, `signals=<csv|none>` and
# `model=<alias>`, or the bare `NONE` sentinel — the lines the direct reader emits.
d2099_consumer_read() {
    case "$(d2099_skill_dir_name "$1")" in
        make-detail-plan) d2099_driver_read "$(d2099_mdp_start "$2")" ;;
        write-tests)      d2099_driver_read "$(d2099_wt_start "$2")" ;;
        *)                echo "__NO_COMMAND__" ;;
    esac
}
