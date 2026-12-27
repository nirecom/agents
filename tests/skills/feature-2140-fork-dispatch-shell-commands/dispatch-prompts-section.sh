# tests/skills/feature-2140-fork-dispatch-shell-commands/dispatch-prompts-section.sh
# Tests: rules/shell-commands.md
# Tags: rules, prompt, dispatch, subagent, canonical-line, scope:issue-specific, pwsh-not-required, TL2
# S1-S2, S5-S8 + SN1, SN3, SN10-SN12: the Subagent Dispatch Prompts section.
# Sourced by the dispatcher (owns marker_lineno, range_block, $FIXROOT).

# The Read form of the canonical line: the one section line starting, after optional indent and
# `> `/`- `, with Read `<AGENTS_MAIN_ROOT>/rules/shell-commands.md`.
SDP_RULES_FILE="$SCRIPT_CHECKOUT_ROOT/rules/shell-commands.md"
SDP_HEADING='^## Subagent Dispatch Prompts[[:space:]]*$'
SDP_CANON_ERE='^[[:space:]]*([>-][[:space:]]*)?Read `<AGENTS_MAIN_ROOT>/rules/shell-commands\.md`'

sdp_section_body() { # <file> <heading-ere> -> lines strictly after the heading, up to the next `## ` (or EOF)
    local f="$1" start next
    start="$(marker_lineno "$f" "$2")"
    [ "$start" != "0" ] || return 0
    next="$(tail -n +$((start + 1)) "$f" | grep -n -m1 -E '^## ' | cut -d: -f1)"
    if [ -n "$next" ]; then range_block "$f" $((start + 1)) $((start + next))
    else range_block "$f" $((start + 1)) 0; fi
}

sdp_canonical_lines() { sdp_section_body "$1" "$SDP_HEADING" | grep -E -- "$SDP_CANON_ERE"; }
sdp_canonical_count() { local n; n="$(sdp_canonical_lines "$1" | grep -c '')"; printf '%s' "${n:-0}"; }
sdp_fence_count() { local n; n="$(sdp_section_body "$1" "$SDP_HEADING" | grep -c -E '^[[:space:]]*```')"; printf '%s' "${n:-0}"; }
sdp_table_row_count() { local n; n="$(sdp_section_body "$1" "$SDP_HEADING" | grep -c -E '^[[:space:]]*\|')"; printf '%s' "${n:-0}"; }

# S7: the exemption line names all three tools, a negation over them, and an omission of the line.
sdp_exemption_line() { # <file> -> yes|no
    local cands
    cands="$(sdp_section_body "$1" "$SDP_HEADING" | grep -Ev -- "$SDP_CANON_ERE" \
        | grep -E -- '\bBash\b' | grep -E -- '\bWrite\b' | grep -E -- '\bEdit\b' \
        | grep -Ei -- 'none of|neither|lacks|without' \
        | grep -Ei -- 'omit|do not (add|include|insert|put)|never (add|include|insert)|leave (it )?out|exempt|carry no')"
    [ -n "$cands" ] && printf 'yes' || printf 'no'
}

sdp_json_line() { # <file> -> yes|no : S8
    local cands
    cands="$(sdp_section_body "$1" "$SDP_HEADING" | grep -F -- 'dispatch_directive' | grep -F -- 'JSON object')"
    [ -n "$cands" ] && printf 'yes' || printf 'no'
}

# --- S1-S8 against the real rule file ---
SDP_H_ISSUE="$(marker_lineno "$SDP_RULES_FILE" '^## Command-Line Issuance Discipline[[:space:]]*$')"
SDP_H_SDP="$(marker_lineno "$SDP_RULES_FILE" "$SDP_HEADING")"
SDP_H_HOST="$(marker_lineno "$SDP_RULES_FILE" '^## Host Shell Defaults[[:space:]]*$')"  # #3275: moved to rules/host-shell.md
assert_eq "S1: rules/shell-commands.md has a \`## Subagent Dispatch Prompts\` heading after Issuance Discipline, and no Host Shell Defaults (now rules/host-shell.md)" \
    "yes" "$([ "$SDP_H_SDP" != "0" ] && [ "$SDP_H_ISSUE" != "0" ] && [ "$SDP_H_SDP" -gt "$SDP_H_ISSUE" ] && [ "$SDP_H_HOST" = "0" ] && echo yes || echo no)"
assert_eq "S2: the section carries exactly one Read-form canonical line" "1" "$(sdp_canonical_count "$SDP_RULES_FILE")"
assert_eq "S5: the section adds no fenced code block" "0" "$(sdp_fence_count "$SDP_RULES_FILE")"
assert_eq "S6: the section re-enumerates no generated table row" "0" "$(sdp_table_row_count "$SDP_RULES_FILE")"
assert_eq "S7: the section exempts named agents with none of Bash, Write, Edit" "yes" "$(sdp_exemption_line "$SDP_RULES_FILE")"
assert_eq "S8: the section puts the canonical line under \`dispatch_directive\` for a JSON object prompt" \
    "yes" "$(sdp_json_line "$SDP_RULES_FILE")"

# --- SN rows: negative controls over throwaway fixtures (never the real rule file) ---
SDP_GOOD_CANON='Read `<AGENTS_MAIN_ROOT>/rules/shell-commands.md` before Bash or file writes; end with `Command-form deviations` counting every blocked or rejected command (or `0`), unless your reply format is fixed.'
SDP_GOOD_EXEMPT='Omit the canonical line when dispatching a named agent whose tool list has none of Bash, Write, Edit.'
SDP_GOOD_JSON='When the prompt is a JSON object, put the canonical line under the top-level `dispatch_directive` key instead of appending text.'

# sdp_fixture <path> <canon> <exempt> [<extra-section-line>]
sdp_fixture() {
    printf '%s\n' '# Shell Commands' '' '## Command-Line Issuance Discipline' '' 'One command per call.' '' \
        '## Subagent Dispatch Prompts' '' "$2" "$3" "$SDP_GOOD_JSON" "${4:-}" '' \
        '## Host Shell Defaults' '' 'pwsh.' > "$1"
}

sdp_all_verdicts() { # <file> -> count|exempt|json|fences|rows
    printf '%s|%s|%s|%s|%s' "$(sdp_canonical_count "$1")" \
        "$(sdp_exemption_line "$1")" "$(sdp_json_line "$1")" "$(sdp_fence_count "$1")" "$(sdp_table_row_count "$1")"
}

SDP_FX="$FIXROOT/sdp"
mkdir -p "$SDP_FX"

ROWS=$((ROWS + 1))
sdp_fixture "$SDP_FX/good.md" "$SDP_GOOD_CANON" "$SDP_GOOD_EXEMPT"
assert_eq "SN1: a fully-correct fixture passes every S predicate at once (anti-vacuity)" \
    "1|yes|yes|0|0" "$(sdp_all_verdicts "$SDP_FX/good.md")"

ROWS=$((ROWS + 1))
sdp_fixture "$SDP_FX/dup-canon.md" "$SDP_GOOD_CANON" "$SDP_GOOD_EXEMPT" "- $SDP_GOOD_CANON"
assert_eq "SN3: a second canonical line in the section is counted (exactly-one cannot pass vacuously)" \
    "2" "$(sdp_canonical_count "$SDP_FX/dup-canon.md")"

ROWS=$((ROWS + 1))
sdp_fixture "$SDP_FX/exempt-no-negation.md" "$SDP_GOOD_CANON" \
    'A named agent whose tool list has Bash, Write, or Edit also takes the canonical line.'
assert_eq "SN10: an exemption line without a negation over Bash/Write/Edit fails S7" \
    "no" "$(sdp_exemption_line "$SDP_FX/exempt-no-negation.md")"

ROWS=$((ROWS + 1))
sdp_fixture "$SDP_FX/exempt-no-omission.md" "$SDP_GOOD_CANON" \
    'A named agent with none of Bash, Write, Edit must also receive the canonical line.'
assert_eq "SN11: an exemption line that negates the tools but never omits the line fails S7" \
    "no" "$(sdp_exemption_line "$SDP_FX/exempt-no-omission.md")"

ROWS=$((ROWS + 1))
sdp_fixture "$SDP_FX/fence-and-row.md" "$SDP_GOOD_CANON" "$SDP_GOOD_EXEMPT" '```bash
| `&&` / `;` | command chaining |
```'
assert_eq "SN12: a fence and a generated-table row inside the section are counted by S5/S6" \
    "2|1" "$(sdp_fence_count "$SDP_FX/fence-and-row.md")|$(sdp_table_row_count "$SDP_FX/fence-and-row.md")"
