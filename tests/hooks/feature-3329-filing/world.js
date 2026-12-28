"use strict";
// Shared world of the #3329 filing-approval tests: builds issued records, runs the three real hooks
// and reads the approval record. The caller runs harness isolate() first. Not a test on its own.
// The JSONL field names written here by hand are the record contract the hooks and scripts must meet.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const HOOKS = {
  pre: path.join(ROOT, "hooks", "pre-tool-use-askuser-jev.js"),
  post: path.join(ROOT, "hooks", "record-finding-approval-answer.js"),
  prompt: path.join(ROOT, "hooks", "record-finding-approval-prompt.js"),
};
const GATE = path.join(__dirname, "fs-gate.js");
const APPROVAL = ".finding-filing-approval";
const PROMPT = ".finding-filing-prompt";
const ISSUED = ".finding-filing-issued";
const CONFIRM = "issue-create.confirm-gate";
const FINAL = "notes-promotion.final-list";
const BLOCKING = "mid-workflow-findings.blocking-file";

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3329-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
const cleanup = () => fs.rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
const newSid = () => crypto.randomUUID();
let counter = 0;
// Random, not counted: a caller that plays each user action in its own process must not reuse an id.
const newToolUseId = () => `toolu_f3329_${crypto.randomBytes(8).toString("hex")}`;
const fileOf = (sid, suffix) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}${suffix}`);

// --- product modules ---------------------------------------------------------------------------
function lib(name) {
  const file = path.join(ROOT, "hooks", "lib", "finding-approval", name);
  assert.ok(fs.existsSync(file), `hooks/lib/finding-approval/${name} is not implemented`);
  return require(file);
}
const titleKey = (title) => require(path.join(ROOT, "hooks", "lib", "finding-approval.js")).titleKey(title);

// --- issued records ----------------------------------------------------------------------------
const now = () => new Date().toISOString();
const option = (label) => ({ label, description: `${label} (description)` });
const approves = (keys) => ({ approve: true, keys });
const DECLINE = { approve: false, keys: null };
function issuedOf(dialogId, questions, approvals, shown, recordsApproval) {
  const shownKeys = [...new Set(shown.flatMap((s) => s.keys))];
  return { dialog_id: dialogId, questions, approvals, shown, shown_keys: shownKeys, records_approval: recordsApproval, at: now() };
}
function confirmGate(title, { findingKeys = [], recordsApproval = true } = {}) {
  const q = { question: `File this finding: ${title}?`, header: "Finding", multiSelect: false, options: [option("File it"), option("Do not file it")] };
  return issuedOf(CONFIRM, [q], [[approves([titleKey(title)]), DECLINE]], [{ title, keys: [titleKey(title), ...findingKeys] }], recordsApproval);
}
function blockingFile(title) {
  const q = { question: `File a blocking issue for: ${title}?`, header: "Blocking", multiSelect: false, options: [option("File an issue"), option("Do not file an issue")] };
  return issuedOf(BLOCKING, [q], [[approves(null), DECLINE]], [{ title, keys: [titleKey(title)] }], true);
}
// finalList(items, perQuestion) — items are {title, keys, label}; every question ends with "None of these".
function finalList(items, perQuestion = 3) {
  const questions = [];
  const approvals = [];
  for (let i = 0; i < items.length; i += perQuestion) {
    const part = items.slice(i, i + perQuestion);
    questions.push({ question: `Which findings should be filed (part ${questions.length + 1})?`, header: "Findings", multiSelect: true, options: [...part.map((it) => option(it.label)), option("None of these")] });
    approvals.push([...part.map((it) => approves(it.keys)), DECLINE]);
  }
  return issuedOf(FINAL, questions, approvals, items.map(({ title, keys }) => ({ title, keys })), true);
}
const item = (title, label, keys) => ({ title, label: label || `File ${title}`, keys: keys || [titleKey(`notes:${title}`)] });
const claimOf = (it) => ({ findingKeys: it.keys, titleKey: titleKey(it.title) });
const claimTitle = (title, findingKeys = []) => ({ findingKeys, titleKey: titleKey(title) });
const payloadOf = (entry) => ({ questions: structuredClone(entry.questions), metadata: { source: entry.dialog_id } });
const questionOf = (entry, i = 0) => entry.questions[i].question;

// --- record files ------------------------------------------------------------------------------
const appendRow = (sid, suffix, row) => fs.appendFileSync(fileOf(sid, suffix), `\n${typeof row === "string" ? row : JSON.stringify(row)}`);
const issue = (sid, entry) => appendRow(sid, ISSUED, entry);
const raw = (sid, suffix = APPROVAL) => (fs.existsSync(fileOf(sid, suffix)) ? fs.readFileSync(fileOf(sid, suffix), "utf8") : "");
function rows(sid, event, suffix = APPROVAL) {
  const out = [];
  for (const line of raw(sid, suffix).split("\n")) {
    try { out.push(JSON.parse(line)); } catch { /* blank or cut line */ }
  }
  return event ? out.filter((r) => r && r.event === event) : out;
}
function promptId(sid) {
  try { return JSON.parse(raw(sid, PROMPT)).id; } catch { return null; }
}
const recordsOf = (sid) => rows(sid).flatMap((r) => (r.record ? [r.record] : r.records || []));
const pendingRow = (sid, id, entry, over) => ({ event: "pending", prompt_id: promptId(sid), at: now(), tool_use_id: id, dialog_id: entry.dialog_id, route: "jev-off", input_had_answers: false, issued: entry, ...over });

// usable(sid, claim) — the records G0 may use for the finding, newest first.
const usable = (sid, claim) => lib("store.js").readUsable(sid, claim, Date.now()).records;
const usableTypes = (sid, claim) => usable(sid, claim).map((r) => r.type).sort();

// --- processes ---------------------------------------------------------------------------------
function envFor(gates) {
  const env = { ...process.env, JEV: "off", CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts"), AGENTS_STATE_DIR: path.join(SCRATCH, "agents-state") };
  delete env.CLAUDE_CODE_SESSION_ID;
  if (gates) env.F3329_FS_GATE = JSON.stringify(gates);
  return env;
}
const argsFor = (args, gates) => (gates ? ["-r", GATE, ...args] : args);
function run(args, input, gates) {
  const r = spawnSync(process.execPath, argsFor(args, gates), { input, env: envFor(gates), cwd: SCRATCH, encoding: "utf8", timeout: 30000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}
// start(args, input, gates) — a process some gate holds. reached() resolves once the gate named by its
// `wait` stem is hit; resume() lets it go on and resolves with its exit status; kill() ends it there.
function start(args, input, gates) {
  const held = gates.find((g) => g.wait).wait;
  const child = spawn(process.execPath, argsFor(args, gates), { env: envFor(gates), cwd: SCRATCH, stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  let ended = false;
  child.stderr.on("data", (d) => { stderr += d; });
  child.stdin.on("error", () => {});
  const done = new Promise((resolve) => child.on("close", (status) => { ended = true; resolve({ status, stderr }); }));
  child.stdin.end(input);
  const reached = async () => {
    for (let i = 0; i < 1500 && !ended; i++) {
      if (fs.existsSync(`${held}.ready`)) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    child.kill();
    assert.fail(`the process never reached the gate ${JSON.stringify(gates)} (stderr: ${stderr.slice(0, 400)})`);
  };
  const resume = () => { fs.writeFileSync(`${held}.go`, ""); return done; };
  const kill = () => { child.kill("SIGKILL"); return done; };
  return { reached, resume, kill };
}
// gate(op, when, file, over) — one rule; `hold: true` in over makes it a stopping point.
function gate(op, when, file, { hold = false, fail } = {}) {
  const rule = { op, when, file };
  if (hold) rule.wait = path.join(SCRATCH, `gate-${++counter}`);
  if (fail) rule.fail = fail;
  return rule;
}

// --- hook inputs -------------------------------------------------------------------------------
const base = (event, sid) => ({ hook_event_name: event, session_id: sid, cwd: SCRATCH });
const preInput = (sid, id, entry, over) => JSON.stringify({ ...base("PreToolUse", sid), tool_name: "AskUserQuestion", tool_use_id: id, tool_input: { ...payloadOf(entry), ...over } });
// answers: {<question>: value}; notes: {<question>: text}, placed by notesIn "response" | "input".
function postInput(sid, id, entry, answers, { notes, notesIn = "response", over } = {}) {
  const toolInput = { ...payloadOf(entry), ...over };
  const toolResponse = { questions: toolInput.questions };
  if (answers) toolResponse.answers = answers;
  if (notes) {
    const annotations = Object.fromEntries(Object.entries(notes).map(([q, text]) => [q, { notes: text }]));
    (notesIn === "input" ? toolInput : toolResponse).annotations = annotations;
  }
  return JSON.stringify({ ...base("PostToolUse", sid), tool_name: "AskUserQuestion", tool_use_id: id, tool_input: toolInput, tool_response: toolResponse });
}
const promptInput = (sid, prompt, transcript) => JSON.stringify({ ...base("UserPromptSubmit", sid), prompt, ...(transcript ? { transcript_path: transcript } : {}) });

const pre = (sid, id, entry, over, gates) => run([HOOKS.pre], preInput(sid, id, entry, over), gates);
const post = (sid, id, entry, answers, opts, gates) => run([HOOKS.post], postInput(sid, id, entry, answers, opts), gates);
function prompt(sid, text, transcript, gates) {
  const r = run([HOOKS.prompt], promptInput(sid, text, transcript), gates);
  assert.strictEqual(r.status, 0, `UserPromptSubmit exit 0 (${r.stderr.slice(0, 300)})`);
  return r;
}
// show(sid, entry, over) — issues the dialog and runs PreToolUse; returns the tool_use_id of its pending row.
function show(sid, entry, over) {
  const id = newToolUseId();
  issue(sid, entry);
  const r = pre(sid, id, entry, over);
  assert.strictEqual(r.status, 0, `PreToolUse exit 0 (${r.stderr.slice(0, 300)})`);
  assert.ok(rows(sid, "pending").some((p) => p.tool_use_id === id), `PreToolUse appends a pending row (stdout ${r.stdout.slice(0, 300)})`);
  return id;
}
// ask(sid, entry, value, opts) — show, then answer the first question with value.
function ask(sid, entry, value, opts) {
  const id = show(sid, entry, opts && opts.over);
  const r = post(sid, id, entry, { [questionOf(entry)]: value }, opts);
  assert.strictEqual(r.status, 0, `PostToolUse exit 0 (${r.stderr.slice(0, 300)})`);
  return id;
}

// --- transcripts and late answers --------------------------------------------------------------
const T = {
  user: (text, over) => ({ type: "user", message: { role: "user", content: text }, ...over }),
  say: (text, over) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, ...over }),
  call: (id, name = "AskUserQuestion", input = {}) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } }),
  result: (id, content) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } }),
};
function transcript(entries) {
  const file = path.join(SCRATCH, `transcript-${++counter}.jsonl`);
  fs.writeFileSync(file, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
  return file;
}
// lateAnswer([[question, answer], …]) — the prompt text of an answer that arrives after the dialog.
function lateAnswer(pairs) {
  if (pairs.length === 1) return `Answering your earlier question "${pairs[0][0]}": ${pairs[0][1]}`;
  return ["Answering your earlier questions:", ...pairs.map(([q, a]) => `- "${q}": ${a}`)].join("\n");
}
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "lib", "fixtures", `${name}.json`), "utf8"));

module.exports = {
  ROOT, HOOKS, SCRATCH, APPROVAL, PROMPT, ISSUED, CONFIRM, FINAL, BLOCKING, cleanup, newSid, newToolUseId, fileOf, lib, titleKey,
  confirmGate, blockingFile, finalList, item, claimOf, claimTitle, payloadOf, questionOf, issue, appendRow, raw, rows,
  promptId, recordsOf, pendingRow, usable, usableTypes, run, start, gate, preInput, postInput, promptInput, pre, post,
  prompt, show, ask, T, transcript, lateAnswer, fixture,
};
