#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: feature-2478, codex-review-loop, cc-fallback, prestaged, round-restore, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2478 C2: pp_round_restore, sourced and called directly after a real snapshot and a round-1
# archive — a failed undo keeps the snapshot and archive and says so. Moved unchanged out of
# feature-2478-fallback-cap.sh when #3143 retired that file's extension-round cases.
# TL3 gap: a disk-full or permission failure of the real host filesystem during the undo.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"

# restore_probe <mode> — ok: nothing blocks the undo. blocked: a file absent at the snapshot
# reappears as a non-empty directory. present-dir: the snapshotted ledger is replaced by a
# non-empty directory. snap-missing: the snapshot dir is gone. Prints FINAL_RC and what is
# kept; stderr goes to $FX_TMP/restore-<mode>.err.
restore_probe() {
    local mode="$1" d="$FX_TMP/restore-$1"
    rm -rf "$d"
    mkdir -p "$d"
    (
        die() { echo "die: $*" >&2; exit 97; }
        . "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/prestaged-path-pass.sh" || exit 90
        CONTROL_DIR="$d" LEDGER_FORMAT=test-review ROUND=1
        LEDGER="$d/rs-test-review-concern-ledger.txt"
        printf 'C1|old\n' > "$LEDGER"
        pp_round_snapshot
        PP_ARCHIVE_PATH="$d/rs-test-review-concern-ledger.prev-1.txt"
        printf 'C1|old\n' > "$PP_ARCHIVE_PATH"
        printf 'C1|new\n' > "$LEDGER"
        case "$mode" in
            blocked)
                mkdir -p "$d/rs-test-review-concern-carrier.md/inner"
                : > "$d/rs-test-review-concern-carrier.md/inner/f" ;;
            present-dir)
                rm -f "$LEDGER"
                mkdir -p "$LEDGER/inner"
                : > "$LEDGER/inner/f" ;;
            snap-missing) rm -rf "$PP_SNAPSHOT_DIR" ;;
        esac
        pp_round_restore
        printf 'FINAL_RC=%s snap=%s archive=%s ledger=%s' "$FINAL_RC" \
            "$([ -d "$PP_SNAPSHOT_DIR" ] && echo kept || echo gone)" \
            "$([ -f "$PP_ARCHIVE_PATH" ] && echo kept || echo gone)" \
            "$(if [ -f "$LEDGER" ]; then tr -d '\r' < "$LEDGER"; elif [ -d "$LEDGER" ]; then echo dir; else echo absent; fi)"
    ) 2>"$FX_TMP/restore-$mode.err"
}

echo "=== C2: pp_round_restore — a failed undo keeps the snapshot and archive and says so ==="
case_begin "pp-round-restore-failure-keeps-snapshot-and-archive" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
out="$(restore_probe ok)"
assert_eq "restore ok: FINAL_RC 4, snapshot and archive dropped, ledger back to the snapshot" \
    "FINAL_RC=4 snap=gone archive=gone ledger=C1|old" "$out"
assert_not_contains "restore ok: no manual-recovery diagnostic" "could not be fully undone" \
    "$(cat "$FX_TMP/restore-ok.err")"
out="$(restore_probe blocked)"
assert_eq "restore blocked: FINAL_RC 4 (never success), snapshot and archive kept" \
    "FINAL_RC=4 snap=kept archive=kept ledger=C1|old" "$out"
assert_contains "restore blocked: stderr names the manual recovery" "could not be fully undone" \
    "$(cat "$FX_TMP/restore-blocked.err")"
assert_contains "restore blocked: stderr names the kept archive" "prev-1.txt" \
    "$(cat "$FX_TMP/restore-blocked.err")"
case_end

# red_expect <desc> <ok?> <detail> — a spec assertion the current source is known to miss.
red_expect() {
    if [ "$2" = 1 ]; then pass "$1"; else fail "$1 — RED-EXPECTED: $3"; fi
}

case_begin "pp-round-restore-target-replaced-by-dir-is-not-silent" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
out="$(restore_probe present-dir)"
err="$(cat "$FX_TMP/restore-present-dir.err")"
ok=0
[[ "$out" == "FINAL_RC=4 snap=kept archive=kept "* && "$err" == *"could not be fully undone"* ]] && ok=1
red_expect "restore target replaced by a directory: FINAL_RC 4, diagnostic, snapshot and archive kept" "$ok" \
    "out=$out err=$err"
case_end

case_begin "pp-round-restore-snapshot-missing-is-not-silent" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
out="$(restore_probe snap-missing)"
err="$(cat "$FX_TMP/restore-snap-missing.err")"
ok=0
[[ "$out" == "FINAL_RC=4 snap=gone archive=kept ledger=C1|new" && "$err" == *"could not be fully undone"* ]] && ok=1
red_expect "snapshot dir missing: diagnostic, restore target not deleted, archive kept" "$ok" \
    "out=$out err=$err"
case_end

finish
