"use strict";
// Tests: hooks/enforce-issue-create.js, hooks/enforce-issue-create/classify.js, hooks/enforce-issue-create/message.js
// Tags: TL2, hook, issue-create, enforce, pretooluse, subprocess, scope:issue-specific
// #2831 / #2295: the PreToolUse hook that refuses every issue filing outside /issue-create.
// Each row spawns the real hook (exit 2 + stderr = block, exit 0 = pass). The dispatch rows use
// final artifacts under the pinned WORKFLOW_STATE_DIR; a claim file is written directly to
// stand for an active / spent claim.
// Assumed (the detail plan's enforce-issue-create section leaves it open): a dispatch/bulk path the suffix check rejects
// (temp dir, `..`) is refused, and run-bulk-dispatch takes `<manifest> <n> --final-artifact <p>`.
// TL3 gap: registration in settings.json and a real Claude Code Bash call reaching the hook are
//   covered by tests/hooks/TL3-hook-enforce-issue-create.js; this file drives the hook directly.

const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const ROOT = path.resolve(__dirname, "..", "..");
const HOOK = path.join(ROOT, "hooks", "enforce-issue-create.js");
const FWD = (p) => p.replace(/\\/g, "/");
const D = FWD(path.join(ROOT, "bin", "github-issues", "issue-create-dispatch.sh"));
const B = FWD(path.join(ROOT, "skills", "issue-create", "scripts", "run-bulk-dispatch.sh"));
const C = FWD(path.join(ROOT, "bin", "github-issues", "issue-create.sh"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2831-eic-"));
for (const d of ["cfg", "transcripts", "cwd"]) fs.mkdirSync(path.join(TMP, d));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const SID = "f2831-eic";
const SID_OFF = "f2831-eic-off";
const STATE = process.env.WORKFLOW_STATE_DIR;
fs.writeFileSync(path.join(STATE, `${SID_OFF}.workflow-off`), '{"set_at":"2026-01-01T00:00:00.000Z"}\n');

let seq = 0;
function art(status, repo) {
  const p = path.join(TMP, `final-${++seq}.json`);
  const a = { schema_version: 3, verdict: "none", target: null, children: [], related: [], reason: `fx ${seq}`, candidates: [] };
  if (repo !== null) a.target_repo = repo || "example-owner/example-repo";
  if (status !== null) a.review = { status: status || "upheld" };
  fs.writeFileSync(p, JSON.stringify(a, null, 2) + "\n");
  return FWD(p);
}
function claimFile(p, state) {
  const sha = crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  const dir = path.join(STATE, "issue-create-claims");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sha}.json`), JSON.stringify({ state, pid: 1, at: "2026-01-01T00:00:00.000Z" }));
  return p;
}
const GOOD = art();
const GOOD_B = art();
const SPENT = claimFile(art(), "spent");
const ACTIVE = claimFile(art(), "active");
const SKIPPED = art("skipped");
const INVALID = art("invalid");
const NOREVIEW = art(null);
const NOREPO = art("upheld", null);

function env(extra) {
  const e = { ...process.env, AGENTS_MAIN_ROOT: FWD(path.join(TMP, "cfg")), CLAUDE_TRANSCRIPT_BASE_DIR: FWD(path.join(TMP, "transcripts")), ...(extra || {}) };
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "GH_REPO", "ISSUE_CREATE_CLAIM", "WORKFLOW_SESSION_ID"]) delete e[k];
  return e;
}
function runHook(stdin, opts) {
  const r = spawnSync(process.execPath, [HOOK], { input: stdin, env: env(), cwd: path.join(TMP, "cwd"), encoding: "utf8", timeout: 30000, ...(opts || {}) });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}
const payload = (command, sid, tool) => JSON.stringify({ session_id: sid || SID, tool_name: tool || "Bash", tool_input: { command } });
function expect(want, command, sid) {
  const r = runHook(payload(command, sid));
  const got = r.rc === 2 ? "block" : r.rc === 0 ? "pass" : `rc=${r.rc}`;
  assert.strictEqual(got, want, `${command}\nstderr: ${r.err.slice(0, 400)}`);
  return r;
}

const MUT = "mutation { createIssue(input: {repositoryId: \"R\", title: \"t\"}) { issue { number } } }";
const BLOCK_RAW = [
  ["gh issue create", "gh issue create -t x -b y"],
  ["gh issue new", "gh issue new -t x -b y"],
  ["gh -R repo issue create", "gh -R example-owner/example-repo issue create -t x -b y"],
  ["glab issue create", "glab issue create -t x -d y"],
  ["non-incident label", "gh issue create -t x -b y --label bug"],
  ["incident text in the title only", "gh issue create -t type:incident -b y"],
];
const PASS_INCIDENT = [
  ["--label type:incident", "gh issue create -t x -b y --label type:incident"],
  ["-l type:incident", "gh issue create -t x -b y -l type:incident"],
  ["--label=type:incident", "gh issue create -t x -b y --label=type:incident"],
  ["comma list", "gh issue create -t x -b y --label bug,type:incident"],
  ["glab incident", "glab issue create -t x -d y --label type:incident"],
];
const BLOCK_API = [
  ["REST implicit POST", "gh api repos/o/r/issues -f title=x"],
  ["REST -X POST", "gh api -X POST repos/o/r/issues -f title=x"],
  ["REST --method POST with $R", "gh api --method POST \"repos/$R/issues\" -f title=x"],
  ["REST variable-only endpoint", "gh api -X POST \"$EP\" -f title=x"],
  ["REST --input", "gh api repos/o/r/issues --input body.json"],
  ["REST import/issues", "gh api -X POST repos/o/r/import/issues --input body.json"],
  ["graphql createIssue literal", `gh api graphql -f query='${MUT}'`],
  ["graphql -F query=@file", "gh api graphql -F query=@q.graphql"],
  ["graphql --input", "gh api graphql --input q.json"],
  ["graphql query=\"$Q\"", "gh api graphql -f query=\"$Q\""],
  ["glab api projects/<id>/issues POST", "glab api -X POST projects/123/issues -f title=x"],
];
const PASS_API = [
  ["REST labels[]=type:incident", "gh api repos/o/r/issues -f title=x -f 'labels[]=type:incident'"],
  ["REST comment POST", "gh api repos/o/r/issues/1/comments -f body=x"],
  ["REST list (GET)", "gh api repos/o/r/issues"],
  ["graphql readable query", "gh api graphql -f query='query { viewer { login } }'"],
  ["glab api GET", "glab api projects/123/issues"],
];
const BLOCK_SCRIPT = [
  ["choke point via bash", `bash "${C}" --title x --body y`],
  ["choke point direct exec", `"${C}" --title x --body y`],
  ["choke point with a claim prefix", `ISSUE_CREATE_CLAIM=abc bash "${C}" --title x`],
  ["dispatch without --final-artifact", `bash "${D}" --verdict none --title x`],
  ["dispatch with a $VAR path", `bash "${D}" --verdict none --final-artifact "$ART"`],
  ["dispatch with a ~ path", `bash "${D}" --verdict none --final-artifact ~/final.json`],
  ["dispatch skipped review", `bash "${D}" --verdict none --final-artifact "${SKIPPED}"`],
  ["dispatch invalid review", `bash "${D}" --verdict none --final-artifact "${INVALID}"`],
  ["dispatch no review", `bash "${D}" --verdict none --final-artifact "${NOREVIEW}"`],
  ["dispatch no target_repo", `bash "${D}" --verdict none --final-artifact "${NOREPO}"`],
  ["dispatch missing file", `bash "${D}" --verdict none --final-artifact "${FWD(path.join(TMP, "absent.json"))}"`],
  ["dispatch spent claim", `bash "${D}" --verdict none --final-artifact "${SPENT}"`],
  ["dispatch active claim", `bash "${D}" --verdict none --final-artifact "${ACTIVE}"`],
  ["dispatch --repo mismatch", `bash "${D}" --verdict none --final-artifact "${GOOD}" --repo other-owner/other-repo`],
  ["dispatch -R mismatch", `bash "${D}" --verdict none --final-artifact "${GOOD}" -R other-owner/other-repo`],
  ["dispatch GH_REPO mismatch", `GH_REPO=other-owner/other-repo bash "${D}" --verdict none --final-artifact "${GOOD}"`],
  ["dispatch under /tmp", `bash /tmp/x/bin/github-issues/issue-create-dispatch.sh --verdict none --final-artifact "${GOOD}"`],
  ["dispatch with ..", `bash "${FWD(path.join(ROOT, "bin"))}/../bin/github-issues/issue-create-dispatch.sh" --verdict none --final-artifact "${GOOD}"`],
  ["bulk without --final-artifact", `printf 'a\\n' | bash "${B}" /fx/m-bulk-dispatch-1.tsv 5`],
  ["bulk spent claim", `bash "${B}" /fx/m-bulk-dispatch-1.tsv 5 --final-artifact "${SPENT}"`],
  ["bulk skipped review", `bash "${B}" /fx/m-bulk-dispatch-1.tsv 5 --final-artifact "${SKIPPED}"`],
];
const PASS_SCRIPT = [
  ["dispatch valid artifact", `bash "${D}" --verdict none --final-artifact "${GOOD}"`],
  ["dispatch valid + matching --repo", `bash "${D}" --verdict none --final-artifact "${GOOD}" --repo example-owner/example-repo`],
  ["dispatch valid + matching GH_REPO", `GH_REPO=example-owner/example-repo bash "${D}" --verdict none --final-artifact "${GOOD}"`],
  ["bulk valid artifact", `bash "${B}" /fx/m-bulk-dispatch-1.tsv 5 --final-artifact "${GOOD_B}"`],
];
const BLOCK_WRAPPED = [
  ["bash -c raw create", "bash -c 'gh issue create -t x -b y'"],
  ["env prefix raw create", "FOO=1 gh issue create -t x -b y"],
  ["env command raw create", "env GH_REPO=o/r gh issue create -t x -b y"],
  ["chained after a read", "git status && gh issue create -t x -b y"],
  ["bash -c REST POST", "bash -c 'gh api repos/o/r/issues -f title=x'"],
  ["bash -c dispatch skipped", `bash -c 'bash "${D}" --verdict none --final-artifact "${SKIPPED}"'`],
];
const PASS_WRAPPED = [
  ["bash -c incident", "bash -c 'gh issue create -t x -b y --label type:incident'"],
  ["env prefix incident", "FOO=1 gh issue create -t x -b y --label type:incident"],
  ["bash -c valid dispatch", `bash -c 'bash "${D}" --verdict none --final-artifact "${GOOD}"'`],
];
const BLOCK_ALL = [...BLOCK_RAW, ...BLOCK_API, ...BLOCK_SCRIPT, ...BLOCK_WRAPPED];

caseBegin("raw-create-blocked", "hooks/enforce-issue-create/classify.js");
for (const [name, cmd] of BLOCK_RAW) test(`#2831 block raw: ${name}`, () => expect("block", cmd));
caseEnd();

caseBegin("incident-label-passes", "hooks/enforce-issue-create/classify.js");
for (const [name, cmd] of PASS_INCIDENT) test(`#2831 pass incident: ${name}`, () => expect("pass", cmd));
caseEnd();

caseBegin("api-create-blocked", "hooks/enforce-issue-create/classify.js");
for (const [name, cmd] of BLOCK_API) test(`#2831 block api: ${name}`, () => expect("block", cmd));
caseEnd();

caseBegin("api-non-create-passes", "hooks/enforce-issue-create/classify.js");
for (const [name, cmd] of PASS_API) test(`#2831 pass api: ${name}`, () => expect("pass", cmd));
caseEnd();

caseBegin("script-entries-blocked", "hooks/enforce-issue-create.js");
for (const [name, cmd] of BLOCK_SCRIPT) test(`#2831 block script: ${name}`, () => expect("block", cmd));
caseEnd();

caseBegin("valid-artifact-dispatch-passes", "hooks/enforce-issue-create.js");
for (const [name, cmd] of PASS_SCRIPT) test(`#2831 pass script: ${name}`, () => expect("pass", cmd));
test("#2831 the hook only peeks: a passing dispatch leaves no claim behind", () => {
  expect("pass", `bash "${D}" --verdict none --final-artifact "${GOOD}"`);
  expect("pass", `bash "${D}" --verdict none --final-artifact "${GOOD}"`);
});
caseEnd();

caseBegin("wrapped-forms-same-verdict", "hooks/enforce-issue-create/classify.js");
for (const [name, cmd] of BLOCK_WRAPPED) test(`#2831 block wrapped: ${name}`, () => expect("block", cmd));
for (const [name, cmd] of PASS_WRAPPED) test(`#2831 pass wrapped: ${name}`, () => expect("pass", cmd));
caseEnd();

caseBegin("block-message-guides", "hooks/enforce-issue-create/message.js");
test("#2831 the block message names /issue-create, WORKFLOW_OFF and the incident label", () => {
  const r = expect("block", "gh issue create -t x -b y");
  assert.match(r.err, /\/issue-create/);
  assert.match(r.err, /WORKFLOW_OFF/);
  assert.match(r.err, /type:incident/);
});
caseEnd();

caseBegin("workflow-off-passes-everything", "hooks/enforce-issue-create.js");
test("#2831 WORKFLOW_OFF: every blocked row passes", () => {
  const leaks = BLOCK_ALL.filter(([, cmd]) => runHook(payload(cmd, SID_OFF)).rc !== 0).map(([name]) => name);
  assert.deepStrictEqual(leaks, []);
});
caseEnd();

caseBegin("input-edges", "hooks/enforce-issue-create.js");
test("#2831 non-Bash tool and malformed JSON pass; runInTerminal is judged like Bash", () => {
  assert.strictEqual(runHook(payload("gh issue create -t x", SID, "Read")).rc, 0);
  assert.strictEqual(runHook("{not json").rc, 0);
  assert.strictEqual(runHook(payload("gh issue create -t x -b y", SID, "runInTerminal")).rc, 2);
});
const COMMANDS = [
  ["an ordinary create", ["gh issue create -t x -b y"], 2],
  ["an ordinary create after a read", ["git status", "gh issue create -t x -b y"], 2],
  ["an ordinary create after an incident filing", ["gh issue create -t x -b y --label type:incident", "gh issue create -t x -b y"], 2],
  ["an ordinary create next to a non-string entry", [null, "gh issue create -t x -b y"], 2],
  ["only an incident filing", ["gh issue create -t x -b y --label type:incident"], 0],
  ["an empty array", [], 0],
];
for (const [name, commands, rc] of COMMANDS) {
  test(`#2831 runCommands commands array: ${name}`, () => {
    const r = runHook(JSON.stringify({ session_id: SID, tool_name: "runCommands", tool_input: { commands } }));
    assert.strictEqual(r.rc, rc, r.err);
    if (rc === 2) assert.match(r.err, /\/issue-create/);
  });
}
test("#2831 an unreadable stdin exits 2 with the shared read-error reason", () => {
  const sink = path.join(TMP, "fd0-sink.txt");
  const fd = fs.openSync(sink, "w");
  try {
    const r = runHook(undefined, { stdio: [fd, "pipe", "pipe"], input: undefined });
    assert.strictEqual(r.rc, 2, r.err);
    assert.match(r.err, /\[enforce-issue-create\] stdin read-error/);
  } finally { fs.closeSync(fd); }
});
caseEnd();
