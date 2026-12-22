if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "run-dispatch.sh: source only" >&2; exit 1; fi
# tests/bin/feat-1699-meta-parent-guard/run-dispatch.sh
# Tests: bin/github-issues/issue-create-dispatch.sh
# Tags: issue-create, dispatch, helper, scope:issue-specific, pwsh-not-required, TL2
# Shared launcher for the feat-1699 sections. #2831: the dispatcher refuses to file without a
# reviewed final artifact, so each call gets its own (the counter makes the bytes, and so the
# claim key, unique), with target_repo equal to the slug the gh mock reports.

# shellcheck source=../../lib/issue-create-artifact-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/issue-create-artifact-fixture.sh"

RD_N=0

# Runs the dispatcher with a timeout, capturing stdout/stderr/rc into globals.
# Globals: OUT, ERR, RC — read immediately by the calling case.
run_dispatch() {
    local rd_verdict="none" rd_prev="" rd_a rd_art
    for rd_a in "$@"; do
        [ "$rd_a" = "--" ] && break
        [ "$rd_prev" = "--verdict" ] && rd_verdict="$rd_a"
        rd_prev="$rd_a"
    done
    RD_N=$((RD_N + 1))
    rd_art="$SETTINGS_FIXTURE/final-$RD_N.json"
    ica_write_artifact "$rd_art" "${GH_MOCK_SLUG:-nirecom/agents}" upheld "$rd_verdict" "$RD_N"
    OUT="$(bash "$RWT" 60 bash "$DISPATCH" --final-artifact "$rd_art" "$@" 2>"$TMP/stderr.txt")"
    RC=$?
    ERR="$(cat "$TMP/stderr.txt")"
}
