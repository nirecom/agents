#!/usr/bin/env bash
# audit-test-debt.sh - installer step that registers or removes the nightly jobs job (#2488, #3228)
# Usage: ./audit-test-debt.sh
# AUDIT_TEST_DEBT_SCHEDULE (default on) through bin/get-config-var --is-off: off removes the job; on or
# unset registers it through nightly-jobs-schedule.sh; any other value is named in a warning and the step
# exits 1 with neither, so a mistyped value surfaces at install time; a config failure fails the step.
# The job runs the main checkout's bin/nightly-jobs (test debt audit, QCD-KPI measurement; AGENTS_MAIN_ROOT,
# else the parent of git's common dir), never a linked worktree's, so a worktree install names the main one.
# Windows counterpart: install/win/audit-test-debt.ps1.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECKOUT="$(cd "$HERE/../.." && pwd)"
SCHEDULE="$HERE/nightly-jobs-schedule.sh"
GET_CONFIG_VAR="$CHECKOUT/bin/get-config-var"
NAME="AUDIT_TEST_DEBT_SCHEDULE"

main_checkout() {
    if [[ -n "${AGENTS_MAIN_ROOT:-}" ]]; then
        printf '%s' "$AGENTS_MAIN_ROOT"
        return 0
    fi
    local common
    if ! common="$(git -C "$CHECKOUT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"; then
        echo "audit-test-debt: no AGENTS_MAIN_ROOT and $CHECKOUT is not a git checkout; cannot name the main checkout" >&2
        return 1
    fi
    dirname "${common:?}"
}

rc=0
bash "$GET_CONFIG_VAR" --is-off "$NAME" on || rc=$?
case "$rc" in
    0)
        root="$(main_checkout)"
        bash "$SCHEDULE" --uninstall "${root:?}"
        ;;
    1 | 2)
        root="$(main_checkout)"
        bash "$SCHEDULE" "${root:?}"
        ;;
    3)
        value="$(bash "$GET_CONFIG_VAR" "$NAME" || true)"
        echo "audit-test-debt: $NAME='$value' is neither on nor off; the nightly jobs job is left as it is" >&2
        exit 1
        ;;
    *)
        echo "audit-test-debt: reading $NAME failed (get-config-var exit $rc)" >&2
        exit 1
        ;;
esac
