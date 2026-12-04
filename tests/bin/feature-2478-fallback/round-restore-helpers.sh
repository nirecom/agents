# tests/bin/feature-2478-fallback/round-restore-helpers.sh — stubs and assertions for
# tests/bin/feature-2478-round-restore-*.sh (sourced after helpers.sh, never run on its own).
# Tests: tests/bin/feature-2478-fallback/round-restore-helpers.sh
# Tags: feature-2478, test-infrastructure, codex-review-loop, cc-fallback, round-restore, scope:issue-specific
#
# #2478 T6 (S1-4): a CC-fallback round that does not reach the review record is undone whole.
# The record fails for real: the copied bin/review-rounds delegates to the real CLI with the
# record path made a directory (EISDIR).

if [ "${BASH_SOURCE[0]}" = "$0" ] || [ -z "${FX_TMP:-}" ]; then
    echo "round-restore-helpers.sh is sourced by tests/bin/feature-2478-round-restore-*.sh after helpers.sh; nothing to run on its own"
    exit 0
fi

# The copied bin/review-rounds becomes a delegating wrapper. FX_APPEND_FAIL=1 makes `append`
# meet a directory at the record path; FX_CLOSE_FAIL=1 lets the append land but turns this
# run's inflight into a non-empty directory, so the close after it fails.
# FX_APPEND_LAND_THEN_FAIL=1 runs the real append, then ends 4 whatever it returned.
# FX_MOVE_ROUND_NAME / FX_MOVE_ROUND_TO: next-round (the record-derived round, #3143) writes
# that counter file as another writer would.
mv "$ROOT/bin/review-rounds" "$ROOT/bin/review-rounds-real"
cat > "$ROOT/bin/review-rounds" <<'STUB'
#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i < 0 ? "" : argv[i + 1]; };
const real = () => spawnSync(process.execPath, [path.join(__dirname, "review-rounds-real"), ...argv], { stdio: "inherit" }).status;
if (argv[0] === "next-round" && process.env.FX_MOVE_ROUND_NAME) {
  const ctlDir = path.join(process.env.WORKFLOW_STATE_DIR, `${opt("session")}.control`);
  fs.writeFileSync(path.join(ctlDir, process.env.FX_MOVE_ROUND_NAME), `${process.env.FX_MOVE_ROUND_TO}\n`);
}
if (argv[0] === "append" && process.env.FX_APPEND_LAND_THEN_FAIL === "1") { real(); process.exit(4); }
if (argv[0] !== "append" || (process.env.FX_APPEND_FAIL !== "1" && process.env.FX_CLOSE_FAIL !== "1")) process.exit(real());
const dir = path.join(process.env.WORKFLOW_STATE_DIR, `${opt("session")}.control`);
const rec = path.join(dir, `${opt("format")}-review-rounds.jsonl`);
if (process.env.FX_CLOSE_FAIL === "1") {
  const inf = path.join(dir, `${opt("format")}-review-rounds-inflight-${opt("run-id")}.json`);
  fs.rmSync(inf, { force: true });
  fs.mkdirSync(path.join(inf, "keep"), { recursive: true });
  process.exit(real());
}
const aside = `${rec}.fx-aside`;
const had = fs.existsSync(rec);
if (had) fs.renameSync(rec, aside);
fs.mkdirSync(rec);
const rc = real();
fs.rmSync(rec, { recursive: true, force: true });
if (had) fs.renameSync(aside, rec);
process.exit(rc);
STUB
# FX_REDUCE_FAIL=1: the concern-ledger reduce writes the ledger and unresolved-concerns, then fails.
mv "$ROOT/bin/concern-ledger" "$ROOT/bin/concern-ledger.real"
cat > "$ROOT/bin/concern-ledger" <<'STUB'
#!/usr/bin/env bash
self_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$self_dir/concern-ledger.real" "$@"
rc=$?
if [[ "${1:-}" == reduce && "${FX_REDUCE_FAIL:-}" == 1 ]]; then exit 7; fi
exit "$rc"
STUB

# Cap 4 keeps round 2 a continuing round, so each undo is observed mid-loop (#3143: no extension flags).
CAP=(--cap 4)
# state <sid> <fmt> — ledger | unresolved-concerns | ROUND_FILE | rows, as one comparable line.
state() {
    printf '%s|%s|%s|%s' "$(clf_digest "$(ledger_of "$1" "$2")")" "$(clf_digest "$(artifact_of "$1" "$2")")" \
        "$(clf_read "$(round_file "$1" "$2")")" "$(rows "$1" "$2")"
}
# round_one <sid> <fmt> — a completed fallback round 1 with two open HIGHs.
round_one() {
    seed_sid "$1"
    report "$FX_TMP/$1-r1.md" "$(verdict_of "$2")" "C1. [HIGH] the counter is lost" "C2. [HIGH] the ledger is rewritten"
    fb "$1" "$2" "$FX_TMP/$1-r1.md" "${CAP[@]}"
    assert_eq "$1 setup round 1: exit 1" "1" "$L_RC"
}
# undone <label> <sid> <fmt> <state-before> — the round left no trace at all.
undone() {
    assert_eq "$1: exit 4" "4" "$L_RC"
    assert_not_contains "$1: not refused as a format without prestaged support" "not permitted" "$L_ERR"
    assert_eq "$1: ledger / unresolved-concerns / ROUND_FILE / rows as before the round" "$4" "$(state "$2" "$3")"
    assert_eq "$1: the row is not parked for replay" "missing" "$(clf_file_state "$(side "$2" "$3" -unrecorded.jsonl)")"
    assert_eq "$1: no inflight left" "0" "$(inflights "$2" "$3")"
    rr preflight --session "$2" --format "$3"
    assert_eq "$1: the next preflight succeeds" "0" "$R_RC"
    assert_eq "$1: the next preflight replays no row" "$(printf '%s' "$4" | cut -d'|' -f4)" "$(rows "$2" "$3")"
    rr inflight-close --session "$2" --format "$3" --run-id "$R_OUT"
}
# snaps <sid> — how many prestaged snapshot dirs are left behind.
snaps() { find "$(ctl "$1")" -maxdepth 1 -name '.pp-snap-*' | grep -c .; }
