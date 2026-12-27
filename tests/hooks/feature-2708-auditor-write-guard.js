"use strict";
// tests/hooks/feature-2708-auditor-write-guard.js
// Tests: hooks/block-sweep-issues-auditor-write.js, hooks/bash-guard/readonly-class.js, settings.json
// Tags: scope:issue-specific, TL2, hooks, pretooluse, sweep-issues, subagent-detect, fail-closed, table-driven, pwsh-not-required
// #2708: the sweep-issues-auditor subagent may only read, run its two scripts and Write its result file.
// Every row starts the real hook; the commands in the rows are never executed.

// TL3 gap (what this test does NOT catch), category: hook-registration
// - Claude Code delivering agent_type on the subagent's calls, and the registered hook firing on them

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const T = require("./feature-2708-auditor-write-guard/tables");

const restore = isolate();
const fwd = (p) => p.replace(/\\/g, "/");
const ROOT = fwd(path.resolve(__dirname, "..", ".."));
const NAME = "block-sweep-issues-auditor-write";
const HOOK = path.join(ROOT, "hooks", `${NAME}.js`);
const AUDITOR = "sweep-issues-auditor";
const SID = "2708aaaa-0000-4aaa-8bbb-000000000001";
const OTHER_SID = "2708aaaa-0000-4aaa-8bbb-000000000002";
const OFF_SID = "2708aaaa-0000-4aaa-8bbb-000000000003";
const TREE_OFF_SID = "2708aaaa-0000-4aaa-8bbb-000000000004";
const PLANS = fwd(fs.realpathSync.native(process.env.WORKFLOW_PLANS_DIR));
process.env.WORKFLOW_PLANS_DIR = PLANS;
const TMP = fwd(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2708-auditor-"))));
const FX = { root: ROOT, foreign: `${TMP}/foreign`, plain: `${TMP}/plain`, forged: `${TMP}/forged` };
const WIDTH = Math.max(2, Math.min(8, os.cpus().length));

function gitCommonDir() {
  const r = spawnSync("git", ["-C", ROOT, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `git rev-parse failed: ${r.stderr}`);
  return fwd(r.stdout.trim());
}
let targetMainRoot = "";

before(() => {
  assert.ok(fs.existsSync(HOOK), `hook file is missing: ${HOOK}`);
  const common = gitCommonDir();
  targetMainRoot = path.posix.dirname(common);
  for (const dir of [FX.foreign, FX.plain, FX.forged]) {
    fs.mkdirSync(`${dir}/bin/sweep-issues`, { recursive: true });
    for (const script of [T.EVIDENCE, T.VERIFY]) fs.writeFileSync(`${dir}/${script}`, "#!/usr/bin/env bash\n");
  }
  gitInit(FX.foreign);
  fs.writeFileSync(`${FX.forged}/.git`, `gitdir: ${common}/worktrees/f2708-forged\n`);
  fs.mkdirSync(`${PLANS}/sub`);
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${OFF_SID}.workflow-off`), "");
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${TREE_OFF_SID}.worktree-off`), "");
});
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// runHook(raw, env, cwd) -> { verdict, detail }; verdict is none, block, other or crash. "none" needs
// exit 0 with both streams empty, so a hook that is missing or throws never counts as a pass.
function runHook(raw, env, cwd = TMP) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK], { cwd, env: { ...process.env, ...env }, timeout: 30000 });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.stdin.on("error", () => {});
    child.on("error", (e) => resolve({ verdict: "crash", detail: String(e) }));
    child.on("close", (code, signal) => {
      const detail = `exit=${code} signal=${signal} stdout=${out.slice(0, 200)} stderr=${err.slice(0, 200)}`;
      let verdict = "other";
      if (code !== 0) verdict = "crash";
      else if (out === "") verdict = err === "" ? "none" : "other";
      else {
        try {
          const json = JSON.parse(out);
          if (json.decision === "block" && typeof json.reason === "string" && json.reason !== "") verdict = "block";
        } catch { /* stays "other" */ }
      }
      resolve({ verdict, detail });
    });
    child.stdin.end(raw);
  });
}

// expectAll(want, rows): rows are [label, input, env?, cwd?]; a string input is sent as-is.
async function expectAll(want, rows) {
  assert.ok(rows.length > 0, "empty table");
  const failures = [];
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const [label, input, env, cwd] = rows[next++];
      const r = await runHook(typeof input === "string" ? input : JSON.stringify(input), env, cwd);
      if (r.verdict !== want) failures.push(`${label}: want ${want}, got ${r.verdict} (${r.detail})`);
    }
  };
  await Promise.all(Array.from({ length: WIDTH }, worker));
  assert.deepStrictEqual(failures, []);
}

const call = (tool, toolInput, extra) => ({ session_id: SID, hook_event_name: "PreToolUse", cwd: TMP,
  agent_id: "agent-2708", agent_type: AUDITOR, tool_name: tool, tool_input: toolInput, ...extra });
const bash = (command, extra) => call("Bash", { command }, extra);
const write = (filePath, extra) => call("Write", { file_path: filePath, content: "{}\n" }, extra);
const asBash = (rows, extra) => rows.map(([label, command]) => [label, bash(command, extra)]);
const EDITS = [
  ["Edit", (p) => ({ file_path: p, old_string: "a", new_string: "b" })],
  ["MultiEdit", (p) => ({ file_path: p, edits: [{ old_string: "a", new_string: "b" }] })],
  ["NotebookEdit", (p) => ({ notebook_path: p, new_source: "x" })],
  ["editFiles", (p) => ({ files: [p] })],
];
const RESULT = `${PLANS}/${SID}-sweep-issues-result-1.json`;

caseBegin("A1 the auditor's read-only commands pass", "hooks/block-sweep-issues-auditor-write.js");
test("A1 the auditor's read-only commands pass", () => expectAll("none", asBash(T.readCommands(ROOT))));
caseEnd();

caseBegin("A2 the two scripts of a checkout of this repo pass", "hooks/block-sweep-issues-auditor-write.js");
test("A2 the two scripts of a checkout of this repo pass", () => expectAll("none", asBash(T.scriptCalls(ROOT, targetMainRoot))));
caseEnd();

caseBegin("A3 a Write of the session's own result file passes", "hooks/block-sweep-issues-auditor-write.js");
test("A3 a Write of the session's own result file passes", () =>
  expectAll("none", T.resultWrites(PLANS, SID).map(([label, p]) => [label, write(p)])));
caseEnd();

caseBegin("B1 the auditor's writing commands are blocked", "hooks/block-sweep-issues-auditor-write.js");
test("B1 the auditor's writing commands are blocked", () => expectAll("block", asBash(T.WRITE_COMMANDS)));
caseEnd();

caseBegin("B2 a read with something joined to it is blocked", "hooks/block-sweep-issues-auditor-write.js");
test("B2 a read with something joined to it is blocked", () =>
  expectAll("block", asBash(T.compoundCommands("gh issue view 12 --json title"))));
caseEnd();

caseBegin("B3 a permitted script with something joined to it is blocked", "hooks/block-sweep-issues-auditor-write.js");
test("B3 a permitted script with something joined to it is blocked", () =>
  expectAll("block", asBash(T.compoundCommands(`bash ${ROOT}/${T.EVIDENCE} --issue 12`))));
caseEnd();

caseBegin("B4 look-alikes of the two scripts are blocked", "hooks/block-sweep-issues-auditor-write.js");
test("B4 look-alikes of the two scripts are blocked", () => expectAll("block", asBash(T.refusedScriptCalls(FX)).concat(
  [T.EVIDENCE, `./${T.VERIFY}`].map((p) => [`${p} from the checkout root`, bash(`bash ${p} --issue 12`, { cwd: ROOT }), {}, ROOT]))));
caseEnd();

caseBegin("B5 any other Write target is blocked", "hooks/block-sweep-issues-auditor-write.js");
test("B5 any other Write target is blocked", () => expectAll("block",
  T.refusedWrites({ ...FX, plans: PLANS, sid: SID, otherSid: OTHER_SID }).map(([label, p]) => [label, write(p)]).concat([
    ["no session_id in the input", write(`${PLANS}/-sweep-issues-result-1.json`, { session_id: undefined })],
    ["session_id read as a pattern", write(`${PLANS}/${OTHER_SID}-sweep-issues-result-1.json`, { session_id: ".*" })],
  ])));
caseEnd();

caseBegin("B6 edit tools, PowerShell and Monitor are always blocked", "hooks/block-sweep-issues-auditor-write.js");
test("B6 edit tools, PowerShell and Monitor are always blocked", () => expectAll("block", [
  ...EDITS.map(([tool, make]) => [`${tool} on the result file`, call(tool, make(RESULT))]),
  ["Edit on a source file", call("Edit", EDITS[0][1](`${ROOT}/hooks/x.js`))],
  ["PowerShell read", call("PowerShell", { command: "git log --oneline -5" })],
  ["PowerShell write", call("PowerShell", { command: "Remove-Item x" })],
  ["Monitor read", call("Monitor", { command: "git log --oneline -5", description: "x" })],
  ["Monitor write", call("Monitor", { command: "touch x", description: "x" })],
]));
caseEnd();

caseBegin("C1 the other command tools pass a read", "hooks/block-sweep-issues-auditor-write.js");
test("C1 the other command tools pass a read", () => expectAll("none", [
  ["runInTerminal read", call("runInTerminal", { command: "git log --oneline -5" })],
  ["runCommands, every element a read", call("runCommands", { commands: ["git log --oneline -5", "gh issue view 12 --json title"] })],
]));
caseEnd();

caseBegin("C2 the other command tools block a write in any element", "hooks/block-sweep-issues-auditor-write.js");
test("C2 the other command tools block a write in any element", () => expectAll("block", [
  ["runInTerminal write", call("runInTerminal", { command: "gh issue close 12" })],
  ["runCommands, write last", call("runCommands", { commands: ["git log --oneline -5", "gh issue close 12"] })],
  ["runCommands, write first", call("runCommands", { commands: ["gh issue close 12", "git log --oneline -5"] })],
]));
caseEnd();

// Each kind of refused call, sent by a caller the hook does not cover.
const refusedSample = (extra) => [
  ["gh issue close", bash("gh issue close 12", extra)],
  ["compound", bash("git log --oneline -5 && touch x", extra)],
  ["Write", write(`${ROOT}/tests/hooks/x.sh`, extra)],
  ["PowerShell", call("PowerShell", { command: "Remove-Item x" }, extra)],
  ["missing tool_input", call("Bash", undefined, extra)],
];
caseBegin("D1 the main conversation gets no decision", "hooks/block-sweep-issues-auditor-write.js");
test("D1 the main conversation gets no decision", () => {
  const main = { agent_id: undefined, agent_type: undefined };
  return expectAll("none", [...asBash(T.WRITE_COMMANDS, main), ...refusedSample(main),
    ...EDITS.map(([tool, make]) => [tool, call(tool, make(`${ROOT}/hooks/x.js`), main)]),
    ["Monitor", call("Monitor", { command: "touch x", description: "x" }, main)]]);
});
caseEnd();

caseBegin("D2 any other agent_type gets no decision", "hooks/block-sweep-issues-auditor-write.js");
test("D2 any other agent_type gets no decision", () => expectAll("none", [
  ["agent_id alone", { agent_type: undefined }], ["general-purpose", { agent_type: "general-purpose" }],
  ["a longer name", { agent_type: `${AUDITOR}-2` }], ["empty string", { agent_type: "" }], ["null", { agent_type: null }],
].flatMap(([who, extra]) => refusedSample(extra).map(([label, input]) => [`${who}: ${label}`, input]))));
caseEnd();

caseBegin("E1 WORKFLOW_OFF of the session lifts the guard", "hooks/block-sweep-issues-auditor-write.js");
test("E1 WORKFLOW_OFF of the session lifts the guard", () => expectAll("none", refusedSample({ session_id: OFF_SID })));
caseEnd();

caseBegin("E2 WORKTREE_OFF does not lift the guard", "hooks/block-sweep-issues-auditor-write.js");
test("E2 WORKTREE_OFF does not lift the guard", () => expectAll("block", refusedSample({ session_id: TREE_OFF_SID })));
caseEnd();

caseBegin("F1 input the hook cannot classify is blocked", "hooks/block-sweep-issues-auditor-write.js");
test("F1 input the hook cannot classify is blocked", () => expectAll("block", [
  ["empty stdin", ""], ["broken JSON", "{not json"],
  ["truncated JSON", `{"agent_type":"${AUDITOR}","tool_name":"Bash","tool_input":{"command":`],
  ["empty command", bash("")], ["blank command", bash("  ")], ["command is not a string", bash({ a: 1 })],
  ["Bash without tool_input", call("Bash", undefined)], ["Bash with null tool_input", call("Bash", null)],
  ["runCommands with no command", call("runCommands", { commands: [] })],
  ["Write without tool_input", call("Write", undefined)], ["Write without file_path", call("Write", { content: "x" })],
  ["Write with a numeric file_path", write(12)], ["Edit without tool_input", call("Edit", undefined)],
]));
caseEnd();

// A relative WORKFLOW_PLANS_DIR makes getWorkflowPlansDir() throw while the Write is judged.
caseBegin("F2 an exception during the judgment is blocked", "hooks/block-sweep-issues-auditor-write.js");
test("F2 an exception during the judgment is blocked", () =>
  expectAll("block", [["unusable plans dir", write(RESULT), { WORKFLOW_PLANS_DIR: "relative/plans" }]]));
caseEnd();

// fd 0 is opened write-only, so every read of it fails with EBADF (tests/hooks/stdin-read-failure-policy.sh).
caseBegin("F3 unreadable stdin is blocked as a read error", "hooks/block-sweep-issues-auditor-write.js");
test("F3 unreadable stdin is blocked as a read error", () => {
  const fd = fs.openSync(`${TMP}/fd0-sink.txt`, "w");
  const r = spawnSync(process.execPath, [HOOK], { cwd: TMP, encoding: "utf8", timeout: 30000, stdio: [fd, "pipe", "pipe"] });
  fs.closeSync(fd);
  assert.strictEqual(r.status, 0, r.stderr);
  const json = JSON.parse(r.stdout);
  assert.strictEqual(json.decision, "block");
  assert.match(json.reason, /stdin read-error \(EBADF\)/);
});
caseEnd();

caseBegin("G1 a block is recorded for the supervisor, a pass is not", "hooks/block-sweep-issues-auditor-write.js");
test("G1 a block is recorded for the supervisor, a pass is not", async () => {
  const recorded = (sid) => [PLANS, process.env.WORKFLOW_STATE_DIR].some((dir) => fs.readdirSync(dir, { recursive: true })
    .map((f) => path.join(dir, String(f))).filter((f) => f.includes(sid) && fs.statSync(f).isFile())
    .some((f) => fs.readFileSync(f, "utf8").includes(`hook blocked: ${NAME}`)));
  const passSid = "2708aaaa-0000-4aaa-8bbb-000000000005";
  const blockSid = "2708aaaa-0000-4aaa-8bbb-000000000006";
  await expectAll("none", [["pass", bash("git log --oneline -5", { session_id: passSid })]]);
  await expectAll("block", [["block", bash("gh issue close 12", { session_id: blockSid })]]);
  assert.strictEqual(recorded(blockSid), true, "the block left no supervisor record");
  assert.strictEqual(recorded(passSid), false, "the pass left a supervisor record");
});
caseEnd();

caseBegin("H1 settings.json registers the hook for every tool it must judge", "settings.json");
test("H1 settings.json registers the hook for every tool it must judge", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
  const matchers = settings.hooks.PreToolUse
    .filter((entry) => entry.hooks.some((h) => new RegExp(`hooks/${NAME}\\.js(?=["\\s]|$)`).test(h.command)))
    .map((entry) => entry.matcher);
  const missing = ["Bash", "Write", "Edit", "PowerShell", "Monitor"]
    .filter((tool) => !matchers.some((m) => new RegExp(`^(?:${m})$`).test(tool)));
  assert.deepStrictEqual(missing, [], `registered matchers: ${JSON.stringify(matchers)}`);
});
caseEnd();
