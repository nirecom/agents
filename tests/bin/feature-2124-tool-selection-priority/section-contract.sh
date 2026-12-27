# tests/bin/feature-2124-tool-selection-priority/section-contract.sh
# Tests: rules/shell-commands.md
# Tags: rules, prompt, injection, scope:issue-specific, pwsh-not-required, TL2

# U1 / U3: the new section inside rules/shell-commands.md exists and sits before the
# Discipline. Its wording is prose and is not pinned (#3337).

u1_section_exists() {
    local got="absent"
    [ "$(heading_lineno "$RULES" "$NEW_HEADING")" != "0" ] && got="present"
    assert_eq "U1: $RULES_REL carries the '$NEW_HEADING' heading (IMPLEMENTATION MISSING while absent)" \
        "present" "$got"
}

# CPR-WPH: "should this go through Bash at all" is the question BEFORE "what shape may the
# command take", so the reader must meet the two sections in that order.
u3_precedes_discipline() {
    local a b got
    a="$(heading_lineno "$RULES" "$NEW_HEADING")"
    b="$(heading_lineno "$RULES" "$NEXT_HEADING")"
    got="no"
    if [ "$a" != "0" ] && [ "$b" != "0" ] && [ "$a" -lt "$b" ]; then got="yes"; fi
    assert_eq "U3: '$NEW_HEADING' (line $a) appears before '$NEXT_HEADING' (line $b)" "yes" "$got"
}

u1_section_exists
u3_precedes_discipline
