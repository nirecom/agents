"use strict";
// Driver of ../feature-3170-b-record.js: spawns the real PreToolUse / PostToolUse(AskUserQuestion)
// hooks against a seeded workflow state, sharing one tool_use_id. The caller runs harness isolate()
// and pins AGENTS_STATE_DIR before requiring this file. Not a test on its own.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const F = require("../feature-2852-reset-allowance/fixture");

const PRE = path.join(F.ROOT, "hooks", "pre-tool-use-askuser-jev.js");
const POST = path.join(F.ROOT, "hooks", "record-upstream-b-answer.js");
const POST_FA = path.join(F.ROOT, "hooks", "record-finding-approval-answer.js");
const DIALOG = "codex-review-loop.upstream-inconsistency";
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3170b-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
const cleanup = () => fs.rmSync(SCRATCH, { recursive: true, force: true });

// source(items, over) — a v1 source for a detail-plan run (cycle 1, reentry 0, round 2), written by hand
// so this driver does not depend on encode().
function source(items, over) {
  const o = Object.assign({ f: "detail-plan", c: 1, e: 0, r: 2 }, over || {});
  const q = items.map(([id, step, kind]) => `${kind || "reviewer"}:${id}>${step}`).join(",");
  return `${DIALOG}~v1;f=${o.f};c=${o.c};e=${o.e};r=${o.r};q=${q}`;
}
// questions(ids) — one question per id, its text starting with `<id>: `, options A-D with `X: ` labels.
const questions = (ids) => ids.map((id) => ({
  question: `${id}: the plan contradicts the upstream artifact. How should the loop go on?`, header: id, multiSelect: false,
  options: ["A: revise here", "B: return upstream", "C: keep as is", "D: drop the concern"].map((label) => ({ label, description: label })),
}));
const qText = (id) => questions([id])[0].question;

let n = 0;
// session(tag) — a seeded session whose current step is detail.
function session(tag) {
  const sid = `f3170b-${tag}-${++n}`;
  F.seed(sid, F.completeRange("workflow_init", "detail"));
  return sid;
}

function hook(file, payload) {
  const env = Object.assign({}, process.env, { JEV: "off", CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [file], { input: JSON.stringify(payload), env, cwd: SCRATCH, encoding: "utf8", timeout: 30000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}
// issueApproval(sid, dialogId, qs) — the issued record (#3329) a script leaves before an approval dialog
// is shown; the hook writes no approval pending without it. Each option's key is the one in its label.
function issueApproval(sid, dialogId, qs) {
  const approvals = qs.map((q) => q.options.map(({ label }) => ({ approve: true, keys: [label.match(/\[k:([0-9a-f]{8})\]/)[1]] })));
  const shown = qs.flatMap((q, i) => q.options.map(({ label }, j) => ({ title: label, keys: approvals[i][j].keys })));
  const row = { dialog_id: dialogId, questions: qs, approvals, shown, shown_keys: shown.flatMap((s) => s.keys), records_approval: true, at: new Date().toISOString() };
  fs.appendFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.finding-filing-issued`), `\n${JSON.stringify(row)}`);
}
function pre(sid, id, src, qs, extra) {
  if (src === "issue-create.confirm-gate") issueApproval(sid, src, qs);
  return hook(PRE, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: sid,
    tool_use_id: id, cwd: SCRATCH, tool_input: Object.assign({ questions: qs, metadata: { source: src } }, extra || {}) });
}
const postWith = (file) => (sid, id, src, qs, answers) => hook(file, { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion",
  session_id: sid, tool_use_id: id, cwd: SCRATCH, tool_input: { questions: qs, metadata: { source: src } },
  tool_response: { questions: qs, answers } });
const post = postWith(POST);
const postFa = postWith(POST_FA);
// ask(sid, id, src, qs, answers, extra) — PRE then POST with one tool_use_id; returns both results.
function ask(sid, id, src, qs, answers, extra) {
  return { pre: pre(sid, id, src, qs, extra), post: post(sid, id, src, qs, answers) };
}

const records = (sid) => F.raw(sid).events.filter((e) => e.kind === "upstream_b_choice");
const pendingFile = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.upstream-b-pending`);
const faFile = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.finding-filing-approval`);
// mentions(file, id) — whether the file's text holds the tool_use_id (shape-agnostic).
const mentions = (file, id) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(id);
// setPendingField(sid, id, key, value) — rewrites one field of the pending entry with that tool_use_id,
// wherever the entry sits in the file's JSON.
function setPendingField(sid, id, key, value) {
  const file = pendingFile(sid);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  let hit = 0;
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (v.tool_use_id === id) { v[key] = value; hit += 1; }
      Object.values(v).forEach(walk);
    }
  };
  walk(doc);
  if (hit !== 1) throw new Error(`pending entry ${id} found ${hit} times in ${file}`);
  fs.writeFileSync(file, JSON.stringify(doc));
}

module.exports = {
  F, DIALOG, SCRATCH, cleanup, source, questions, qText, session, pre, post, postFa, ask,
  records, pendingFile, faFile, mentions, setPendingField,
};
