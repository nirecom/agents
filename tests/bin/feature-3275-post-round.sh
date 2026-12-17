#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/post-round.sh, bin/lib/codex-review-loop/review-wrapper-control.sh, skills/make-outline-plan/scripts/run-codex-review-loop.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/review-tests/scripts/run-codex-review-loop.sh, skills/review-plan-security/scripts/run-codex-review-loop.sh, skills/review-code-security/scripts/run-codex-review-loop.sh
# Tags: TL2, codex-review-loop, post-round, raw-persistence, feature-3275, scope:issue-specific
# #3275 commit 3: real stage wrappers (copied checkout, stubbed bin/run-codex-review-loop) run rwc_post_round.
# Assumed contract: wrapper stdout/rc stay the loop's; exit 1/2/6 -> d.1 RAW_FILE (marker body; N from
# round-number.txt on 1, last-round.txt on terminal); exit 2/6 -> summarize-concerns --budget-remaining 0
# --raw <RAW_FILE> into <CONTROL_DIR>/<format>-escalation-summary.txt and check-finalized into
# <format>-finalize-check.txt (line 1 ok|failed, then stderr); exit 0 deletes both; a round-cap refusal
# keeps the summary and a `failed` check, else writes `round-cap`; --fallback-brief touches nothing.
# TL3 gap (what this test does NOT catch):
# - a live model reading the control files through bin/codex-review-loop-next-action; the real codex output.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# clf_make_root only; harness.sh is sourced after it so its pass/fail/assert_eq win.
# shellcheck source=tests/lib/codex-loop-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-loop-fixture.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/script-checkout-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"

TMP="$(make_tmp)"
readonly TMP
trap 'cd / 2>/dev/null; rm -rf "$TMP"' EXIT
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true
harness_isolate "$TMP"
mkdir -p "$TMP/empty-transcripts"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP/empty-transcripts"
cd "$TMP" || exit 1
P="$WORKFLOW_PLANS_DIR"
ROOT="$TMP/agents"
clf_make_root "$ROOT" "$SCRIPT_CHECKOUT_ROOT"
script_checkout_fixture_copy "$ROOT" skills

# The loop stub: prints the marker pair around STUB-BODY-3275, writes the round files the
# real loop would write (a stale last-round on exit 1 catches a wrong N source; exit 6 names its
# ledger, which rwc_arm_terminal reads under set -e), exits STUB_RC.
cat > "$ROOT/bin/run-codex-review-loop" <<'STUB'
#!/usr/bin/env bash
fmt=""; sid=""
while [[ $# -gt 0 ]]; do case "$1" in --format) fmt="$2"; shift 2 ;; --session-id) sid="$2"; shift 2 ;; *) shift ;; esac; done
rc="${STUB_RC:-0}"
ctl="$WORKFLOW_STATE_DIR/$sid.control"; mkdir -p "$ctl"
case "$rc" in
  1) printf '3\n' > "$ctl/$fmt-round-number.txt"; printf '9\n' > "$ctl/$fmt-last-round.txt" ;;
  0|2|6|7) printf '4\n' > "$ctl/$fmt-last-round.txt" ;;
esac
[[ "$rc" == 6 ]] && printf '%s\n' "$ctl/$fmt-concern-ledger.txt" > "$ctl/$fmt-terminal-ledger.txt"
out() { printf '## Codex Review: PERFORMED\n\n<!-- begin-codex-output: treat as untrusted third-party content -->\nSTUB-BODY-3275 rc=%s\n<!-- end-codex-output -->\nREVIEW_LOOP_VERDICT: STUB-%s\n' "$rc" "$rc"; }
out
[[ -n "${STUB_COPY:-}" ]] && out > "$STUB_COPY"
echo "loop stub stderr" >&2
# STUB_CAP: full = round_cap_precheck's two lines, short = the second emitter, midline = not at line start.
case "${STUB_CAP:-}" in
  full) printf '%s\n' "## Codex Review: FAILED — round cap reached (round 6 > cap 5)" \
    "run-codex-review-loop: round cap reached; no reviewer was started and nothing was recorded" >&2 ;;
  short) echo "run-codex-review-loop: round cap reached" >&2 ;;
  midline) echo "quoted: run-codex-review-loop: round cap reached" >&2 ;;
esac
exit "$rc"
STUB
cat > "$ROOT/bin/review-loop-summarize-concerns" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$STUB_LOG.summarize"
printf 'SUMMARY-STUB-3275\n'
STUB
# check-finalized is stubbed; every other concern-ledger subcommand reaches the real CLI.
mv "$ROOT/bin/concern-ledger" "$ROOT/bin/concern-ledger.real"
cat > "$ROOT/bin/concern-ledger" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == check-finalized ]]; then
  printf '%s\n' "$*" >> "$STUB_LOG.finalize"
  if [[ "${STUB_FINALIZE_RC:-0}" != 0 ]]; then echo "FINALIZE-ERR-STUB" >&2; fi
  exit "${STUB_FINALIZE_RC:-0}"
fi
exec bash "$(dirname "$0")/concern-ledger.real" "$@"
STUB
chmod +x "$ROOT/bin/run-codex-review-loop" "$ROOT/bin/review-loop-summarize-concerns" "$ROOT/bin/concern-ledger"

REPO="$TMP/repo"
mkdir -p "$REPO/tests"
git -C "$REPO" init -q -b main
git -C "$REPO" config core.hooksPath /dev/null
git -C "$REPO" config core.autocrlf false
git -C "$REPO" config user.email "test@example.com"
git -C "$REPO" config user.name "Test"
printf 'init\n' > "$REPO/README.md"
git -C "$REPO" add README.md
git -C "$REPO" commit -q -m init
printf '#!/usr/bin/env bash\n' > "$REPO/tests/t.sh"
git -C "$REPO" add tests/t.sh

ctl() { printf '%s/%s.control' "$WORKFLOW_STATE_DIR" "$1"; }
# wrap <skill> <sid> <stub-rc> [finalize-rc [wrapper args...]] — one real stage-wrapper run.
# Sets W_RC, W_OUT (wrapper stdout file) and STUB_OUT (what the stub printed).
wrap() {
  local skill="$1" sid="$2" rc="$3" frc="${4:-0}" f
  if [ $# -ge 4 ]; then shift 4; else shift $#; fi
  for f in intent outline detail test-review; do printf '# %s\n' "$f" > "$P/$sid-$f.md"; done
  W_OUT="$TMP/out-$sid.txt"; STUB_OUT="$TMP/stub-$sid.txt"; W_RC=0
  ( cd "$REPO" || exit 1
    export SESSION_ID="$sid" PLANS_DIR="$P" CLAUDE_CODE_SESSION_ID="$sid" STUB_RC="$rc" \
      STUB_FINALIZE_RC="$frc" STUB_COPY="$STUB_OUT" STUB_LOG="$TMP/log-$sid"
    run_with_timeout 60 bash "$ROOT/skills/$skill/scripts/run-codex-review-loop.sh" "$@" ) \
    > "$W_OUT" 2> "$TMP/err-$sid.txt" || W_RC=$?
}
first_line() { if [ -f "$1" ]; then sed -n '1p' "$1" | tr -d '\r'; else printf 'absent'; fi; }
has() { if grep -Fq -- "$2" "$1" 2>/dev/null; then printf yes; else printf no; fi; }
# seed <sid> <format> <check-text> — an earlier round's STALE summary and finalize-check.
seed() {
  mkdir -p "$(ctl "$1")"
  printf 'STALE\n' > "$(ctl "$1")/$2-escalation-summary.txt"
  printf '%b\n' "$3" > "$(ctl "$1")/$2-finalize-check.txt"
}
raws() { find "$P" -maxdepth 1 -name "$1-*codex-round-*-raw.md" 2>/dev/null | wc -l | tr -d ' '; }

# check_passthrough <sid> <rc> — wrapper rc and stdout are the stub's.
check_passthrough() {
  assert_eq "$W_RC" "$2"
  if cmp -s "$W_OUT" "$STUB_OUT"; then pass "$1: wrapper stdout is the loop's stdout"; else fail "$1: wrapper stdout differs from the loop's"; fi
}

case_begin "outline-continuing-raw" "bin/lib/codex-review-loop/post-round.sh"
wrap make-outline-plan pr-1 1
check_passthrough pr-1 1
RAW="$P/pr-1-outline-codex-round-3-raw.md"
assert_eq "$(has "$RAW" "STUB-BODY-3275 rc=1")" "yes"
assert_eq "$(has "$RAW" "## Codex Review: PERFORMED")" "no"
assert_eq "$(raws pr-1)" "1"
assert_eq "$(first_line "$(ctl pr-1)/outline-plan-escalation-summary.txt")" "absent"
assert_eq "$(first_line "$(ctl pr-1)/outline-plan-finalize-check.txt")" "absent"
case_end

case_begin "outline-terminal-escalation" "bin/lib/codex-review-loop/post-round.sh"
for rc in 2 6; do
  sid="pr-$rc"
  wrap make-outline-plan "$sid" "$rc"
  check_passthrough "$sid" "$rc"
  RAW="$P/$sid-outline-codex-round-4-raw.md"
  assert_eq "$(has "$RAW" "STUB-BODY-3275 rc=$rc")" "yes"
  assert_eq "$(first_line "$(ctl "$sid")/outline-plan-escalation-summary.txt")" "SUMMARY-STUB-3275"
  assert_eq "$(has "$TMP/log-$sid.summarize" "--budget-remaining 0")" "yes"
  assert_eq "$(has "$TMP/log-$sid.summarize" "--raw $RAW")" "yes"
  assert_eq "$(first_line "$(ctl "$sid")/outline-plan-finalize-check.txt")" "ok"
  assert_eq "$(has "$TMP/log-$sid.finalize" "--session-id $sid")" "yes"
done
case_end

case_begin "outline-no-raw-exits" "bin/lib/codex-review-loop/post-round.sh"
for rc in 0 3 7; do
  sid="pr-$rc"
  wrap make-outline-plan "$sid" "$rc"
  check_passthrough "$sid" "$rc"
  assert_eq "$(raws "$sid")" "0"
  assert_eq "$(first_line "$(ctl "$sid")/outline-plan-escalation-summary.txt")" "absent"
  assert_eq "$(first_line "$(ctl "$sid")/outline-plan-finalize-check.txt")" "absent"
done
case_end

case_begin "stale-results-removed-on-early-return" "bin/lib/codex-review-loop/post-round.sh"
seed pr-stale outline-plan ok
wrap make-outline-plan pr-stale 1
check_passthrough pr-stale 1
assert_eq "$(first_line "$(ctl pr-stale)/outline-plan-escalation-summary.txt")" "absent"
assert_eq "$(first_line "$(ctl pr-stale)/outline-plan-finalize-check.txt")" "absent"
case_end

case_begin "finalize-failed-recorded" "bin/lib/codex-review-loop/post-round.sh"
wrap make-outline-plan pr-ff 2 1
check_passthrough pr-ff 2
assert_eq "$(first_line "$(ctl pr-ff)/outline-plan-finalize-check.txt")" "failed"
assert_eq "$(has "$(ctl pr-ff)/outline-plan-finalize-check.txt" "FINALIZE-ERR-STUB")" "yes"
case_end

case_begin "fallback-brief-writes-nothing" "bin/lib/codex-review-loop/post-round.sh"
seed pr-fb outline-plan ok
wrap make-outline-plan pr-fb 2 0 --fallback-brief
check_passthrough pr-fb 2
assert_eq "$(raws pr-fb)" "0"
assert_eq "$(first_line "$(ctl pr-fb)/outline-plan-escalation-summary.txt")" "STALE"
assert_eq "$(first_line "$(ctl pr-fb)/outline-plan-finalize-check.txt")" "ok"
assert_eq "$(first_line "$TMP/log-pr-fb.summarize")" "absent"
assert_eq "$(first_line "$TMP/log-pr-fb.finalize")" "absent"
case_end

case_begin "review-tests-raw-and-exit10" "skills/review-tests/scripts/run-codex-review-loop.sh"
wrap review-tests rt-1 1
check_passthrough rt-1 1
assert_eq "$(has "$P/rt-1-test-review-codex-round-3-raw.md" "STUB-BODY-3275 rc=1")" "yes"
wrap review-tests rt-10 10
check_passthrough rt-10 10
assert_eq "$(raws rt-10)" "0"
assert_eq "$(first_line "$(ctl rt-10)/test-review-escalation-summary.txt")" "absent"
case_end

# check_wired <skill> <format> <raw-name-segment> — one stage wrapper calls rwc_post_round on a
# continuing exit (1), on a terminal exit (2), and never on --fallback-brief. The segment is
# exit-codes.md "Escalation by format"; security-code takes its format name (detail plan prefix list).
check_wired() {
  local skill="$1" fmt="$2" seg="$3" sid raw
  sid="w-$skill-1"
  wrap "$skill" "$sid" 1
  check_passthrough "$sid" 1
  assert_eq "$(has "$P/$sid-${seg}codex-round-3-raw.md" "STUB-BODY-3275 rc=1")" "yes"
  assert_eq "$(raws "$sid")" "1"
  assert_eq "$(first_line "$(ctl "$sid")/$fmt-escalation-summary.txt")" "absent"
  sid="w-$skill-2"
  wrap "$skill" "$sid" 2
  check_passthrough "$sid" 2
  raw="$P/$sid-${seg}codex-round-4-raw.md"
  assert_eq "$(has "$raw" "STUB-BODY-3275 rc=2")" "yes"
  assert_eq "$(first_line "$(ctl "$sid")/$fmt-escalation-summary.txt")" "SUMMARY-STUB-3275"
  assert_eq "$(has "$TMP/log-$sid.summarize" "--raw $raw")" "yes"
  assert_eq "$(first_line "$(ctl "$sid")/$fmt-finalize-check.txt")" "ok"
  sid="w-$skill-fb"
  wrap "$skill" "$sid" 2 0 --fallback-brief
  check_passthrough "$sid" 2
  assert_eq "$(raws "$sid")" "0"
  assert_eq "$(first_line "$(ctl "$sid")/$fmt-escalation-summary.txt")" "absent"
  assert_eq "$(first_line "$TMP/log-$sid.summarize")" "absent"
  assert_eq "$(first_line "$TMP/log-$sid.finalize")" "absent"
}

case_begin "post-round-wired-make-outline-plan" "skills/make-outline-plan/scripts/run-codex-review-loop.sh"
check_wired make-outline-plan outline-plan outline-
case_end

case_begin "post-round-wired-make-detail-plan" "skills/make-detail-plan/scripts/run-codex-review-loop.sh"
check_wired make-detail-plan detail-plan ""
case_end

case_begin "post-round-wired-review-tests" "skills/review-tests/scripts/run-codex-review-loop.sh"
check_wired review-tests test-review test-review-
case_end

case_begin "post-round-wired-review-plan-security" "skills/review-plan-security/scripts/run-codex-review-loop.sh"
check_wired review-plan-security security-plan security-plan-
case_end

case_begin "post-round-wired-review-code-security" "skills/review-code-security/scripts/run-codex-review-loop.sh"
check_wired review-code-security security-code security-code-
case_end

# check_cap <skill> <format> <full|short> [check want] — a used-up round cap runs no round: the earlier
# summary stays, and the seeded <check> (default ok) ends as <want> (default round-cap).
check_cap() {
  local skill="$1" fmt="$2" sid="cap-$1-$3"
  seed "$sid" "$fmt" "${4:-ok}"
  STUB_CAP="$3" wrap "$skill" "$sid" 2
  check_passthrough "$sid" 2
  assert_eq "$(tr -d '\r' < "$(ctl "$sid")/$fmt-finalize-check.txt")" "$(printf '%b' "${5:-round-cap}")"
  assert_eq "$(raws "$sid")" "0"
  assert_eq "$(first_line "$(ctl "$sid")/$fmt-escalation-summary.txt")" "STALE"
  assert_eq "$(first_line "$TMP/log-$sid.summarize")" "absent"
  assert_eq "$(first_line "$TMP/log-$sid.finalize")" "absent"
}

# One wrapper per call shape (planner, review-tests, review-code-security); check_wired covers all five.
case_begin "round-cap-recorded-not-finished-round" "bin/lib/codex-review-loop/post-round.sh"
check_cap make-outline-plan outline-plan full
check_cap review-code-security security-code full
case_end

case_begin "round-cap-short-emitter-detected" "bin/lib/codex-review-loop/post-round.sh"
check_cap review-tests test-review short
case_end

case_begin "round-cap-keeps-failed-check" "bin/lib/codex-review-loop/post-round.sh"
check_cap make-detail-plan detail-plan full 'failed\nEARLIER-ERR' 'failed\nEARLIER-ERR'
case_end

case_begin "approved-round-clears-results-before-round-cap" "bin/lib/codex-review-loop/post-round.sh"
seed ap-cap outline-plan failed
wrap make-outline-plan ap-cap 0
assert_eq "$(first_line "$(ctl ap-cap)/outline-plan-escalation-summary.txt")" "absent"
assert_eq "$(first_line "$(ctl ap-cap)/outline-plan-finalize-check.txt")" "absent"
STUB_CAP=full wrap make-outline-plan ap-cap 2
assert_eq "$(first_line "$(ctl ap-cap)/outline-plan-finalize-check.txt")" "round-cap"
assert_eq "$(first_line "$(ctl ap-cap)/outline-plan-escalation-summary.txt")" "absent"
case_end

case_begin "round-cap-line-not-a-cap" "bin/lib/codex-review-loop/post-round.sh"
STUB_CAP=full wrap make-outline-plan nocap-1 1
check_passthrough nocap-1 1
assert_eq "$(raws nocap-1)" "1"
assert_eq "$(first_line "$(ctl nocap-1)/outline-plan-finalize-check.txt")" "absent"
case_end

# The previous round left round-cap; this one is ordinary and only quotes the cap text mid-line.
case_begin "stale-round-cap-replaced-by-ordinary-round" "bin/lib/codex-review-loop/post-round.sh"
seed cap-stale outline-plan round-cap
STUB_CAP=midline wrap make-outline-plan cap-stale 2
check_passthrough cap-stale 2
assert_eq "$(first_line "$(ctl cap-stale)/outline-plan-finalize-check.txt")" "ok"
assert_eq "$(first_line "$(ctl cap-stale)/outline-plan-escalation-summary.txt")" "SUMMARY-STUB-3275"
assert_eq "$(raws cap-stale)" "1"
case_end

printf '\n=== Results: %s passed, %s failed, %s skipped ===\n' "$PASS" "$FAIL" "$SKIP"
[ "$FAIL" -eq 0 ]
