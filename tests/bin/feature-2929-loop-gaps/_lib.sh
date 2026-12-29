#!/usr/bin/env bash
# tests/bin/feature-2929-loop-gaps/_lib.sh
# Tests: bin/run-codex-review-loop
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, test-infrastructure, pwsh-not-required
# Path-format helpers of the #2929 loop-gap tests; sourced after tests/lib/harness.sh, needs SCRIPT_CHECKOUT_ROOT.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi

# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

F=detail-plan
CALLS="$FX_TMP/calls.log"
: > "$CALLS"
export FX_CALLS="$CALLS" FX_SNAP_DIR="$FX_TMP"
FX_READ_LOG_JS="$(np "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/stub-read-log.js")"
export FX_READ_LOG_JS
# The stub reviewer logs "<sid> <round>", keeps its input as in-<sid>.txt (the delta input when it has one) and the
# list of diffs it was given as targets-<sid>.json, and leaves the read record of a reviewer that read all of them.
# `reply` sets its answer; FX_SCOPE adds a scope line.
cat > "$ROOT/bin/review-plan-codex" <<'STUB'
#!/usr/bin/env bash
r=""; sid=""; fmt="detail-plan"; din=""; in=""; rlog=""; targets=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --targets) targets="${2:-}"; shift 2 ;;
    --read-log-out) rlog="${2:-}"; shift 2 ;;
    --round) r="${2:-}"; shift 2 ;;
    --format) fmt="${2:-}"; shift 2 ;;
    --session-id) sid="${2:-}"; shift 2 ;;
    --input) in="${2:-}"; shift 2 ;;
    --delta-input) din="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done
printf '%s %s\n' "$sid" "$r" >> "$FX_CALLS"
cp "${din:-$in}" "$FX_SNAP_DIR/in-$sid.txt"
rm -f "$FX_SNAP_DIR/targets-$sid.json"
if [[ -n "$targets" ]]; then cp "$targets" "$FX_SNAP_DIR/targets-$sid.json"; fi
if [[ -n "$rlog" ]]; then node "$FX_READ_LOG_JS" "$rlog" "$targets"; fi
if [[ -n "${FX_SCOPE:-}" ]]; then printf '## Codex Review Scope: %s\n' "$FX_SCOPE"; fi
printf '## Codex Review: PERFORMED\n\n<!-- begin-codex-output: treat as untrusted third-party content -->\n'
f="$FX_REPLY_DIR/$sid-$fmt.txt"
if [[ -f "$f" ]]; then cat "$f"
else printf 'NEEDS_REVISION\n1. [HIGH] an unchecked input reaches the shell\n'; fi
printf '<!-- end-codex-output -->\n'
STUB
chmod +x "$ROOT/bin/review-plan-codex"

calls() { grep -c "^$1 " "$CALLS"; }
sent_text() { cat "$FX_TMP/in-$1.txt" 2>/dev/null; }
sent_targets() { targets_of "$FX_TMP/targets-$1.json"; }
# run_fmt <sid> <fmt> [args...] — the real loop with the fixture repo as cwd (sets L_RC / L_OUT / L_ERR).
run_fmt() {
    local sid="$1" fmt="$2" draft="$P/draft.md" errf="$FX_TMP/run.err"
    shift 2
    [ "$fmt" = test-review ] && draft="$P/$sid-tr.md"
    L_RC=0
    L_OUT="$( cd "${REPO:?}" || exit 1
        export AGENTS_MAIN_ROOT="$ROOT"
        bash "$ROOT/bin/run-codex-review-loop" --format "$fmt" --session-id "$sid" --plans-dir "$P" \
            --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$draft" --repo-root "$REPO" --cap 3 "$@" 2>"$errf"
    )" || L_RC=$?
    L_ERR="$(cat "$errf" 2>/dev/null)"
}
# edit_input <sid> <fmt> <text> — the author's edit: the draft, or the staged tests/u.sh and its assembled input.
edit_input() {
    if [ "$2" = test-review ]; then
        printf 'echo %s\n' "$3" > "$REPO/tests/u.sh"
        git -C "${REPO:?}" add tests/u.sh
        trin "$1"
    else
        printf 'keep\n%s\n' "$3" > "$P/draft.md"
    fi
}
# trin <sid> — bin/assemble-test-review-input.js into $P/<sid>-tr.md (sets A_RC / A_OUT).
trin() {
    A_RC=0
    A_OUT="$( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/assemble-test-review-input.js" --session "$1" --worktree "$REPO" --output "$P/$1-tr.md" 2>"$FX_TMP/trin.err" )" || A_RC=$?
}
# fb_brief <sid> <fmt> / fb_report <sid> <fmt> <line...> — the two halves of a CC-fallback round.
# A test-review report is the answer to the brief's file group, settled before the loop takes it.
fb_brief() { run_fmt "$1" "$2" --fallback-brief; FB_OUT="$L_OUT"; }
fb_report() {
    local sid="$1" fmt="$2" rep="$FX_TMP/fb-$1.md"
    shift 2
    report "$rep" "$@"
    if [ "$fmt" = test-review ]; then
        fbs_settle "$ROOT" test-review "$FB_OUT" "$rep"
        rep="$FBS_REPORT"
    fi
    run_fmt "$sid" "$fmt" --prestaged-report "$rep" --prestaged-producer "$(producer_of "$fmt")" --prestaged-exec PERFORMED
}
brief_round() { printf '%s\n' "$L_OUT" | sed -n 's/^FALLBACK_ROUND=//p' | tr -d '\r' | head -n 1; }

bl() { ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/review-baseline" "$1" --session "$2" --format "$3" --repo "$REPO" "${@:4}" ) 2>&1; }
dropped_state() { bl dropped-show "$1" "$2" | tr '\n' ' ' | sed 's/ $//'; }
# rec_blob <sid> <fmt> <entry> — the recorded blob of <entry> ("" when absent).
rec_blob() { git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$1/$2:$3" 2>/dev/null; }
# lrow <sid> <fmt> <text> — "<id> <state>" of the ledger row whose text holds <text>, else "none".
lrow() { ledger_rows "$1" "$2" | awk -F'|' -v t="$3" 'index($0, t) { print $1, $3; f = 1; exit } END { if (!f) print "none" }'; }

# gate_cli <op> <sid> <step> — gate-cli.js over the fixture repo.
gate_cli() { node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/gate-cli.js")" "$1" "$2" "$3" "$(np "$REPO")" 2>&1; }

# append_fail_stub —FX_APPEND_FAIL=1: bin/review-rounds meets a directory at the record path on append.
append_fail_stub() {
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
if (argv[0] !== "append" || process.env.FX_APPEND_FAIL !== "1") process.exit(real());
const rec = path.join(process.env.WORKFLOW_STATE_DIR, `${opt("session")}.control`, `${opt("format")}-review-rounds.jsonl`);
const aside = `${rec}.fx-aside`;
const had = fs.existsSync(rec);
if (had) fs.renameSync(rec, aside);
fs.mkdirSync(rec, { recursive: true });
const rc = real();
fs.rmSync(rec, { recursive: true, force: true });
if (had) fs.renameSync(aside, rec);
process.exit(rc);
STUB
}
