#!/usr/bin/env bash
# feature-3198-finding-key.sh — #3198 security fix: is_finding_key accepts only 8 lowercase hex digits.
# Tests: skills/issue-create/scripts/finding-key.sh
# Tags: TL1, scope:issue-specific, issue-create, finding-key, input-validation, table-driven, security, issue-3198, pwsh-not-required
# TL1: the sourced predicate runs in-process; KEY_RE parity runs the real hooks/lib/finding-approval.js.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

readonly T_ROOT="$(make_tmp)"
harness_isolate "$T_ROOT"
trap 'rm -rf "$T_ROOT"' EXIT
unset CLAUDE_CODE_SESSION_ID
# shellcheck source=../../skills/issue-create/scripts/finding-key.sh
source "$SCRIPT_CHECKOUT_ROOT/skills/issue-create/scripts/finding-key.sh"
FA_JS="$(np "$SCRIPT_CHECKOUT_ROOT/hooks/lib/finding-approval.js")"

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$3") got=$(printf '%q' "$2")"; fi; }
bash_verdict() { if is_finding_key "$1"; then echo yes; else echo no; fi; }
js_verdict() { node -e 'process.stdout.write(require(process.argv[1]).KEY_RE.test(process.argv[2]) ? "yes" : "no")' "$FA_JS" "$1"; }

# Rows: name|value|want — the value column is decoded with printf %b, so \n is a newline.
TABLE_ROWS="$T_ROOT/rows.txt"
cat > "$TABLE_ROWS" <<'TABLE'
lower-hex-8|deadbeef|yes
digits-only|01234567|yes
mixed-lower-hex|0a1b2c3d|yes
empty||no
seven-digits|deadbee|no
nine-digits|deadbeef0|no
upper-case|DEADBEEF|no
one-upper-letter|deadbeeF|no
non-hex-letter|deadbeeg|no
comma-line-ref|deadbeef,12|no
comma-key-list|deadbeef,0badc0de|no
leading-space| deadbeef|no
trailing-space|deadbeef |no
trailing-newline|deadbeef\n|no
embedded-newline|dead\nbeef|no
key-ref-form|key=deadbeef|no
TABLE

case_begin "is-finding-key-accepts-only-8-lowercase-hex" "skills/issue-create/scripts/finding-key.sh"
while IFS='|' read -r name input want; do
  [[ -z "$name" ]] && continue
  printf -v input '%b' "$input"
  check "$name" "$(bash_verdict "$input")" "$want"
done < "$TABLE_ROWS"
check "no-argument" "$(if is_finding_key; then echo yes; else echo no; fi)" "no"
case_end

case_begin "is-finding-key-agrees-with-key-re" "skills/issue-create/scripts/finding-key.sh"
while IFS='|' read -r name input _want; do
  [[ -z "$name" ]] && continue
  printf -v input '%b' "$input"
  check "$name: bash == KEY_RE" "$(bash_verdict "$input")" "$(js_verdict "$input")"
done < "$TABLE_ROWS"
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
