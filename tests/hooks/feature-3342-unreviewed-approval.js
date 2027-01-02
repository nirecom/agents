"use strict";
// tests/hooks/feature-3342-unreviewed-approval.js
// Tests: hooks/enforce-issue-create.js, hooks/lib/issue-create-artifact.js, hooks/lib/finding-approval/unreviewed.js, hooks/lib/finding-approval/answer.js, hooks/lib/finding-approval/store.js, bin/github-issues/issue-create-claim, bin/filing-approval-dialog
// Tags: TL2, hook, issue-create, enforce, filing-approval, pretooluse, subprocess, table-driven, scope:issue-specific, pwsh-not-required
// #3342: an artifact whose review never completed is filed only after the user picked "file it without
// a review" for exactly that artifact. Every verdict is taken from the PreToolUse hook and from the
// claim CLI, and the two must agree.
// TL3 gap: a real AskUserQuestion dialog answered by a person in a live session is not covered.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

after(isolate());
const D = require("../bin/feature-3329-filing-dialog/fixture");
const { W } = D;
after(W.cleanup);

const HOOK = path.join(W.ROOT, "hooks", "enforce-issue-create.js");
const CLAIM = path.join(W.ROOT, "bin", "github-issues", "issue-create-claim");
const fwd = (p) => p.replace(/\\/g, "/");
const DISPATCH = fwd(path.join(W.ROOT, "bin", "github-issues", "issue-create-dispatch.sh"));
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const shaOfFile = (file) => sha(fs.readFileSync(file));
const TWO_HOURS = 2 * 60 * 60 * 1000;

let seq = 0;
// unreviewed(over) -> {title, claim, body, final}: a finding whose review ended without a result.
function unreviewed({ title = `Finding ${++seq}`, status = "invalid", detail = "no reviewer answered", over = {} } = {}) {
  const claim = D.survey(title);
  const text = `## Background\nbody ${++seq}\n`;
  const body = D.writeFile("body.md", text);
  const final = D.writeFile("final.json", JSON.stringify({ schema_version: 3, verdict: "none", target: null, children: [], related: [], reason: "fx",
    candidates: [], target_repo: "example/app", survey: { verdict: "none" },
    review: { status, detail, proposal_sha256: shaOfFile(claim), artifact_path: claim },
    filing_content: { title_sha256: sha(title), body_sha256: sha(text), manifest_sha256: null, manifest_rows: null }, ...over }));
  return { title, claim, body, final };
}
const dialogArgs = (f) => [...D.confirmArgs(f, { reasons: "G4" }), "--unreviewed"];
const issued = (sid, f) => D.dialog(sid, dialogArgs(f)).entry;
const fileIt = (entry) => entry.questions[0].options[0].label;
function approve(sid, f) {
  const entry = issued(sid, f);
  W.ask(sid, entry, fileIt(entry));
  return entry;
}

const quoted = (text) => `'${text.replace(/'/g, "'\\''")}'`;
const commandOf = (f) => `bash ${quoted(DISPATCH)} --verdict none --final-artifact ${quoted(fwd(f.final))} -- --title ${quoted(f.title)} --body-file ${quoted(fwd(f.body))}`;
function env(sid) {
  const e = { ...process.env, AGENTS_MAIN_ROOT: W.SCRATCH, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(W.SCRATCH, "transcripts") };
  for (const key of ["CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "GH_REPO", "ISSUE_CREATE_CLAIM", "WORKFLOW_SESSION_ID"]) delete e[key];
  return sid ? { ...e, CLAUDE_CODE_SESSION_ID: sid } : e;
}
const node = (args, sid, input) => spawnSync(process.execPath, args, { input, env: env(sid), cwd: W.SCRATCH, encoding: "utf8", timeout: 30000 });
const contentOf = (f) => ["--title", f.title, "--body-file", fwd(f.body), "", ""].map((v) => `${v}\0`).join("");
const byHook = (sid, f) => {
  const r = node([HOOK], undefined, JSON.stringify({ session_id: sid, tool_name: "Bash", tool_input: { command: commandOf(f) } }));
  return { ok: { 0: true, 2: false }[r.status], text: r.stdout + r.stderr };
};
const byClaim = (sid, f) => {
  const r = node([CLAIM, "validate", fwd(f.final), "--content-stdin"], sid, contentOf(f));
  return { ok: { 0: true, 1: false }[r.status], text: r.stdout + r.stderr };
};
function expect(want, sid, f, label) {
  const [hook, claim] = [byHook(sid, f), byClaim(sid, f)];
  assert.strictEqual(hook.ok, want, `${label}: hook (${hook.text.slice(0, 300)})`);
  assert.strictEqual(claim.ok, want, `${label}: claim CLI (${claim.text.slice(0, 300)})`);
  return { hook, claim };
}
// control(): every table of refusals runs beside one approval that passes, so none of them is vacuous.
function control() {
  const [sid, f] = [W.newSid(), unreviewed()];
  approve(sid, f);
  expect(true, sid, f, "control");
}
// age(sid, ms): moves every time in the approval record into the past.
function age(sid, ms) {
  const older = W.raw(sid).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, (at) => new Date(Date.parse(at) - ms).toISOString());
  fs.writeFileSync(W.fileOf(sid, W.APPROVAL), older);
}

caseBegin("unreviewed-dialog-tells-what-is-missing", "bin/filing-approval-dialog");
test("unreviewed-dialog-tells-what-is-missing: no review, why, what is filed; two choices", () => {
  const bulk = { verdict: "bulk-sub-of", target: 50, filing_content: { title_sha256: null, body_sha256: null, manifest_sha256: sha("x"), manifest_rows: 37 } };
  for (const CONV_LANG of ["english", "japanese"]) {
    const ask = (f, args) => D.dialog(W.newSid(), args, { CONV_LANG });
    const f = unreviewed({ detail: "no reviewer answered in time" });
    const { payload, entry } = ask(f, dialogArgs(f));
    const [q] = payload.questions;
    for (const part of [f.title, "no reviewer answered in time"]) assert.ok(q.question.includes(part), `${CONV_LANG}: ${q.question}`);
    assert.strictEqual(payload.metadata.source, "issue-create.confirm-gate");
    assert.strictEqual(q.options.length, 2);
    assert.strictEqual(entry.unreviewed_sha256, shaOfFile(f.final));
    const ordinary = ask(f, D.confirmArgs(f, { reasons: "G0" }));
    assert.ok(!("unreviewed_sha256" in ordinary.entry), "an ordinary dialog names no artifact");
    assert.notStrictEqual(q.options[0].label, ordinary.payload.questions[0].options[0].label, `${CONV_LANG}: filing without a review reads like filing`);
    const rows = unreviewed({ over: bulk });
    const { question } = ask(rows, dialogArgs(rows)).payload.questions[0];
    for (const part of ["#50", "37"]) assert.ok(question.includes(part), `${CONV_LANG}: ${question}`);
  }
});
caseEnd();

caseBegin("unreviewed-artifact-passes-with-its-approval", "hooks/lib/finding-approval/unreviewed.js");
test("unreviewed-artifact-passes-with-its-approval: any unfinished review, and the CLI says which kind it is", () => {
  for (const status of ["invalid", "skipped", "failed"]) {
    const [sid, f] = [W.newSid(), unreviewed({ status })];
    expect(false, sid, f, `${status}, before the answer`);
    approve(sid, f);
    assert.match(expect(true, sid, f, status).claim.text, /^unreviewed=1\r?$/m);
  }
  const done = unreviewed({ status: "upheld" });
  assert.doesNotMatch(expect(true, W.newSid(), done, "reviewed").claim.text, /unreviewed=1/);
});
caseEnd();

caseBegin("what-is-no-approval", "hooks/lib/finding-approval/unreviewed.js");
test("what-is-no-approval: only the user's own pick of the unreviewed choice counts", () => {
  control();
  const rows = {
    "typed /issue-create": (sid, f) => W.prompt(sid, `/issue-create ${f.title}`),
    "the ordinary approval of the same finding": (sid, f) => W.ask(sid, W.confirmGate(f.title), "File it"),
    "the refusing choice": (sid, f) => { const e = issued(sid, f); W.ask(sid, e, e.questions[0].options[1].label); },
    "free text": (sid, f) => W.ask(sid, issued(sid, f), "yes, go ahead and file it"),
    "the choice with a note": (sid, f) => { const e = issued(sid, f); W.ask(sid, e, fileIt(e), { notes: { [W.questionOf(e)]: "but change the title" } }); },
    "an answer by Jev": (sid, f) => {
      const entry = issued(sid, f);
      W.prompt(sid, "go on");
      W.appendRow(sid, W.APPROVAL, W.pendingRow(sid, "toolu_f3342_jev", entry, { route: "answered" }));
      W.post(sid, "toolu_f3342_jev", entry, { [W.questionOf(entry)]: fileIt(entry) });
    },
    "a dialog shown and not answered": (sid, f) => W.show(sid, issued(sid, f)),
  };
  for (const [label, act] of Object.entries(rows)) {
    const [sid, f] = [W.newSid(), unreviewed()];
    act(sid, f);
    expect(false, sid, f, label);
  }
});
caseEnd();

caseBegin("what-ends-an-approval", "hooks/lib/finding-approval/unreviewed.js");
test("what-ends-an-approval: later input, a new dialog, a cancelled record and age", () => {
  const rows = {
    "two hours less a minute": [true, (sid) => age(sid, TWO_HOURS - 60000)],
    "two hours and a minute": [false, (sid) => age(sid, TWO_HOURS + 60000)],
    "a later user input": [false, (sid) => W.prompt(sid, "also look at the tests")],
    "the same dialog shown again": [false, (sid, f, entry) => W.show(sid, entry)],
    "an ordinary dialog on the same finding": [false, (sid, f) => W.show(sid, W.confirmGate(f.title))],
    "a cancelled record": [false, (sid) => W.appendRow(sid, W.APPROVAL, { event: "void", prompt_id: W.promptId(sid), at: new Date().toISOString() })],
    "a record that cannot be read": [false, (sid) => { fs.rmSync(W.fileOf(sid, W.APPROVAL)); fs.mkdirSync(W.fileOf(sid, W.APPROVAL)); }],
  };
  for (const [label, [want, act]] of Object.entries(rows)) {
    const [sid, f] = [W.newSid(), unreviewed()];
    const entry = approve(sid, f);
    act(sid, f, entry);
    expect(want, sid, f, label);
  }
});
caseEnd();

caseBegin("approval-is-bound-to-artifact-and-session", "hooks/lib/issue-create-artifact.js");
test("approval-is-bound-to-artifact-and-session: no other artifact, session or unknown session", () => {
  const [sid, f] = [W.newSid(), unreviewed()];
  approve(sid, f);
  expect(true, sid, f, "the approved artifact");
  const other = { ...f, final: D.writeFile("final.json", `${fs.readFileSync(f.final, "utf8")}\n`) };
  expect(false, sid, other, "the same finding in another artifact");
  expect(false, W.newSid(), f, "another session");
  assert.strictEqual(byClaim(undefined, f).ok, false, "claim CLI without a session id");
});
caseEnd();

caseBegin("approval-mends-no-broken-artifact", "hooks/lib/issue-create-artifact.js");
test("approval-mends-no-broken-artifact: only an unfinished review can be approved", () => {
  control();
  const rows = { "no review": { review: undefined }, "no target repository": { target_repo: undefined }, "a target that is no repository": { target_repo: "app" } };
  for (const [label, over] of Object.entries(rows)) {
    const [sid, f] = [W.newSid(), unreviewed({ over })];
    W.ask(sid, { ...W.confirmGate(f.title), unreviewed_sha256: shaOfFile(f.final) }, "File it");
    expect(false, sid, f, label);
  }
});
caseEnd();

caseBegin("unreviewed-approval-is-no-ordinary-one", "hooks/lib/finding-approval/store.js");
test("unreviewed-approval-is-no-ordinary-one: G0 does not take it, and G0 leaves it in place", () => {
  const [sid, f] = [W.newSid(), unreviewed()];
  approve(sid, f);
  assert.deepStrictEqual(W.usableTypes(sid, W.claimTitle(f.title)), []);
  assert.notStrictEqual(D.g0(sid, D.finding(f.title)).verdict, "pass");
  expect(true, sid, f, "after the G0 gate ran");
});
caseEnd();

caseBegin("answer-record-carries-the-sha", "hooks/lib/finding-approval/answer.js");
test("answer-record-carries-the-sha: on the approving choice only", () => {
  const f = unreviewed();
  const records = (pick) => {
    const sid = W.newSid();
    const entry = issued(sid, f);
    W.ask(sid, entry, pick(entry));
    return W.recordsOf(sid).map((r) => [r.type, r.unreviewed_sha256]);
  };
  assert.deepStrictEqual(records(fileIt), [["askuser-answer", shaOfFile(f.final)]]);
  assert.deepStrictEqual(records(() => "yes, file it"), [["utterance", undefined]]);
});
caseEnd();

caseBegin("shell-characters-in-the-title", "hooks/enforce-issue-create.js");
test("shell-characters-in-the-title: the hook does not refuse what the user approved", () => {
  const titles = ["run `make` first", "cost is $(date) today", "it's 'quoted'", "say \"hi\" & <go>", "/path starts it", "末尾の行が落ちる"]; // lang-check: ignore -- a title in another script
  for (const title of titles) {
    const [sid, f] = [W.newSid(), unreviewed({ title })];
    approve(sid, f);
    expect(true, sid, f, title);
  }
});
caseEnd();
