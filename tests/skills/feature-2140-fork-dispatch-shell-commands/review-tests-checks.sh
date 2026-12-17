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

# RT-2's block: from its own marker to the next RT-N marker (or EOF). Reused by R4/R5 and by
# G5/G7 in negative-controls.sh against fixtures.
rt2_block() { # <file> -> the RT-2 step body, or empty
    local f="$1" start rel end
    start="$(marker_lineno "$f" '^RT-2\.')"
    [ "$start" != "0" ] || return 0
    rel="$(tail -n +"$((start + 1))" "$f" | grep -n -m1 -E '^RT-[0-9]+[a-z]*\.' | cut -d: -f1)"
    if [ -n "$rel" ]; then end=$((start + rel)); else end="0"; fi
    range_block "$f" "$start" "$end"
}

# (#1993 S6) RT-2 no longer assembles via the Write tool: it runs bin/assemble-test-review-input.js
# once. The shell-commands intent is now: that invocation is ONE standalone `node` command (code
# span starts with node, carries no compound/redirect literal), the line says "one standalone
# command", and the line does not invert it ("do not run ..."). Every matching line must pass.
# Case is spelled out (no grep -i): GNU grep -i aborts on RT-2's non-ASCII arrow under Git Bash.
RT2_NEGATION_RE='([Dd]o not|[Dd]o n.t|[Dd]on.t|[Nn]ever|[Nn]o need to)([[:space:]]+[a-z]+){0,2}[[:space:]]+([Rr]un|[Cc]all|[Ii]nvoke|[Uu]se)'
RT2_COMPOUND_RE='&&|\||;|\$\(|<<|>>|[[:space:]][<>][[:space:]]'

rt2_assembles_with_single_command() { # <rt2-block-text> -> yes|no
    local blk="$1" lines line span
    lines="$(printf '%s\n' "$blk" | grep -F -- 'assemble-test-review-input.js')"
    [ -n "$lines" ] || { printf 'no'; return; }
    while IFS= read -r line; do
        [ -n "$line" ] || continue
        span="$(printf '%s\n' "$line" | grep -o -- '`[^`]*assemble-test-review-input\.js[^`]*`' | head -n1)"
        printf '%s\n' "$span" | grep -Eq -- '^`node "\$AGENTS_MAIN_ROOT[/]bin/assemble-test-review-input\.js"' || { printf 'no'; return; }
        printf '%s\n' "$span" | grep -Eq -- "$RT2_COMPOUND_RE" && { printf 'no'; return; }
        printf '%s\n' "$line" | grep -Fq -- 'one standalone command' || { printf 'no'; return; }
        printf '%s\n' "$line" | grep -Eq -- "$RT2_NEGATION_RE" && { printf 'no'; return; }
    done < <(printf '%s\n' "$lines")
    printf 'yes'
}

# GUARD: the reworded RT-2 must NOT re-enumerate concrete banned shell forms (no `cat`
# concatenation, no `<<`/`>>` literal enumeration) -- it points at the rule instead of
# reproducing rules/prompt.md 2.1's "no redundant hook examples" failure mode inline.
rt2_reenumerates_banned_forms() { # <rt2-block-text> -> yes|no
    local blk="$1"
    if printf '%s\n' "$blk" | grep -Eq -- '<<|>>|\bheredoc\b|\bcat\b|\bsed -i\b'; then
        printf 'yes'
    else
        printf 'no'
    fi
}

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
    assert_eq "R3: RT-2's step marker still exists (RT step numbers are unchanged by this fix)" \
        "present" "$([ "$(marker_lineno "$REVIEW_TESTS_SKILL" '^RT-2\.')" != "0" ] && echo present || echo absent)"
    assert_eq "R4: RT-2 runs assemble-test-review-input.js as one standalone node command with no compound shell form" \
        "yes" "$(rt2_assembles_with_single_command "$(rt2_block "$REVIEW_TESTS_SKILL")")"
    assert_eq "R5 GUARD: RT-2 does NOT re-enumerate concrete banned shell forms (points at the rule instead)" \
        "no" "$(rt2_reenumerates_banned_forms "$(rt2_block "$REVIEW_TESTS_SKILL")")"
    assert_eq "R6 GUARD (review-security C1): review-tests/SKILL.md never reintroduces a \$( command substitution in its own instructional text" \
        "no" "$(skill_reintroduces_command_substitution "$REVIEW_TESTS_SKILL")"
}

review_tests_checks
