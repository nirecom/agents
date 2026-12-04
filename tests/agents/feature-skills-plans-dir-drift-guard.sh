#!/usr/bin/env bash
# Tests: skills/_shared/confirm-plan.md, skills/_shared/resolve-plans-dir.md
# Tags: workflow, plans, skill, agent, bin, scope:issue-specific
# Drift guard: SKILL.md and agent prompt files must not hardcode ~/.workflow-plans or
# ${WORKFLOW_PLANS_DIR:-...} outside Bash code blocks. Read/Write tool arguments never pass through
# bash, so such prose is taken literally; use the <PLANS_DIR> placeholder (Step 0 preamble) instead.
# Inside fenced bash blocks both forms are correct, so the scan skips fenced content.
set -u

# Timeout guard — portable across macOS (no `timeout`) and Linux.
if [ -z "${_TIMEOUT_WRAPPED:-}" ]; then
    export _TIMEOUT_WRAPPED=1
    if command -v timeout >/dev/null 2>&1; then
        exec timeout 120 bash "$0" "$@"
    else
        exec perl -e 'alarm 120; exec @ARGV' -- bash "$0" "$@"
    fi
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Local wrapper (no seconds argument): defined after the harness on purpose, so it overrides its copy.
run_with_timeout() {
    if command -v timeout >/dev/null 2>&1; then
        timeout 60 "$@"
    else
        perl -e 'alarm 60; exec @ARGV' -- "$@"
    fi
}

# One awk process scans every file: per-file spawns exceed the self-timeout on Windows.
# Fenced lines are skipped (bash expands both forms there) and the fence state resets per file.
# A file's A hits come before its B hits; the reported line number is the file's own (FNR).
SCAN_PROGRAM='
FNR == 1 { printf "%s", b_hits; b_hits = ""; in_block = 0 }
/^```/ { in_block = !in_block; next }
in_block { next }
index($0, "~/.workflow-plans") { print FILENAME ":A:" FNR ":" $0 }
index($0, "${WORKFLOW_PLANS_DIR:-") { b_hits = b_hits FILENAME ":B:" FNR ":" $0 "\n" }
END { printf "%s", b_hits }
'

case_begin "plans-dir-drift-guard" "skills/_shared/resolve-plans-dir.md"
echo "=== skills/agents plans-dir drift guard ==="
echo "SCRIPT_CHECKOUT_ROOT: $SCRIPT_CHECKOUT_ROOT"
echo ""

violations_file=$(mktemp)
list_file=$(mktemp)
trap 'rm -f "$violations_file" "$list_file"' EXIT

# Enumerate every .md under skills/ and agents/. find -print0 + while-read -d ''
# survives spaces / unusual filenames; sorted for deterministic output.
scan_error=""
(set -o pipefail; run_with_timeout find "$SCRIPT_CHECKOUT_ROOT/skills" "$SCRIPT_CHECKOUT_ROOT/agents" -type f -name '*.md' -print0 | sort -z > "$list_file") ||
    scan_error="file enumeration failed"

# Exempt: resolve-plans-dir.md documents both patterns; confirm-plan.md mentions
# ~/.workflow-plans/ once, in a rationale sentence about the breadcrumb behavior.
scan_files=()
exempted=0
while IFS= read -r -d '' file; do
    case "$file" in
        *skills/_shared/resolve-plans-dir.md | *skills/_shared/confirm-plan.md) exempted=$((exempted + 1)) ;;
        *) scan_files+=("$file") ;;
    esac
done < "$list_file"
scanned=${#scan_files[@]}

# Never call awk with no file operand: it would read stdin and report a clean scan.
if [ "$scanned" -eq 0 ]; then
    scan_error="no files to scan"
elif ! run_with_timeout awk "$SCAN_PROGRAM" "${scan_files[@]}" > "$violations_file"; then
    scan_error="awk failed"
fi

violation_count=$(wc -l < "$violations_file" | tr -d ' ')

echo "Scanned files: $scanned"
echo "Exempted files: $exempted"
echo "Violations: $violation_count"
echo ""

if [ -n "$scan_error" ]; then
    fail "plans-dir drift guard" "scan did not complete: $scan_error"
fi

if [ "$violation_count" -gt 0 ]; then
    echo "--- Violations (file:pattern:line:content) ---"
    cat "$violations_file"
    echo ""
    echo "      Pattern A = literal '~/.workflow-plans' in prose"
    echo "      Pattern B = literal '\${WORKFLOW_PLANS_DIR:-' in prose"
    echo "      Replace each occurrence with the <PLANS_DIR> placeholder, or move"
    echo "      it inside a fenced bash code block where bash will expand it."
    fail "plans-dir drift guard" "$violation_count banned-pattern occurrence(s) found outside code blocks"
elif [ -z "$scan_error" ]; then
    pass "No banned patterns found outside fenced code blocks."
fi
case_end

[[ "$FAIL" -eq 0 ]]
