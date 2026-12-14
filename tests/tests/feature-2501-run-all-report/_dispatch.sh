# shellcheck shell=bash
# Tests: tests/run-all.sh
# Tags: tests, run-all, fixture, scope:issue-specific
# tests/tests/feature-2501-run-all-report/_dispatch.sh — member loop of the #2501 report
# dispatchers. Source after tests/lib/harness.sh. Member output is masked so no report-shaped
# line reaches the outer runner unprefixed.

CASE_TIMEOUT="${FEATURE_2501_CASE_TIMEOUT:-300}"

mask_report() {
    sed -E 's/^([[:blank:]]*)(RUN_CONTRACT:|UNRUNNABLE:|TIMEOUT:|Missing runtimes:)/\1[masked] \2/'
}

# rr_dispatch_members <dir> — run every <dir>/*.sh but _*.sh helpers; one verdict per member.
rr_dispatch_members() {
    local dir="$1" member name rc ran=0
    if [ ! -d "$dir" ]; then
        fail "member directory missing: $dir"
    fi
    for member in "$dir"/*.sh; do
        [ -e "$member" ] || continue
        name="${member##*/}"
        case "$name" in _*) continue ;; esac
        echo ""
        echo "########## $name ##########"
        run_with_timeout "$CASE_TIMEOUT" bash "$member" 2>&1 | mask_report
        rc=${PIPESTATUS[0]}
        ran=$((ran + 1))
        case "$rc" in
            0) pass "$name" ;;
            77) skip "$name" ;;
            *) fail "$name" "exit $rc" ;;
        esac
    done
    [ "$ran" -gt 0 ] || fail "no member ran under $dir"
}
