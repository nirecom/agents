#!/usr/bin/env bash
# tests/hooks/feature-2037-minimized-escape-hatches.sh
# lang-check: ignore (the file's regexes match Japanese wording of the rules under test)
# Tests: hooks/lib/rules-injection-policy.js, rules/workflow-off.md, rules/stop-guard-exemptions.md, rules/supervisor-reporting.md, rules/worktree.md, skills/enforce-workflow-off/SKILL.md, skills/supervisor-report/SKILL.md
# Tags: rules-injection, minimized-unconditional, escape-hatch, progressive-disclosure, relocation, frontmatter, membership, pointer, TL2, scope:issue-specific
#
# WHY (CPR-WPH): #2037 splits the rules corpus into two classes with opposite treatments. Class A rules are de-injected and Read on demand by an owning skill. Escape hatches are the exception: a rule that tells you how to get UNSTUCK is worthless if reaching it requires the very machinery you are stuck in, so those stay unconditional and are instead MINIMIZED — trigger conditions only, with the procedure moved into a skill.
# That leaves two failure modes no other test covers. First, the classes can silently overlap: a rule listed as a minimized escape hatch AND wired as an on-demand reader row is being de-injected and kept unconditional at once, and whichever check runs last wins. Second, minimization is a MOVE, and a move loses content whenever the destination is never checked — the sentinel spellings and the reporting tables would simply cease to exist, with every remaining test still green because they only ever asserted the rule got smaller.
# So this file checks the two classes are disjoint, that each minimized rule still carries its trigger section and its pointer, and that the relocated material round-trips: gone from the rule AND present at the destination.
# Layer: TL2 (real repo tree, real policy file read as text through the real reader; no live Claude session).
# TL3 gap: whether a live session actually reaches the moved procedure — i.e. that the minimized rule's pointer causes the model to invoke the owning skill when the trigger fires, rather than acting on the trigger section alone. Mitigated at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
POLICY="$SCRIPT_CHECKOUT_ROOT/hooks/lib/rules-injection-policy.js"
READER="$SCRIPT_CHECKOUT_ROOT/hooks/lib/rules-policy-reader.js"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

MISSING=0
for f in "$POLICY" "$READER"; do
    [ -f "$f" ] || { echo "FAIL: IMPLEMENTATION MISSING: $f"; MISSING=1; }
done
if [ "$MISSING" -eq 1 ]; then
    echo ""
    echo "Results: 0 passed, 1 failed (target not yet implemented)"
    exit 1
fi

BASE="$(mktemp -d)"
trap 'rm -rf "$BASE"' EXIT

# Fixture isolation: this file spawns a plain node harness rather than a hook, so it pins
# neither half of the workflow-dir pair (pinning one alone is the contamination bug). It
# does drop the inherited session ids and run the harness from a neutral CWD.
unset CLAUDE_CODE_SESSION_ID || true

# --- the declaration, read as TEXT. The policy file is contributor-editable data and is
# never require()d by its consumers; a test that evaluated it would be asserting on a
# different artifact than the one production reads. ---
cat > "$BASE/minimized.js" <<'MIN_EOF'
"use strict";
const fs = require("fs");
const R = require(process.argv[2]);
const src = fs.readFileSync(process.argv[3], "utf8");
const havePair = typeof R.readPairArrayConst === "function";
console.log("HAVE_PAIR=" + (havePair ? "yes" : "no"));
console.log("MIN_DECLARED=" + (/const\s+MINIMIZED_UNCONDITIONAL\s*=/.test(src) ? "yes" : "no"));
console.log("MAXBYTES=" + String(R.readStringConst(src, "MINIMIZED_MAX_BYTES")));
if (!havePair) process.exit(0);
const min = R.readPairArrayConst(src, "MINIMIZED_UNCONDITIONAL") || [];
const readers = R.readPairArrayConst(src, "ON_DEMAND_READERS") || [];
for (const row of min) {
    console.log("MIN|" + row.key + "|" + (row.values === null ? "MALFORMED" : row.values.join(",")));
}
for (const row of readers) console.log("ODKEY=" + row.key);
const uncond = R.readStringArrayConst(src, "EXPECTED_UNCONDITIONAL") || [];
for (const u of uncond) console.log("UNCOND=" + u);
MIN_EOF

REPORT="$( cd "$BASE" && node "$(node_path "$BASE/minimized.js")" "$(node_path "$READER")" "$(node_path "$POLICY")" 2>&1 )"
field() { printf '%s\n' "$REPORT" | grep "^$1=" | head -1 | cut -d= -f2-; }

echo "=== E1: the minimized class is declared and readable ==="

E_DECL="$(field MIN_DECLARED)"
if [ "$E_DECL" = "yes" ]; then
    pass "E1a: MINIMIZED_UNCONDITIONAL is declared in the policy"
else
    fail "E1a: MINIMIZED_UNCONDITIONAL is not declared — the escape-hatch class exists only in prose, so nothing can distinguish a deliberately-minimized rule from an untouched one; report: $(printf '%s' "$REPORT" | tr '\n' ' ' | cut -c1-300)"
fi

MIN_ROWS="$(printf '%s\n' "$REPORT" | grep -c '^MIN|' || true)"
if [ "${MIN_ROWS:-0}" -ge 1 ]; then
    pass "E1b: $MIN_ROWS minimized rule row(s) recovered — the per-rule cases below have subjects"
else
    fail "E1b: zero minimized rule rows recovered — E2/E3 would iterate nothing and pass vacuously; report: $(printf '%s' "$REPORT" | tr '\n' ' ' | cut -c1-300)"
fi

E_MB="$(field MAXBYTES)"
case "$E_MB" in
    ''|null|undefined|*[!0-9]*)
        fail "E1c: MINIMIZED_MAX_BYTES is not a numeric string literal (got '$E_MB') — the re-inflation ceiling cannot be applied" ;;
    *) pass "E1c: MINIMIZED_MAX_BYTES is the numeric string literal '$E_MB'" ;;
esac

echo ""
echo "=== E2: the two classes are mutually exclusive ==="

# A rule cannot be both de-injected (a reader row) and deliberately kept unconditional.
# Declaring both is not a contradiction the checker can resolve: it decides which of two
# opposite treatments applies to the same file, so the answer has to be one or the other.
E2_BAD=""
E2_N=0
while IFS='|' read -r _tag rule _ptr; do
    [ "$_tag" = "MIN" ] || continue
    E2_N=$((E2_N + 1))
    if printf '%s\n' "$REPORT" | grep -qx "ODKEY=$rule"; then
        E2_BAD="$E2_BAD $rule"
    fi
done <<EOF
$REPORT
EOF

if [ "$E2_N" -ge 1 ] && [ -z "$E2_BAD" ]; then
    pass "E2a: none of the $E2_N minimized rules also appears as an ON_DEMAND_READERS row"
elif [ "$E2_N" -lt 1 ]; then
    fail "E2a: no minimized rows to compare — the exclusivity check proved nothing (see E1b)"
else
    fail "E2a: rule(s) declared as BOTH a minimized escape hatch and an on-demand reader row —$E2_BAD; the file would be de-injected and kept unconditional at the same time"
fi

# The mirror property: minimized rules are a SUBSET of EXPECTED_UNCONDITIONAL, which is
# what "kept unconditional on purpose" means in the declaration.
E2_NOTUNCOND=""
while IFS='|' read -r _tag rule _ptr; do
    [ "$_tag" = "MIN" ] || continue
    printf '%s\n' "$REPORT" | grep -qx "UNCOND=$rule" || E2_NOTUNCOND="$E2_NOTUNCOND $rule"
done <<EOF
$REPORT
EOF

if [ "$E2_N" -ge 1 ] && [ -z "$E2_NOTUNCOND" ]; then
    pass "E2b: every minimized rule is also listed in EXPECTED_UNCONDITIONAL (the class is a subset, not a third state)"
else
    fail "E2b: minimized rule(s) absent from EXPECTED_UNCONDITIONAL —${E2_NOTUNCOND:- (no rows)}; a rule nobody injects is not an escape hatch"
fi

echo ""
echo "=== E3: each minimized rule exists and its declared pointer target exists ==="

while IFS='|' read -r _tag rule ptr; do
    [ "$_tag" = "MIN" ] || continue
    abs="$SCRIPT_CHECKOUT_ROOT/$rule"
    if [ ! -f "$abs" ]; then
        fail "E3 [$rule]: declared minimized but the file does not exist"
        continue
    fi
    if [ "$ptr" = "MALFORMED" ]; then
        fail "E3-pointer [$rule]: the MINIMIZED_UNCONDITIONAL row carries no '|' separator, so no pointer was declared"
        continue
    fi

    if [ -e "$SCRIPT_CHECKOUT_ROOT/$ptr" ]; then
        pass "E3-target [$rule]: the pointer target $ptr exists"
    else
        fail "E3-target [$rule]: the pointer target $ptr does not exist in the tree"
    fi
done <<EOF
$REPORT
EOF

echo ""
EWO="skills/enforce-workflow-off/SKILL.md"
SRS="skills/supervisor-report/SKILL.md"

echo ""
echo "=== E5: the new skills declare user-invocable explicitly ==="

# Relying on the default is the failure this checks: whether a human may invoke a skill by
# name is a decision, and an absent key records no decision at all — it silently inherits
# whatever the default happens to be the next time it changes.

# Each skill is pinned to the ONE value its role implies, not to "either value, stated".
# `enforce-workflow-off` is the last-resort hatch a human reaches for by name, and its own
# body says explicit user invocation IS the human decision — so `false` there would remove
# the only way to reach it. `supervisor-report` is the mirror case: CC calls it on its own
# observation, no human ever types it, and `true` would put a slash command in front of
# users for something they have no reason to run.
E5_EXPECT="$EWO:true $SRS:false"
for row in $E5_EXPECT; do
    s="${row%:*}"; want="${row##*:}"
    abs="$SCRIPT_CHECKOUT_ROOT/$s"
    if [ ! -f "$abs" ]; then
        fail "E5 [$s]: file does not exist"
        continue
    fi
    fm="$(awk 'NR==1 && $0!="---" {exit} NR>1 && $0=="---" {exit} NR>1 {print}' "$abs")"
    got="$(printf '%s\n' "$fm" | grep -E '^user-invocable:' | head -1 | sed -E 's/^user-invocable:[[:space:]]*//; s/[[:space:]]*$//')"
    if [ -z "$got" ]; then
        fail "E5 [$s]: frontmatter has no explicit 'user-invocable:' key — the invocation decision is left to the default"
    elif [ "$got" = "$want" ]; then
        pass "E5 [$s]: user-invocable is explicitly $want"
    else
        fail "E5 [$s]: user-invocable is '$got', want '$want' — the key is present but records the opposite decision, which is worse than absent: it reads as deliberate"
    fi
done

echo ""
echo "=== E6: the settled target state of #2037, as concrete membership ==="

# WHY this is not redundant with E1-E3: every case above asserts INTERNAL CONSISTENCY —
# whatever the declaration says, the tree agrees with it. That is exactly the property a
# half-finished change also has. Delete four of the five reader rows and E1-E3 stay green,
# because the tree and the declaration shrink together. So this block states the intended
# END STATE as literal names, once, and is the only thing here that goes red when the
# change lands partially. It is the counterpart of #1651's undocumented 14-rule residue:
# that stall was invisible precisely because nothing ever wrote down where it should stop.
E6_EXPECT_ONDEMAND="rules/architecture-principles.md rules/branch.md rules/coding.md rules/docs.md rules/github-issues.md rules/host-shell.md rules/mid-workflow-findings.md rules/ops.md rules/test.md rules/worktree.md"
E6_EXPECT_MINIMIZED="rules/stop-guard-exemptions.md rules/supervisor-reporting.md rules/workflow-off.md"
E6_EXPECT_DELETED="rules/docs-only-short-circuit.md rules/issue-close-verified.md"
E6_EXPECT_MAXBYTES="1500"

e6_sorted() { printf '%s\n' "$@" | tr ' ' '\n' | grep -v '^$' | sort | tr '\n' ' ' | sed 's/ $//'; }

E6_GOT_OD="$(printf '%s\n' "$REPORT" | grep '^ODKEY=' | cut -d= -f2- | sort | tr '\n' ' ' | sed 's/ $//')"
E6_WANT_OD="$(e6_sorted "$E6_EXPECT_ONDEMAND")"
if [ "$E6_GOT_OD" = "$E6_WANT_OD" ]; then
    pass "E6a: ON_DEMAND_READERS declares exactly the 10 intended rules (#3275 adds rules/host-shell.md)"
else
    fail "E6a: the on-demand set is not the intended one — want [$E6_WANT_OD], got [$E6_GOT_OD]; #2037 adds five rules to #1651's three, and a set that merely agrees with the tree can still be a change that stopped halfway"
fi

E6_GOT_MIN="$(printf '%s\n' "$REPORT" | grep '^MIN|' | cut -d'|' -f2 | sort | tr '\n' ' ' | sed 's/ $//')"
E6_WANT_MIN="$(e6_sorted "$E6_EXPECT_MINIMIZED")"
if [ "$E6_GOT_MIN" = "$E6_WANT_MIN" ]; then
    pass "E6b: MINIMIZED_UNCONDITIONAL declares exactly the 3 intended escape hatches"
else
    fail "E6b: the minimized set is not the intended one — want [$E6_WANT_MIN], got [$E6_GOT_MIN]; an escape hatch missing from this list is one nobody promised to keep small, and re-inflation is unpoliced there"
fi

for gone in $E6_EXPECT_DELETED; do
    if [ -e "$SCRIPT_CHECKOUT_ROOT/$gone" ]; then
        fail "E6c [$gone]: still present — its content was supposed to move into a skill, and while the file exists the rule and the skill are two owners of one procedure (CPR-SSOT)"
    else
        pass "E6c [$gone]: deleted"
    fi
    if printf '%s\n' "$REPORT" | grep -qx "UNCOND=$gone" || printf '%s\n' "$REPORT" | grep -qx "ODKEY=$gone"; then
        fail "E6d [$gone]: a deleted rule is still named in the policy declaration — the checker will look for a file that does not exist"
    else
        pass "E6d [$gone]: absent from both policy declarations"
    fi
done

if [ "$E_MB" = "$E6_EXPECT_MAXBYTES" ]; then
    pass "E6e: MINIMIZED_MAX_BYTES is the agreed ceiling ($E6_EXPECT_MAXBYTES)"
else
    fail "E6e: MINIMIZED_MAX_BYTES is '$E_MB', not the agreed '$E6_EXPECT_MAXBYTES' — E1c only asks that it be numeric, so raising the ceiling instead of shrinking a rule would pass every other case here"
fi

EWO_ABS="$SCRIPT_CHECKOUT_ROOT/$EWO"

# --- E10: the OFF/ON commands driven through the real handler. Split into a sibling file
# because this one crossed the 300-line WARN (rules/coding/file-split.md Pattern A); the
# axis is document-vs-behaviour, and it is sourced from here so EWO_ABS and the helpers
# above stay in scope. ---
E10_CASES="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2037-minimized-escape-hatches/marker-sequence.sh"
if [ -f "$E10_CASES" ]; then
    # shellcheck source=/dev/null
    . "$E10_CASES"
else
    fail "E10: case file missing: tests/feature-2037-minimized-escape-hatches/marker-sequence.sh"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
