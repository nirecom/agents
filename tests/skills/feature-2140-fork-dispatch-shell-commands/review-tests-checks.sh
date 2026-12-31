# tests/skills/feature-2140-fork-dispatch-shell-commands/review-tests-checks.sh
# Tests: skills/review-tests/SKILL.md
# Tags: rules, prompt, dispatch, fork, scope:issue-specific, pwsh-not-required, TL2

# R1/R2: the new directive line must EXIST and sit at the top of `## Procedure`, before the first
# RT step. Anchored on the first `RT-<n>.` marker, not on RT-0 or the Stop-guard Note line: #3275
# folds RT-0 into the gate step and drops the duplicated Note, and neither changes this intent.
r2_ordering() { # <file> -> yes|no
    local f="$1" proc_ln first_ln dir_ln
    proc_ln="$(marker_lineno "$f" '^## Procedure')"
    first_ln="$(marker_lineno "$f" '^RT-[0-9]+[a-z]?\.')"
    dir_ln="$(directive_lineno "$f")"
    [ "$proc_ln" != "0" ] && [ "$first_ln" != "0" ] && [ "$dir_ln" != "0" ] || { printf 'no'; return; }
    if [ "$dir_ln" -gt "$proc_ln" ] && [ "$dir_ln" -lt "$first_ln" ]; then
        printf 'yes'
    else
        printf 'no'
    fi
}

# R3-R5 are gone (#3331): the review-tests driver assembles the input itself, so SKILL.md holds no
# RT-2 step to spell. tests/skills/feature-3331-drivers-review-tests.js pins that one call.

# R6 regression guard (review-security C1, HIGH): review-tests/SKILL.md now MANDATES reading
# rules/shell-commands.md's Command-Line Issuance Discipline (R1/R2 above) before the first Bash
# command -- so the file's own instructional text must not itself present the exact
# `VAR=$(...)` command-substitution form that rule prohibits on the Bash tool's own command
# line, or a fork-dispatched subagent could copy that literal syntax verbatim into a real Bash
# call, reproducing the #2140/#2141 incident from inside the very fix meant to prevent it.
skill_reintroduces_command_substitution() { # <file> -> yes|no
    local f="$1"
    [ -f "$f" ] || { printf 'no'; return; }
    if grep -qF -- '$(' "$f"; then printf 'yes'; else printf 'no'; fi
}

review_tests_checks() {
    assert_eq "R1: review-tests SKILL.md carries the top-of-Procedure shell-commands.md Read directive" \
        "yes" "$(directive_exists "$REVIEW_TESTS_SKILL")"
    assert_eq "R2: the directive sits inside ## Procedure and before the first RT step (top of Procedure)" \
        "yes" "$(r2_ordering "$REVIEW_TESTS_SKILL")"
    assert_eq "R6 GUARD (review-security C1): review-tests/SKILL.md never reintroduces a \$( command substitution in its own instructional text" \
        "no" "$(skill_reintroduces_command_substitution "$REVIEW_TESTS_SKILL")"
}

review_tests_checks
