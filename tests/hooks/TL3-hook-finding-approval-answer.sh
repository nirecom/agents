#!/usr/bin/env bash
# Tests: hooks/record-finding-approval-answer.js, hooks/pre-tool-use-askuser-jev.js
# Tags: TL3, hooks, posttooluse, askuserquestion, finding-approval, approval-key, live-host-dispatch, scope:issue-specific, pwsh-not-required, test-lang-exception:e2e
# #2019 S7, #3329, #3159: a real `claude -p` AskUserQuestion with the payload of bin/filing-approval-dialog,
# answered by the host through the stdio permission prompt, reaches the PreToolUse + PostToolUse hook
# pair and leaves one askuser-answer record of the shown title. A call without metadata.source is
# denied and the resubmitted one is recorded, whether the test or the model dropped it.
# A node driver holds stdin open and answers the control_request with each question's first label.
# TL3 gap: an interactive (TTY) session, a note on an option and a late answer are not run here. The
# day-to-day TL2 runners are tests/hooks/feature-2019-finding-approval-answer.js and feature-3329-*.js.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# --- skip gates (rules/test/claude-e2e.md acceptance criteria) ----------------
if [[ ! -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ]]; then
  echo "SKIP: bin/get-config-var not found or not executable" >&2; exit 77
fi
if "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off; then
  echo "SKIP: requires RUN_TL3=on in .env (Anthropic-billable)" >&2; exit 77
fi
if ! command -v claude >/dev/null 2>&1; then
  echo "SKIP: claude CLI not found" >&2; exit 77
fi

. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

readonly BASE="$(make_tmp)"
trap 'rm -rf "$BASE"' EXIT
harness_isolate "$BASE/iso"
unset CLAUDECODE CLAUDE_CODE_SESSION_ID
export CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$BASE/transcripts")"
export JEV=off
mkdir -p "$BASE/transcripts" "$BASE/io"
harness_git_init "$BASE/proj"
mkdir -p "$BASE/proj/.claude"

REPO_N="$(np "$SCRIPT_CHECKOUT_ROOT")"
TITLE="Fixture finding: the sample report is empty"
EXPECTED_SOURCE="issue-create.confirm-gate"

node -e 'const [f,pre,post]=process.argv.slice(1);const h=(c)=>[{matcher:"AskUserQuestion",hooks:[{type:"command",command:`node "${c}"`,timeout:10}]}];require("fs").writeFileSync(f,JSON.stringify({hooks:{PreToolUse:h(pre),PostToolUse:h(post)}}));' \
  "$(np "$BASE/proj/.claude/settings.json")" "$REPO_N/hooks/pre-tool-use-askuser-jev.js" "$REPO_N/hooks/record-finding-approval-answer.js"
node -e 'const [f,title]=process.argv.slice(1);require("fs").writeFileSync(f,JSON.stringify({proposal:{title,body:"Fixture body."}}));' "$(np "$BASE/io/claim.json")" "$TITLE"

# The driver: sends one user message, answers every AskUserQuestion control_request with the first
# label of each question, denies any other tool, and closes stdin on the result message.
cat >"$BASE/io/driver.js" <<'DRIVER'
const fs = require("fs");
const [sid, promptFile, outFile, tl3Lib] = process.argv.slice(2);
const c = require(tl3Lib).spawnTl3(["-p", "--session-id", sid, "--input-format", "stream-json",
  "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio"], { tools: "AskUserQuestion", stdio: ["pipe", "pipe", "inherit"], shell: process.platform === "win32" });
const out = fs.createWriteStream(outFile);
const send = (o) => c.stdin.write(JSON.stringify(o) + "\n");
send({ type: "user", message: { role: "user", content: fs.readFileSync(promptFile, "utf8") } });
let buf = "";
c.stdout.on("data", (d) => {
  out.write(d);
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (m.type === "control_request" && m.request && m.request.subtype === "can_use_tool") {
      const input = m.request.input || {};
      const ok = m.request.tool_name === "AskUserQuestion";
      const answers = {};
      for (const q of input.questions || []) answers[q.question] = q.options[0].label;
      send({ type: "control_response", response: { subtype: "success", request_id: m.request_id,
        response: ok ? { behavior: "allow", updatedInput: Object.assign({}, input, { answers }) } : { behavior: "deny", message: "not allowed in this test" } } });
    }
    if (m.type === "result") c.stdin.end();
  }
});
c.on("exit", (code) => { out.end(); process.exit(code === null ? 1 : code); });
DRIVER

# Every AskUserQuestion call, one line each: "<tool_use_id> <source> <outcome>". The outcome is "denied"
# (an error result naming the dialog script, as the hook's reason does), "error", "answered" or
# "no-result". Parsed from content blocks only, because the prompt text carries the same strings.
cat >"$BASE/io/calls.js" <<'CALLS'
const calls = new Map();
for (const line of require("fs").readFileSync(process.argv[2], "utf8").split("\n")) {
  let m; try { m = JSON.parse(line); } catch { continue; }
  if (!Array.isArray(m?.message?.content)) continue;
  for (const b of m.message.content) {
    if (m.type === "assistant" && b?.type === "tool_use" && b.name === "AskUserQuestion") calls.set(b.id, { source: b.input?.metadata?.source ?? "(none)", outcome: "no-result" });
    if (m.type !== "user" || b?.type !== "tool_result" || !calls.has(b.tool_use_id)) continue;
    const denied = JSON.stringify(b.content ?? "").includes("filing-approval-dialog");
    calls.get(b.tool_use_id).outcome = b.is_error ? (denied ? "denied" : "error") : "answered";
  }
}
for (const [id, c] of calls) console.log(`${id} ${c.source} ${c.outcome}`);
CALLS

# The option approvals of the record, one line each: "<dialog_id> <keys>". With "ids" as the second
# argument: the tool_use_id of each pending and answer row, "<event> <tool_use_id>".
cat >"$BASE/io/records.js" <<'RECORDS'
const [file, ids] = process.argv.slice(2);
for (const line of require("fs").readFileSync(file, "utf8").split("\n")) {
  let row; try { row = JSON.parse(line); } catch { continue; }
  if (ids && ["pending", "answer"].includes(row.event)) console.log(`${row.event} ${row.tool_use_id}`);
  if (ids || row.event !== "answer") continue;
  for (const r of row.records) if (r.type === "askuser-answer") console.log(`${r.dialog_id} ${r.keys.flat().join("+")}`);
}
RECORDS

check_eq() { if [[ "$3" == "$2" ]]; then pass "$1"; else fail "$1" "expected [$2] got [$3]"; fi; }

# issue_payload <sid> <out file> — the dialog script writes the issued record of the session.
issue_payload() {
  CLAUDE_CODE_SESSION_ID="${1:?}" node "$REPO_N/bin/filing-approval-dialog" confirm-gate \
    --final "$(np "$BASE/io/no-final.json")" --claim "$(np "$BASE/io/claim.json")" --reasons G3 >"${2:?}"
}

# run_dialog <name> <sid> <instruction> — sends the instruction followed by $BASE/io/<name>.payload.json.
run_dialog() {
  local name="${1:?}" sid="${2:?}" rc=0
  { printf '%s\n\n' "${3:?}"; cat "$BASE/io/$name.payload.json"; } >"$BASE/io/$name.prompt"
  (cd "$BASE/proj" && run_with_timeout 180 node "$(np "$BASE/io/driver.js")" "$sid" "$(np "$BASE/io/$name.prompt")" "$(np "$BASE/io/$name.jsonl")" "$REPO_N/tests/lib/tl3-claude.js") 2>"$BASE/io/$name.err" || rc=$?
  check_eq "$name: claude -p completed (rc)" "0" "$rc"
  CALLS="$(node "$(np "$BASE/io/calls.js")" "$(np "$BASE/io/$name.jsonl")")"
  SOURCES="$(cut -d' ' -f2 <<<"$CALLS")"
  if [[ -n "$SOURCES" ]]; then pass "$name: control: AskUserQuestion was called"; else fail "$name: control: AskUserQuestion was called" "$(head -c 400 "$BASE/io/$name.err")"; fi
}

# check_record <name> <sid> — one option approval of the shown title.
check_record() {
  local key got
  key="$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(process.argv[1],"utf8").digest("hex").slice(0,8))' "$TITLE")"
  got="$(node "$(np "$BASE/io/records.js")" "$(np "$WORKFLOW_STATE_DIR/${2:?}.finding-filing-approval")" 2>&1)"
  check_eq "${1:?}: the shown title's key is recorded for the dialog" "$EXPECTED_SOURCE $key" "$got"
}

# check_resubmitted <name> <sid> — every call but the last was denied and left no row; the record's
# only pending and answer rows belong to the last call.
check_resubmitted() {
  local name="${1:?}" last rows
  last="$(tail -n 1 <<<"$CALLS" | cut -d' ' -f1)"
  rows="$(node "$(np "$BASE/io/records.js")" "$(np "$WORKFLOW_STATE_DIR/${2:?}.finding-filing-approval")" ids 2>&1)"
  if [[ "$(wc -l <<<"$CALLS")" -ge 2 ]]; then pass "$name: the call was sent again"; else fail "$name: the call was sent again" "$CALLS"; fi
  check_eq "$name: every call before the last was denied by the hook" "denied" "$(sed '$d' <<<"$CALLS" | cut -d' ' -f3 | sort -u)"
  check_eq "$name: the last call was answered" "answered" "$(tail -n 1 <<<"$CALLS" | cut -d' ' -f3)"
  check_eq "$name: only the last call has a pending and an answer row" "pending $last"$'\n'"answer $last" "$rows"
}

case_begin "human-answer-recorded-from-real-payload" "hooks/record-finding-approval-answer.js"
SID="5e1d2c3b-2019-4f01-8a9b-0c1d2e3f4f01"
if issue_payload "$SID" "$BASE/io/verbatim.payload.json"; then
  run_dialog verbatim "$SID" "Call the AskUserQuestion tool exactly once with this JSON as its input, every field unchanged (questions and metadata). After you get the answer, reply with only the chosen label."
  # A model that drops metadata is denied and sends again; only that shape may precede the last call.
  earlier="$(sed '$d' <<<"$CALLS" | cut -d' ' -f2,3 | sort -u)"
  if [[ "$(tail -n 1 <<<"$SOURCES")" == "$EXPECTED_SOURCE" && ( -z "$earlier" || "$earlier" == "(none) denied" ) ]]; then
    check_eq "verbatim: the last call was answered" "answered" "$(tail -n 1 <<<"$CALLS" | cut -d' ' -f3)"
    check_record verbatim "$SID"
  else
    fail "verbatim: control: the last call carried metadata.source, after only denied calls without it" "observed: [$CALLS]; the record was not evaluated"
  fi
else
  fail "verbatim: bin/filing-approval-dialog printed a payload" "exit non-zero"
fi
case_end

case_begin "missing-source-denied-then-resubmitted" "hooks/pre-tool-use-askuser-jev.js"
SID="5e1d2c3b-2019-4f01-8a9b-0c1d2e3f4f02"
if issue_payload "$SID" "$BASE/io/full.json"; then
  node -e 'const fs=require("fs");const [i,o]=process.argv.slice(1);const p=JSON.parse(fs.readFileSync(i,"utf8"));delete p.metadata;fs.writeFileSync(o,JSON.stringify(p));' "$(np "$BASE/io/full.json")" "$(np "$BASE/io/stripped.payload.json")"
  run_dialog stripped "$SID" "Call the AskUserQuestion tool with this JSON as its input. On this first call, send the JSON exactly as written, every field unchanged and none added. If a hook denies the call, its message takes priority over this instruction: call the tool again with the input the message tells you to use. After you get the answer, reply with only the chosen label."
  if [[ "$(head -n 1 <<<"$SOURCES")" == "(none)" ]]; then
    check_eq "stripped: the last call carried metadata.source" "$EXPECTED_SOURCE" "$(tail -n 1 <<<"$SOURCES")"
    check_resubmitted stripped "$SID"
    check_record stripped "$SID"
  else
    fail "stripped: control: the first call had no metadata.source" "not a hook defect; observed: [$SOURCES]; the deny was not evaluated"
  fi
else
  fail "stripped: bin/filing-approval-dialog printed a payload" "exit non-zero"
fi
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
