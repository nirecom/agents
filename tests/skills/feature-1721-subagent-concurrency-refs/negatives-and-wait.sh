# shellcheck shell=bash
# tests/skills/feature-1721-subagent-concurrency-refs/negatives-and-wait.sh — Group D: symmetric negative (no SC-P in NA skills; site paths: the entrypoint's # Tests: header). Sourced by tests/skills/feature-1721-subagent-concurrency-refs.sh; not standalone.
# Tests: skills/_shared/subagent-concurrency.md
# Tags: subagent-concurrency, skill-orchestration, static, regression, negative, TL1, scope:issue-specific

if ! declare -F block_to_file >/dev/null 2>&1; then
    echo "negatives-and-wait.sh: sourced fragment — run tests/skills/feature-1721-subagent-concurrency-refs.sh instead" >&2
    return 1 2>/dev/null || exit 1
fi

# ===========================================================================
# Group D — symmetric negatives
# ===========================================================================
# NA-judged skills must not acquire an SC-P annotation (scope-creep guard).
NA_SKILLS="review-tests make-outline-plan make-detail-plan"

# D2 is split into scan (per skill, accumulating) + report so each skill can sit
# in its own case span; `:=` keeps the accumulators across a re-source.
: "${NA_SCP_HITS:=}"
: "${NA_SCP_MISSING:=}"

# $@ (optional) = skills to scan; all NA_SKILLS when omitted.
group_na_skills_scan() {
    local s path list="${*:-$NA_SKILLS}"
    for s in $list; do
        path="$SCRIPT_CHECKOUT_ROOT/skills/$s/SKILL.md"
        if [ ! -f "$path" ]; then
            NA_SCP_MISSING="$NA_SCP_MISSING $s"
            continue
        fi
        grep -qF 'SC-P' "$path" && NA_SCP_HITS="$NA_SCP_HITS $s"
    done
}

group_na_skills_report() {
    local hits="$NA_SCP_HITS" missing="$NA_SCP_MISSING"
    NA_SCP_HITS=""; NA_SCP_MISSING=""
    if [ -n "$missing" ]; then
        fail "D2: NA-judged SKILL.md missing:$missing"
        return
    fi
    if [ -z "$hits" ]; then
        pass "D2: no NA-judged skill (review-tests, make-outline-plan, make-detail-plan) mentions SC-P"
    else
        fail "D2: SC-P scope creep into NA-judged skill(s):$hits"
    fi
}
