#!/bin/bash
# tests/bin/feature-920-companion-issues/b-search-series.sh
# Tests: skills/clarify-intent/scripts/companion-search.sh
# Tags: companion-issues, clarify-intent, exit-code, TL2, scope:issue-specific
#
# BS-series (#1682): companion-search.sh hands on the exit code, stdout and stderr of the extraction.
# It runs from a small fixture checkout whose find-companion-issues.sh is a stub.
# TL3 gap (what these tests do NOT catch):
# - what clarify-intent does with each exit code in a live session.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh category: skill-orchestration.

set -u

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

readonly BS_TMP="$(mktemp -d)"
trap 'rm -rf "$BS_TMP"' EXIT
readonly BS_SCRIPT="$BS_TMP/skills/clarify-intent/scripts/companion-search.sh"
mkdir -p "$(dirname "$BS_SCRIPT")" "$BS_TMP/bin/github-issues"
cp "$__LIB_SCRIPT_CHECKOUT_ROOT/skills/clarify-intent/scripts/companion-search.sh" "$BS_SCRIPT"
printf '#!/bin/bash\nexit "${STUB_REMOTE_RC:-0}"\n' > "$BS_TMP/bin/is-github-dotcom-remote"
cat > "$BS_TMP/bin/github-issues/find-companion-issues.sh" <<'STUB'
#!/bin/bash
printf '%s\n' "$*" >> "$STUB_LOG"
[ -z "${STUB_OUT:-}" ] || printf '%s\n' "$STUB_OUT"
echo "[companion] GH_CALLS=5" >&2
exit "${STUB_RC:-0}"
STUB
chmod +x "$BS_TMP/bin/is-github-dotcom-remote" "$BS_TMP/bin/github-issues/find-companion-issues.sh"
export STUB_LOG="$BS_TMP/calls.log"

# search_run <remote rc> <extraction rc> <extraction stdout> <args...> — sets OUT, ERR, RC, CALLED.
search_run() {
    export STUB_REMOTE_RC="$1" STUB_RC="$2" STUB_OUT="$3"
    shift 3
    : > "$STUB_LOG"
    OUT=$(run_with_timeout 20 bash "$BS_SCRIPT" "$@" 2>"$BS_TMP/err.txt")
    RC=$?
    ERR=$(cat "$BS_TMP/err.txt")
    CALLED=$(cat "$STUB_LOG")
}

ROW=$(printf '201\tLantern paint\txref\tOPEN\tsibling\tchecked')
PARTIAL=$(printf '%s\nNOTICE\tdeadline\tsearch' "$ROW")

# Columns: case name, exit code of the extraction, its stdout — all handed on unchanged.
while IFS='|' read -r name rc text; do
    case "$text" in
        row) want="$ROW" ;;
        partial) want="$PARTIAL" ;;
        *) want="" ;;
    esac
    search_run 0 "$rc" "$want" --seed 100 --exclude 101,102
    if [ "$RC" -eq "$rc" ] && [ "$OUT" = "$want" ] && [ "$ERR" = "[companion] GH_CALLS=5" ] \
        && [ "$CALLED" = "--primary 100 --exclude 101,102" ]; then
        pass "BS: $name → exit $rc, stdout and stderr handed on"
    else
        fail "BS: $name: expected rc=$rc; got rc=$RC out='$OUT' err='$ERR' called='$CALLED'"
    fi
done <<'ROWS'
all confirmed|0|row
no candidate|0|none
usage error|2|none
partial result|3|partial
partial with no candidate|3|none
failure|4|none
ROWS

search_run 1 0 "$ROW" --seed 100
if [ "$RC" -eq 1 ] && [ -z "$OUT" ] && [ -z "$CALLED" ]; then
    pass "BS: non-GitHub remote → exit 1 without starting the extraction"
else
    fail "BS: non-GitHub: expected rc=1 and no call; got rc=$RC out='$OUT' called='$CALLED'"
fi

search_run 0 0 "$ROW" --exclude 101
if [ "$RC" -eq 2 ] && [ -z "$OUT" ] && [ -z "$CALLED" ]; then
    pass "BS: missing --seed → exit 2 without starting the extraction"
else
    fail "BS: missing --seed: expected rc=2 and no call; got rc=$RC out='$OUT' called='$CALLED'"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
