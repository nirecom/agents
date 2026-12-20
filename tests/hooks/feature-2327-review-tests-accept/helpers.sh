# tests/hooks/feature-2327-review-tests-accept/helpers.sh — WARNINGS_ACCEPTED fixtures shared by
# tests/hooks/feature-2327-review-tests-accept-reopened.sh and -accept-terminal.sh (sourced after
# harness_isolate, never run on its own).
# Tests: tests/hooks/feature-2327-review-tests-accept/helpers.sh
# Tags: test-infrastructure, review-tests, warnings-accepted, scope:issue-specific, pwsh-not-required
#
# Both tests were fragments of feature-2327-review-tests-handler-fingerprint.sh until #3267 split
# them out for the test-time HARD limit; these are the helpers they share.

if [ "${BASH_SOURCE[0]}" = "$0" ] || [ -z "${TMPDIR_BASE:-}" ]; then
  echo "helpers.sh is sourced by tests/hooks/feature-2327-review-tests-accept-*.sh after harness_isolate; nothing to run on its own"
  exit 0
fi

# #2529: an ACCEPTED that restores complete crosses the glossary_check boundary.
# shellcheck source=tests/lib/glossary-check-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/glossary-check-record.sh"

SCRIPT_CHECKOUT_ROOT_N="$(np "$SCRIPT_CHECKOUT_ROOT")"
NEXT_STEP_N="$SCRIPT_CHECKOUT_ROOT_N/bin/workflow/next-step"
WFMARK_N="$SCRIPT_CHECKOUT_ROOT_N/hooks/workflow-mark.js"
WFSTATE_N="$SCRIPT_CHECKOUT_ROOT_N/hooks/workflow-state"
EVIDENCE_N="$SCRIPT_CHECKOUT_ROOT_N/hooks/workflow-gate/review-tests-evidence.js"

export WORKFLOW_STATE_DIR="$(np "$WORKFLOW_STATE_DIR")"
export WORKFLOW_PLANS_DIR="$(np "$WORKFLOW_PLANS_DIR")"
unset CLAUDE_PROJECT_DIR
mkdir -p "$TMPDIR_BASE/cfg" "$TMPDIR_BASE/neutral" "$TMPDIR_BASE/p2-nogit"
: > "$TMPDIR_BASE/cfg/.env"
export AGENTS_MAIN_ROOT="$(np "$TMPDIR_BASE/cfg")"
NEUTRAL_N="$(np "$TMPDIR_BASE/neutral")"
P2_NOGIT_N="$(np "$TMPDIR_BASE/p2-nogit")"
export SCRIPT_CHECKOUT_ROOT_N WFMARK_N WFSTATE_N EVIDENCE_N NEUTRAL_N

check() { if [ "$3" = "$2" ]; then pass "$1"; else fail "$1" "expected [$2] got [$3]"; fi; }
check_contains() { if printf '%s' "$3" | grep -qF -- "$2"; then pass "$1"; else fail "$1" "expected [$2] in: $3"; fi; }
check_not_contains() { if printf '%s' "$3" | grep -qF -- "$2"; then fail "$1" "did NOT expect [$2] in: $3"; else pass "$1"; fi; }

# Freshness answers no-tests (fresh) when 0 test files are staged, so every
# fixture stages tests/x.sh plus hooks/impl.js. Since #3143 the scope is the staged
# tests plus the session's detail plan: the seed completes detail and writes its plan at
# the owned path, and a recorded manifest is {v:3, head, files, detail:DETAIL_HASH}.
DETAIL_BODY='# detail fixture'
DETAIL_HASH="$(node -e "process.stdout.write(require('crypto').createHash('sha256').update(process.argv[1] + '\n').digest('hex').slice(0,16))" "$DETAIL_BODY")"
export DETAIL_BODY

rr_repo() {
  harness_git_init "$1"
  git -C "$1" config user.email t@example.com
  git -C "$1" config user.name T
  printf 'seed\n' > "$1/README.md"
  git -C "$1" add README.md
  git -C "$1" commit -qm init
} >/dev/null 2>&1
rr_linked() { git -C "$1" worktree add -q -b "$3" "$2" >/dev/null 2>&1; }
rr_stage() {
  mkdir -p "$(dirname "$1/$2")"
  printf '%s\n' "$3" > "$1/$2"
  git -C "$1" add -- "$2" >/dev/null 2>&1
}
rr_oid() { git -C "$1" rev-parse ":$2" 2>/dev/null; }

IFS= read -r -d '' SEED_JS <<'JS'
const fs = require("fs"), path = require("path");
const [sid, rt, wcStatus, wt] = process.argv.slice(1);
const steps = {};
for (const s of ["workflow_init","clarify_intent","research","outline","detail","branching_complete","write_tests"]) steps[s] = {status:"complete"};
steps.review_tests = JSON.parse(rt);
steps.write_code = {status: wcStatus || "pending"};
for (const s of ["run_tests","review_security","docs","review_docs","user_verification","cleanup","pre_final_report_gate","final_report"]) steps[s] = {status:"pending"};
const st = {version:1, session_id:sid, steps, closes_issues:[2482]};
if (wt) st.session_worktree = wt;
fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, sid + ".json"), JSON.stringify(st));
fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, sid + "-detail.md"), process.env.DETAIL_BODY + "\n");
JS

IFS= read -r -d '' SEND_JS <<'JS'
const { spawnSync } = require("child_process");
const payload = JSON.stringify({ session_id: process.env.SID, tool_name: "Bash", tool_input: { command: process.env.CMD }, cwd: process.env.CWDP });
const env = Object.assign({}, process.env);
delete env.CLAUDE_PROJECT_DIR;
const r = spawnSync("node", [process.env.WFMARK_N], { input: payload, encoding: "utf8", timeout: 30000, env, cwd: process.env.RUNCWD || process.env.NEUTRAL_N });
process.stdout.write((r.stdout || "") + (r.stderr || ""));
JS

IFS= read -r -d '' SV_JS <<'JS'
try {
  const s = require(process.env.WFSTATE_N).readState(process.argv[1]);
  const rt = ((s && s.steps) || {}).review_tests || {};
  const files = (rt.review_scope_manifest && rt.review_scope_manifest.files) || {};
  const v = {
    status: rt.status || "none",
    reopen: rt.reopen_reason || "none",
    summary: rt.warnings_summary ? "present" : "gone",
    reason: rt.warnings_accepted_reason || "none",
    manifest: rt.review_scope_manifest ? "present" : "absent",
    tests: files["tests/x.sh"] || "none"
  };
  process.stdout.write(String(v[process.argv[2]]));
} catch (e) { process.stdout.write("VIEW_ERROR:" + e.message); }
JS

IFS= read -r -d '' FRESH_JS <<'JS'
try {
  const ev = require(process.env.EVIDENCE_N);
  const s = require(process.env.WFSTATE_N).readState(process.argv[1]);
  const f = ev.evaluateReviewScopeFreshness(s.steps.review_tests, ev.computeReviewScopeFingerprint(process.argv[2], { sessionId: process.argv[1] }));
  process.stdout.write(f.fresh + ":" + f.reason);
} catch (e) { process.stdout.write("FRESH_ERROR:" + e.message); }
JS

seed_state() { run_with_timeout 60 node -e "$SEED_JS" "$1" "$2" "${3:-pending}" "${4:-}"; }
send_cmd() { SID="$1" CWDP="$2" CMD="$3" RUNCWD="" run_with_timeout 60 node -e "$SEND_JS"; }
# #2529: an ACCEPTED that restores complete crosses the glossary_check boundary. With no linked
# session worktree in the state, the boundary resolves the hook's cwd git root, so these sends
# run the hook inside <repo> after seeding the record: send_cmd_glossary <sid> <repo-n> <cmd>.
send_cmd_glossary() {
  glossary_check_record "$1" "$2" tests
  SID="$1" CWDP="$2" CMD="$3" RUNCWD="$2" run_with_timeout 60 node -e "$SEND_JS"
}
sv() { run_with_timeout 60 node -e "$SV_JS" "$1" "$2"; }
fresh() { run_with_timeout 60 node -e "$FRESH_JS" "$1" "$2"; }
# #3262: the user approves the accept sentinel in its permissions.ask prompt; the reason is
# `step=review_tests kind=review-tests-warnings <text>`. accept_cmd <sid> prints that sentinel
# (tests/lib/accept-sentinel-fixture.js, text $REASON); free_cmd <text> is a reason without step=/kind=;
# used_count <sid> counts over-limit marks (only a held step's accept leaves one).
REASON="user accepts remaining gaps"
ACCEPT_FIXTURE_N="$SCRIPT_CHECKOUT_ROOT_N/tests/lib/accept-sentinel-fixture.js"
accept_cmd() {
  local r
  r="$(run_with_timeout 60 node "$ACCEPT_FIXTURE_N" --step review_tests --kind review-tests-warnings --text "$REASON" | tr -d '\r\n')"
  printf 'echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: %s>>"' "$r"
}
free_cmd() { printf 'echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: %s>>"' "$1"; }
used_count() {
  run_with_timeout 60 node -e 'const p=require("path").join(process.env.WORKFLOW_STATE_DIR,process.argv[1]+".json");const s=JSON.parse(require("fs").readFileSync(p,"utf8"));process.stdout.write(String((s.events||[]).filter((e)=>e.over_limit===true&&e.step==="review_tests"&&e.kind!=="accept_answer").length))' "$1"
}
# events_snapshot <sid> prints "<count>|<events JSON>"; events_count <sid> the count alone;
# rt_snapshot <sid> the review_tests entry JSON (raw state file, no reducer in between).
IFS= read -r -d '' RAW_JS <<'JS'
const s = JSON.parse(require("fs").readFileSync(require("path").join(process.env.WORKFLOW_STATE_DIR, process.argv[1] + ".json"), "utf8"));
const ev = s.events || [];
const out = { snap: ev.length + "|" + JSON.stringify(ev), count: String(ev.length), rt: JSON.stringify((s.steps || {}).review_tests || null) };
process.stdout.write(out[process.argv[2]]);
JS
events_snapshot() { run_with_timeout 60 node -e "$RAW_JS" "$1" snap; }
events_count() { run_with_timeout 60 node -e "$RAW_JS" "$1" count; }
rt_snapshot() { run_with_timeout 60 node -e "$RAW_JS" "$1" rt; }
WC_CMD='echo "<<WORKFLOW_MARK_STEP_write_code_complete>>"'
# The seed format is tests/lib/review-scope-fixture.js's (#3193 D1). OLD_MANIFEST is a stale record that no
# repository backs (its head is the fixture's FIXED_HEAD).
RSF_JS="$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/review-scope-fixture.js")"
OLD_MANIFEST="$(run_with_timeout 30 node "$RSF_JS" seed '{"tests/x.sh":"oldoid"}' "$DETAIL_HASH")"

# make_repo <dir>: repo with tests/x.sh and hooks/impl.js staged; sets TESTS_OID and TESTS_HEAD.
make_repo() {
  rr_repo "$1"
  rr_stage "$1" tests/x.sh "echo x"
  rr_stage "$1" hooks/impl.js "impl"
  TESTS_OID="$(rr_oid "$1" tests/x.sh)"
  TESTS_HEAD="$(git -C "$1" rev-parse HEAD 2>/dev/null)"
}
# manifest_json <oid>: the record of tests/x.sh at <oid>, taken at the last make_repo's HEAD.
manifest_json() { run_with_timeout 30 node "$RSF_JS" seed "{\"tests/x.sh\":\"$1\"}" "$DETAIL_HASH" "${TESTS_HEAD:-}"; }
# reopen_via_sentinel <sid> <repo> <extra-rt-fields>: complete with the reviewed manifest,
# then write_code re-stages tests/x.sh and its real completion sentinel reopens review_tests.
reopen_via_sentinel() {
  make_repo "$2"
  seed_state "$1" "{\"status\":\"complete\",\"review_scope_manifest\":$(manifest_json "$TESTS_OID")$3}" pending
  rr_stage "$2" tests/x.sh "echo x-rewritten"
  TESTS_OID="$(rr_oid "$2" tests/x.sh)"
  # The hook runs inside <repo>: since #3145 a write_code completion outside a repo is refused
  # (this-pr findings cannot be checked), which left review_tests complete.
  SID="$1" CWDP="$(np "$2")" CMD="$WC_CMD" RUNCWD="$(np "$2")" run_with_timeout 60 node -e "$SEND_JS" >/dev/null
}
