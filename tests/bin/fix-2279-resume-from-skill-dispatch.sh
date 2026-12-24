#!/usr/bin/env bash
# fix-2279-resume-from-skill-dispatch.sh — S1-S12.
# Tests: bin/resume-session-detect, bin/lib/resume-session/session-upstream-view.js, hooks/workflow-state/inheritance/adopt.js, hooks/postuse-step-in-flight-mark.js
# Tags: resume-session, adoption, skill-dispatch, wi-10-lookahead, regression-2279, scope:issue-specific, pwsh-not-required, TL2, test-lang-exception:e2e

# The whole #2279 sentence, with the real hook and the real CLI over real files:
# a fresh session runs `/resume-session --from <sid>`; Claude Code fires
# PostToolUse for the Skill call that started it; the lookahead marks `research`
# in_progress; and the adoption the user asked for is then refused because the
# downstream "has already recorded workflow steps". The downstream's only recorded step is
# the one the resume itself caused. S3 runs the same adoption WITHOUT the
# dispatch, so S6/S7's refusal cannot be blamed on the fixture.

set -u

# TL3 gap (what this test does NOT catch):
# - Whether the stdin payload a real `claude -p` Skill dispatch delivers matches
#   the synthetic one dispatch_skill() composes (host-contract drift).
# - Whether PostToolUse actually registers and fires for the Skill matcher in
#   the real settings.json-driven host, rather than only when invoked directly.
# Both are closed by tests/hooks/TL3-hook-skill-dispatch-payload.sh (RUN_TL3-gated).
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: hook-registration.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    N="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    N="$SCRIPT_CHECKOUT_ROOT"
fi
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
SIO="$N/hooks/workflow-state/state-io.js"
LIFECYCLE="$N/hooks/workflow-state/lifecycle.js"
CLI="$SCRIPT_CHECKOUT_ROOT/bin/resume-session-detect"
AUTOMARK="$SCRIPT_CHECKOUT_ROOT/hooks/postuse-step-in-flight-mark.js"

unset CLAUDE_CODE_SESSION_ID
export CLAUDE_TRANSCRIPT_BASE_DIR=""

PASS=0; FAIL=0; SKIP=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1"; SKIP=$((SKIP + 1)); }

np() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

UPSTREAM=upstream2279
DOWNSTREAM=downstream2279

# build_fixture — a throwaway repo plus a fresh store, and the two sessions the
# scenario needs. Both sessions' state files are written from INSIDE the repo so
# their recorded cwd/branch match; the context gate is not what is under test.
build_fixture() {
    TMP="$(mktemp -d 2>/dev/null || mktemp -d -t 'fix2279from')"
    STORE="$TMP/store"; REPO="$TMP/repo"
    mkdir -p "$STORE" "$REPO"
    STORE_N="$(np "$STORE")"
    git -C "$REPO" init -q >/dev/null 2>&1
    git -C "$REPO" config core.hooksPath /dev/null >/dev/null 2>&1
    git -C "$REPO" config user.email t@example.com >/dev/null 2>&1
    git -C "$REPO" config user.name t >/dev/null 2>&1
    seed_upstream
    seed_downstream_shell
    : > "$STORE/$UPSTREAM-intent.md"
}

# in_repo <sid> <node-body> — a node one-liner run from the repo with the
# fixture store pinned, so every write lands in the fixture (fixture-isolation).
in_repo() {
    ( cd "$REPO" && WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" \
        AGENTS_MAIN_ROOT="$N" SID="$1" "$RWT" 25 node -e "$2" ) 2>/dev/null
}

# The upstream: a session that genuinely got as far as `research`. Not all-pending
# (adoption refuses that upstream outright) and not user-verified (a closed
# session is not resumable either).
seed_upstream() {
    in_repo "$UPSTREAM" "
const io = require('$N/tests/lib/gated-state-io');
io.markStep(process.env.SID, 'workflow_init', 'complete');
io.markStep(process.env.SID, 'clarify_intent', 'complete');
io.markStep(process.env.SID, 'research', 'in_progress');" >/dev/null
}

# The downstream: the untouched shell a crash-resume lands in. Written explicitly so
# the scenario holds whichever way the fix goes — if the fix stops the Skill
# dispatch from creating the state file, there must still be a downstream to adopt
# INTO, and that is this file, not the lookahead's side effect.
seed_downstream_shell() {
    in_repo "$DOWNSTREAM" "require('$SIO').markStep(process.env.SID, 'research', 'pending');" >/dev/null
}

# dispatch_skill <sid> <skill> — the REAL PostToolUse hook with the payload
# Claude Code sends for a Skill call.
dispatch_skill() {
    HOOK_OUT=$( ( cd "$REPO" && SID="$1" SK="$2" "$RWT" 15 node -e "
process.stdout.write(JSON.stringify({ tool_name: 'Skill', session_id: process.env.SID,
  agent_id: '', transcript_path: '', tool_input: { skill: process.env.SK, description: 'x' } }));" \
        | WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" AGENTS_MAIN_ROOT="$N" \
          "$RWT" 25 node "$(np "$AUTOMARK")" ) 2>/dev/null )
    HOOK_RC=$?
}

# run_from <upstream> — the user-facing command, exactly as /resume-session runs it.
run_from() {
    FROM_OUT=$( ( cd "$REPO" && WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" \
        CLAUDE_CODE_SESSION_ID="$DOWNSTREAM" "$RWT" 30 node "$CLI" --from "$1" ) 2>/dev/null )
    FROM_RC=$?
}

# from_field <json-path-expression> — one field out of the view above.
from_field() {
    printf '%s' "$FROM_OUT" | "$RWT" 15 node -e "
let b = '';
process.stdin.on('data', (c) => { b += c; });
process.stdin.on('end', () => {
  let d = null;
  try { d = JSON.parse(b); } catch (e) { process.stdout.write('<unparseable>'); return; }
  const r = (d && d.inherit_result) || {};
  process.stdout.write(String($1));
});" 2>/dev/null
}

steps_of() {
    WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" SID="$1" "$RWT" 15 node -e "
const s = require('$SIO').readState(process.env.SID) || {};
const steps = s.steps || {};
process.stdout.write(Object.keys(steps).sort().map((k) => k + '=' + steps[k].status).join(','));" 2>/dev/null
}

cleanup() { [ -n "${TMP:-}" ] && rm -rf "$TMP" 2>/dev/null; return 0; }

# ---------------------------------------------------------------------------
# S1-S3 — the fixture and the no-dispatch baseline.
# ---------------------------------------------------------------------------
build_fixture

UPSTREAM_STEPS="$(steps_of "$UPSTREAM")"
case "$UPSTREAM_STEPS" in
    *research=in_progress*workflow_init=complete*|*workflow_init=complete*)
        pass "S1: the upstream session records real progress (workflow_init complete, research in flight)" ;;
    *)
        fail "S1: fixture — the upstream recorded '$UPSTREAM_STEPS'" ;;
esac

DOWNSTREAM_STEPS="$(steps_of "$DOWNSTREAM")"
case "$DOWNSTREAM_STEPS" in
    *=complete*|*=in_progress*) fail "S2: fixture — the downstream shell is not untouched: '$DOWNSTREAM_STEPS'" ;;
    "") fail "S2: fixture — the downstream has no readable state file" ;;
    *) pass "S2: the downstream is an untouched shell before anything is dispatched" ;;
esac

run_from "$UPSTREAM"
if [ "$(from_field 'r.ok')" = "true" ] && [ "$FROM_RC" -eq 0 ]; then
    pass "S3: baseline — --from adopts into the untouched downstream (the path works when no dispatch intervenes)"
else
    fail "S3: baseline adoption already fails without any dispatch (rc=$FROM_RC, ok=$(from_field 'r.ok'), error=$(from_field 'r.error')) — S6/S7 below cannot be attributed to #2279"
fi
cleanup

# ---------------------------------------------------------------------------
# S4-S8 — the same adoption, with the resume's own Skill dispatch in front of
# it. Only that one call differs from S3.
# ---------------------------------------------------------------------------
build_fixture
dispatch_skill "$DOWNSTREAM" resume-session

if [ "$HOOK_RC" -eq 0 ]; then
    pass "S4: the PostToolUse hook survives the Skill(resume-session) payload and exits 0"
else
    fail "S4: the PostToolUse hook exited $HOOK_RC on a Skill(resume-session) payload; out='$HOOK_OUT'"
fi

AFTER_DISPATCH="$(steps_of "$DOWNSTREAM")"
LOOKAHEAD_ONLY=$(WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" "$RWT" 15 node -e "
process.stdout.write(String(require('$LIFECYCLE').isLookaheadOnlyInFlight('$DOWNSTREAM', 'research')));" 2>/dev/null)
case "$AFTER_DISPATCH" in
    *research=in_progress*)
        if [ "$LOOKAHEAD_ONLY" = "true" ]; then
            pass "S5: whatever the dispatch recorded is attributable to the lookahead alone, not to work the user did"
        else
            fail "S5: the dispatch left research in_progress but isLookaheadOnlyInFlight says '$LOOKAHEAD_ONLY' — the mark is indistinguishable from real work"
        fi ;;
    *)
        pass "S5: the dispatch recorded no in-flight step at all (the strongest form of the fix)" ;;
esac

run_from "$UPSTREAM"
if [ "$(from_field 'r.ok')" = "true" ]; then
    pass "S6: --from still adopts after /resume-session's own Skill dispatch (the #2279 report)"
else
    fail "S6: --from refused after the resume's own Skill dispatch — attempted=$(from_field 'r.attempted') error='$(from_field 'r.error')'; the downstream's only recorded step is the one the resume itself caused (#2279)"
fi

if [ "$FROM_RC" -eq 0 ]; then
    pass "S7a: --from exits 0 after the dispatch"
else
    fail "S7a: --from exited $FROM_RC after the dispatch"
fi

ADOPTED="$(steps_of "$DOWNSTREAM")"
case "$ADOPTED" in
    *workflow_init=complete*)
        pass "S7b: the downstream's own state file carries the upstream's completed steps after the resume" ;;
    *)
        fail "S7b: the downstream recorded '$ADOPTED' — the upstream's progress never arrived, so the resume was a no-op for the user" ;;
esac

FROM_LIST=$( ( cd "$REPO" && WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" \
    CLAUDE_CODE_SESSION_ID="$DOWNSTREAM" "$RWT" 30 node "$CLI" --list ) 2>/dev/null )
case "$FROM_LIST" in
    *"$UPSTREAM"*)
        pass "S8: --list still offers the upstream to a session that has dispatched the resume skill" ;;
    *)
        fail "S8: --list no longer offers '$UPSTREAM' after the dispatch; got: $FROM_LIST" ;;
esac
cleanup

# ---------------------------------------------------------------------------
# S9-S10 — the SPELLING axis of the same ordering, measured where a dispatch
# CAN mark: a session settled through write_tests, whose current step is the
# allowlisted `review_tests`. The downstream of S4-S8 is a pre-init shell, where the
# D-3 tool narrowing already stops every Skill dispatch — so no spelling could
# fail there. Here the `control` row proves the pipeline still marks, and the
# resume-session spellings must be the only ones that do not.
# ---------------------------------------------------------------------------

# seed_mid_workflow <sid> — settle every step up to write_tests; gated steps get a real
# confirm-sentinel approval first (#1133; reset-sentinel is no longer sanctioned, #2709).
seed_mid_workflow() {
    in_repo "$1" "
const io = require('$N/tests/lib/gated-state-io');
const CA = require('$N/hooks/workflow-state/completion-approval.js');
const PAF = require('$N/tests/lib/plan-approval-fixture.js');
for (const s of ['workflow_init','clarify_intent','research','outline','detail','branching_complete','write_tests']) {
  if (CA.isApprovalGatedStep(s)) PAF.approveLive(process.env.SID, s);
  io.markStep(process.env.SID, s, 'complete');
}" >/dev/null
}

rt_status() {
    WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" SID="$1" "$RWT" 15 node -e "
const s = require('$SIO').readState(process.env.SID) || {};
const e = (s.steps || {}).review_tests;
process.stdout.write((e && e.status) || '<absent>');" 2>/dev/null
}

build_fixture
S9_PROBLEMS=""
while IFS='|' read -r S9_LABEL S9_SKILL S9_WANT; do
    S9_LABEL="$(printf '%s' "$S9_LABEL" | sed 's/[[:space:]]*$//')"
    S9_SKILL="$(printf '%s' "$S9_SKILL" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
    S9_WANT="$(printf '%s' "$S9_WANT" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
    case "$S9_LABEL" in ''|'#'*) continue ;; esac
    S9_SID="spell-$S9_LABEL"
    seed_mid_workflow "$S9_SID"
    if [ "$(rt_status "$S9_SID")" = "in_progress" ]; then
        S9_PROBLEMS="$S9_PROBLEMS [$S9_LABEL: fixture already had review_tests in_progress]"
        continue
    fi
    dispatch_skill "$S9_SID" "$S9_SKILL"
    S9_AFTER="$(rt_status "$S9_SID")"
    [ "$HOOK_RC" -eq 0 ] ||
        S9_PROBLEMS="$S9_PROBLEMS [$S9_LABEL: hook exited $HOOK_RC, want 0]"
    if [ "$S9_WANT" = "marked" ]; then
        [ "$S9_AFTER" = "in_progress" ] ||
            S9_PROBLEMS="$S9_PROBLEMS [$S9_LABEL: review_tests is '$S9_AFTER' — the pipeline no longer marks at all, so the rows above prove nothing]"
    else
        [ "$S9_AFTER" != "in_progress" ] ||
            S9_PROBLEMS="$S9_PROBLEMS [$S9_LABEL: the resume-session dispatch claimed review_tests, which is the #2279 fault under a different spelling]"
    fi
done <<'EOF'
# label       | tool_input.skill        | review_tests after the dispatch
bare          | resume-session          | unchanged
namespaced    | personal:resume-session | unchanged
path          | skills/resume-session   | unchanged
path-and-ns   | a/b:resume-session      | unchanged
mixed-case    | Resume-Session          | unchanged
control       | review-tests            | marked
EOF

if [ -z "$S9_PROBLEMS" ]; then
    pass "S9: every spelling of resume-session leaves review_tests alone while a real skill dispatch on the same fixture still claims it (Skill payload -> hook -> state file, in that order)"
else
    fail "S9: the skill-dispatch pipeline disagrees with the meta-op exclusion;$S9_PROBLEMS"
fi

dispatch_skill "$DOWNSTREAM" personal:resume-session
run_from "$UPSTREAM"
if [ "$(from_field 'r.ok')" = "true" ] && [ "$FROM_RC" -eq 0 ]; then
    pass "S10: --from still adopts after a NAMESPACED resume-session dispatch (S6's ordering is not specific to the bare spelling)"
else
    fail "S10: --from refused after a namespaced resume-session dispatch — rc=$FROM_RC, attempted=$(from_field 'r.attempted'), error='$(from_field 'r.error')'"
fi
cleanup

# ---------------------------------------------------------------------------
# S11 — the REGISTERED hook, not a hard-coded path. S4-S10 spawn the hook by the
# path this file chose, so unregistering it (or narrowing the PostToolUse matcher
# off Skill) keeps them green while the host stops firing it. Matcher and command
# come OUT of settings.json here, and the #2279 sentence is replayed through them.
# Needs no claude -p, so unlike the RUN_TL3 sibling TL3-hook-skill-dispatch-
# payload.sh it can never SKIP into a false green.
# ---------------------------------------------------------------------------

# "MATCH"/"NOMATCH"/"NONE" on line 1, the registered command string on line 2.
read_registration() {
    "$RWT" 15 node -e "
const s = require('$N/settings.json');
const hits = [];
for (const g of ((s.hooks && s.hooks.PostToolUse) || [])) {
  for (const h of (g.hooks || [])) {
    if (typeof h.command === 'string' && h.command.indexOf('postuse-step-in-flight-mark.js') !== -1) {
      hits.push([String(g.matcher || ''), h.command]);
    }
  }
}
const NL = String.fromCharCode(10);
if (hits.length === 0) { process.stdout.write('NONE' + NL); } else {
  const matcher = hits[0][0];
  let verdict = 'NOMATCH';
  try { verdict = new RegExp('^(?:' + matcher + ')\$').test('Skill') ? 'MATCH' : 'NOMATCH'; } catch (e) { verdict = 'NOMATCH'; }
  process.stdout.write(verdict + NL + hits[0][1] + NL);
}" 2>/dev/null
}

# dispatch_via_registration <sid> <skill> — the same Skill payload S4 uses, fed
# to whatever settings.json says Claude Code runs for a Skill dispatch.
dispatch_via_registration() {
    printf '{"tool_name":"Skill","session_id":"%s","agent_id":"","transcript_path":"","tool_input":{"skill":"%s","description":"x"}}' \
        "$1" "$2" > "$TMP/s11-payload.json"
    REG_OUT=$( ( cd "$REPO" && WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" \
        AGENTS_MAIN_ROOT="$N" "$RWT" 25 bash -c "$REG_CMD" < "$TMP/s11-payload.json" ) 2>/dev/null )
    REG_RC=$?
}

build_fixture
REGISTRATION="$(read_registration)"
REG_VERDICT="$(printf '%s' "$REGISTRATION" | head -1)"
REG_CMD="$(printf '%s' "$REGISTRATION" | sed -n '2p')"

if [ "$REG_VERDICT" = "MATCH" ] && [ -n "$REG_CMD" ]; then
    pass "S11a: settings.json still registers the step-in-flight hook on a PostToolUse matcher that a Skill dispatch reaches"
else
    fail "S11a: no PostToolUse registration of postuse-step-in-flight-mark.js matches tool_name 'Skill' (verdict='$REG_VERDICT', command='$REG_CMD') — the real host would never fire the hook #2279 is about"
fi

if [ -n "$REG_CMD" ]; then
    dispatch_via_registration "$DOWNSTREAM" resume-session
    if [ "$REG_RC" -eq 0 ]; then
        pass "S11b: the registered hook command survives the Skill(resume-session) payload and exits 0"
    else
        fail "S11b: the registered hook command exited $REG_RC on a Skill(resume-session) payload; out='$REG_OUT'"
    fi

    run_from "$UPSTREAM"
    S11_STEPS="$(steps_of "$DOWNSTREAM")"
    S11_PROBLEMS=""
    [ "$(from_field 'r.ok')" = "true" ] ||
        S11_PROBLEMS="$S11_PROBLEMS [--from refused: attempted=$(from_field 'r.attempted') error='$(from_field 'r.error')']"
    [ "$FROM_RC" -eq 0 ] || S11_PROBLEMS="$S11_PROBLEMS [--from exited $FROM_RC]"
    case "$S11_STEPS" in
        *workflow_init=complete*) ;;
        *) S11_PROBLEMS="$S11_PROBLEMS [the downstream recorded '$S11_STEPS' — the upstream's progress never arrived]" ;;
    esac
    if [ -z "$S11_PROBLEMS" ]; then
        pass "S11c: after the REGISTERED hook fires for the resume's own Skill dispatch, the real --from CLI still adopts the upstream into the fresh downstream"
    else
        fail "S11c: the registered-hook path breaks the adoption /resume-session --from was invoked for;$S11_PROBLEMS"
    fi
else
    fail "S11b/S11c: not run — no registered hook command to drive (see S11a)"
fi
cleanup

# ---------------------------------------------------------------------------
# S12 — idempotency. /resume-session is re-invocable, and a user who does not see
# the first run land types it again. #2297: while the downstream has recorded nothing of
# its own since the adoption, the second `--from` of the SAME upstream is allowed
# and replaces the downstream with the same copy — it never appends the upstream's event
# stream twice (S12b/S12c). Once the downstream records its own work, the same re-run is
# refused so that work is not overwritten (S12d).
# ---------------------------------------------------------------------------
build_fixture

state_bytes() { cat "$STORE/$1.json" 2>/dev/null; }

event_count() {
    WORKFLOW_STATE_DIR="$STORE_N" WORKFLOW_PLANS_DIR="$STORE_N" SID="$1" "$RWT" 15 node -e "
const s = require('$SIO').readState(process.env.SID) || {};
process.stdout.write(String(((s.events) || []).length));" 2>/dev/null
}

run_from "$UPSTREAM"
if [ "$(from_field 'r.ok')" = "true" ] && [ "$FROM_RC" -eq 0 ]; then
    pass "S12a: the first --from adoption succeeds (the precondition the re-run is measured against)"
else
    fail "S12a: the first --from adoption failed (rc=$FROM_RC, error='$(from_field 'r.error')') — S12b/S12c would prove nothing"
fi

S12_EVENTS_BEFORE="$(event_count "$DOWNSTREAM")"
S12_STEPS_BEFORE="$(steps_of "$DOWNSTREAM")"

run_from "$UPSTREAM"
S12_PROBLEMS=""
[ "$(from_field 'r.attempted')" = "true" ] ||
    S12_PROBLEMS="$S12_PROBLEMS [the re-run never reached the adoption gate: attempted=$(from_field 'r.attempted')]"
[ "$(from_field 'r.ok')" = "true" ] ||
    S12_PROBLEMS="$S12_PROBLEMS [the idempotent re-run was refused: ok=$(from_field 'r.ok') error='$(from_field 'r.error')']"
if [ -z "$S12_PROBLEMS" ]; then
    pass "S12b: re-running the same --from against an downstream that recorded nothing since its adoption is allowed (idempotent re-adopt, #2297)"
else
    fail "S12b: the idempotent --from re-run did not adopt;$S12_PROBLEMS"
fi

S12_STATE_PROBLEMS=""
[ "$(event_count "$DOWNSTREAM")" = "$S12_EVENTS_BEFORE" ] ||
    S12_STATE_PROBLEMS="$S12_STATE_PROBLEMS [event count moved $S12_EVENTS_BEFORE -> $(event_count "$DOWNSTREAM"): the inheritance was appended twice]"
[ "$(steps_of "$DOWNSTREAM")" = "$S12_STEPS_BEFORE" ] ||
    S12_STATE_PROBLEMS="$S12_STATE_PROBLEMS [steps moved '$S12_STEPS_BEFORE' -> '$(steps_of "$DOWNSTREAM")']"
[ "$FROM_RC" -eq 0 ] ||
    S12_STATE_PROBLEMS="$S12_STATE_PROBLEMS [the re-run exited $FROM_RC]"
if [ -z "$S12_STATE_PROBLEMS" ]; then
    pass "S12c: the idempotent re-run replaces the downstream with the same copy — no duplicate inheritance events, no re-stamped steps"
else
    fail "S12c: the idempotent re-run did not reproduce the same downstream;$S12_STATE_PROBLEMS"
fi

# S12d — the downstream now records its own work (research complete); the same re-run is
# refused naming that record, and the downstream stays byte-identical.
in_repo "$DOWNSTREAM" "require('$SIO').markStep(process.env.SID, 'research', 'complete');" >/dev/null
S12D_BYTES_BEFORE="$(state_bytes "$DOWNSTREAM")"
run_from "$UPSTREAM"
S12D_ERROR="$(from_field 'r.error')"
S12D_PROBLEMS=""
[ "$(from_field 'r.ok')" = "false" ] ||
    S12D_PROBLEMS="$S12D_PROBLEMS [the re-run overwrote the downstream's own work: ok=$(from_field 'r.ok')]"
case "$S12D_ERROR" in
    *"recorded its own work"*step_status*) ;;
    *) S12D_PROBLEMS="$S12D_PROBLEMS [refusal message is '$S12D_ERROR', not the retained-record refusal from adopt.js]" ;;
esac
[ "$(state_bytes "$DOWNSTREAM")" = "$S12D_BYTES_BEFORE" ] ||
    S12D_PROBLEMS="$S12D_PROBLEMS [the downstream's state file changed under a refused re-run]"
[ "$FROM_RC" -eq 0 ] ||
    S12D_PROBLEMS="$S12D_PROBLEMS [the re-run exited $FROM_RC; a refused adoption on a KNOWN upstream is not the exit-3 unknown-session verdict]"
if [ -z "$S12D_PROBLEMS" ]; then
    pass "S12d: once the downstream records its own work, the same --from re-run is refused and the downstream stays byte-identical"
else
    fail "S12d: the re-run over the downstream's own work is not the documented refusal;$S12D_PROBLEMS"
fi
cleanup

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
