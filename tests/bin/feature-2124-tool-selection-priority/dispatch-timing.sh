# tests/bin/feature-2124-tool-selection-priority/dispatch-timing.sh
# Tests: agents/code-writer.md
# Tags: rules, prompt, dispatch, orthogonality, scope:issue-specific, pwsh-not-required, TL2

# The write-code dispatch site orders its rule Reads IN THE BLOCK THAT DISPATCHES. A whole-file
# search cannot make that claim: a stale sentence anywhere in the file would keep answering yes
# after the dispatch step itself lost its directive. So the block is extracted first. (U6, U7 and
# U6h pinned the shell-commands.md Read, which #3337 removed: the rule is injected.)
STEP_MARKER_ERE='^(## |[A-Za-z][A-Za-z0-9]*-[0-9]+[a-z]*\.)'

# The general-purpose dispatch block: the step that carries `mode: "default"`, from its own step
# marker (`WCD-4.`, `## `…) down to the next marker. The real site puts `mode:
# "default"` on the marker line itself, but walking backwards costs nothing and survives a site
# that puts it a line or two into the step body.
dispatch_block() { # <skill-file> -> the general-purpose dispatch block, or empty
    local f="$1" n total start rel end
    # #3275: a named agent definition IS its whole dispatch block -- the body after frontmatter.
    [ -f "$f" ] || return 0; case "$f" in */agents/*.md) awk 'n >= 2 { print } /^---$/ { n++ }' "$f"; return 0 ;; esac
    n="$(grep -n -m1 -E 'mode: *"default"' "$f" 2>/dev/null | cut -d: -f1)"
    [ -n "$n" ] || return 0
    total="$(wc -l < "$f" | tr -d ' ')"
    start="$(head -n "$n" "$f" | grep -n -E "$STEP_MARKER_ERE" | tail -n 1 | cut -d: -f1)"
    [ -n "$start" ] || start=1
    rel="$(tail -n +"$((start + 1))" "$f" | grep -n -m1 -E "$STEP_MARKER_ERE" | cut -d: -f1)"
    if [ -n "$rel" ]; then end=$((start + rel - 1)); else end="$total"; fi
    sed -n "${start},${end}p" "$f"
}

# U6c (#2140/#2141): the same dispatch-block extractor, pinning the write-code rule-Read
# addition -- WCD-4 orders a Read of rules/ops.md (self-repair may run a destructive command).
dispatch_block_reads_rule() { # <skill-file> <rule-path> -> yes|no
    local blk hits
    blk="$(dispatch_block "$1")"
    [ -n "$blk" ] || { printf 'no'; return; }
    hits="$(printf '%s\n' "$blk" | grep -F -- "$2" | grep -F -- 'Read')"
    [ -n "$hits" ] || { printf 'no'; return; }
    # A line that FORBIDS the Read carries the same tokens, and a block may hold several
    # candidates -- so the verdict is per line (tests/lib/read-directive-negation.sh).
    printf '%s' "$(has_unnegated_line "$hits")"
}

u6c_wcd4_rule_read() {
    assert_eq "U6c: agents/code-writer.md (WCD-4's directives since #3275) orders a Read of rules/ops.md" \
        "yes" "$(dispatch_block_reads_rule "$SCRIPT_CHECKOUT_ROOT/agents/code-writer.md" "rules/ops.md")"
}

# U6g -- NEGATIVE CONTROL for dispatch_block_reads_rule: the SAME predicate must answer "no"
# when the rule reference sits outside the dispatch block (FX-1, ahead of the `mode: "default"`
# marker) and "yes" for the in-block fixture (FX-2, the marker line itself) -- otherwise a
# passing U6c tells us nothing about block-scoping.
# The `negated` position is C3's inversion row: the Read sits INSIDE the block with the right
# rule path, but the line forbids it -- the predicate must still answer "no". `mixed` puts both
# lines in the block: a whole-blob negation check would let the forbidding line veto the real
# directive, so the verdict has to be reached per line.
make_rule_position_fixture() { # <path> <rule> <position: in-block|out-of-block|negated|mixed>
    local path="$1" rule="$2" pos="$3"
    mkdir -p "$(dirname "$path")"
    printf '%s\n' 'FX-1. Preceding step, ahead of the dispatch block.' > "$path"
    [ "$pos" = "out-of-block" ] && printf '   Read `%s` here, outside the block.\n' "$rule" >> "$path"
    printf '%s\n' 'FX-2. Launch a subagent (Agent tool, mode: "default").' >> "$path"
    [ "$pos" = "negated" ] || [ "$pos" = "mixed" ] \
        && printf '   Do not Read `%s` — the orchestrator already did.\n' "$rule" >> "$path"
    [ "$pos" = "in-block" ] || [ "$pos" = "mixed" ] \
        && printf '   Read `%s` inside the block.\n' "$rule" >> "$path"
    printf '%s\n' 'FX-3. Following step, past the end of the dispatch block.' >> "$path"
}

u6g_rule_reference_position_control() {
    local id rule pos want file
    while IFS='#' read -r id rule pos want; do
        [ -n "$id" ] || continue
        ROWS=$((ROWS + 1))
        file="$FIXROOT/u6g/$id.md"
        make_rule_position_fixture "$file" "$rule" "$pos"
        assert_eq "U6g[$id]: a $rule Read placed $pos -> $want" \
            "$want" "$(dispatch_block_reads_rule "$file" "$rule")"
    done <<'U6G_CASES'
in-block#rules/ops.md#in-block#yes
out-of-block#rules/ops.md#out-of-block#no
negated#rules/ops.md#negated#no
mixed#rules/ops.md#mixed#yes
U6G_CASES
}

# U6i (#2140/#2141 review finding C2): TIMING/ORDERING for dispatch_block_reads_rule. Presence +
# non-negation cannot tell "Read X before Y" from "Read X after Y" -- both carry the same rule
# path, the same "Read" token, and neither is a grammatical negation of the Read itself. Each
# real-site row below pins the actual timing phrase; each wrong-way row swaps "before" for
# "after" while keeping every other token, and must be rejected.
dispatch_block_reads_rule_ordered() { # <skill-file> <rule-path> <timing-ERE> -> yes|no
    local blk hits ln filtered=""
    blk="$(dispatch_block "$1")"
    [ -n "$blk" ] || { printf 'no'; return; }
    hits="$(printf '%s\n' "$blk" | grep -F -- "$2" | grep -F -- 'Read')"
    [ -n "$hits" ] || { printf 'no'; return; }
    while IFS= read -r ln; do
        [ -n "$ln" ] || continue
        [ "$(line_negates_read "$ln")" = "no" ] && filtered="$filtered$ln"$'\n'
    done <<HITS
$hits
HITS
    [ -n "$filtered" ] || { printf 'no'; return; }
    if printf '%s' "$filtered" | grep -Eiq -- "$3"; then
        printf 'yes'
    else
        printf 'no'
    fi
}

OPS_TIMING_ERE='before[[:space:]]+(any|the)[^.]*self-repair'

make_ordered_rule_fixture() { # <path> <line-text>
    local path="$1" line="$2"
    mkdir -p "$(dirname "$path")"
    printf '%s\n' 'FX-1. Preceding step, ahead of the dispatch block.' > "$path"
    printf '%s\n' 'FX-2. Launch a subagent (Agent tool, mode: "default").' >> "$path"
    printf '   %s\n' "$line" >> "$path"
    printf '%s\n' 'FX-3. Following step, past the end of the dispatch block.' >> "$path"
}

u6i_dispatch_reads_rule_ordering() {
    local id file rule timing want
    while IFS='#' read -r id file rule timing want; do
        [ -n "$id" ] || continue
        ROWS=$((ROWS + 1))
        assert_eq "U6i[$id]: real dispatch site timing for $rule" \
            "$want" "$(dispatch_block_reads_rule_ordered "$SCRIPT_CHECKOUT_ROOT/$file" "$rule" "$timing")"
    done <<U6I_REAL_CASES
code-writer-ops#agents/code-writer.md#rules/ops.md#$OPS_TIMING_ERE#yes
U6I_REAL_CASES

    ROWS=$((ROWS + 1))
    make_ordered_rule_fixture "$FIXROOT/u6i/wrong-ops.md" \
        'Read `rules/ops.md` after any destructive or system-state-changing command inside self-repair.'
    assert_eq "U6i[wrong-ops]: a wrong-way 'after ... self-repair' ordering for rules/ops.md is rejected" \
        "no" "$(dispatch_block_reads_rule_ordered "$FIXROOT/u6i/wrong-ops.md" 'rules/ops.md' "$OPS_TIMING_ERE")"
}

u6c_wcd4_rule_read
u6g_rule_reference_position_control
u6i_dispatch_reads_rule_ordering
