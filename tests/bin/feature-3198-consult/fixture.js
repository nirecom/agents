"use strict";
// Shared fixture of tests/bin/feature-3198-consult.js: a pinned temp world, stub pm-state / peer-msg
// (node scripts reached through PM_STATE_BIN / PEER_MSG_BIN, an assumed seam), a scripted gh, and
// helpers that drive `worktree-notes-triage.js consult <verb>` as a real subprocess.

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate, gitInit } = require("../../lib/harness");
const { makeStubGh } = require("../../lib/gh-scripted-stub");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const BIN = path.join(ROOT, "bin", "worktree-notes-triage.js");
const fwd = (p) => p.replace(/\\/g, "/");
const restore = isolate();
for (const n of ["CLAUDE_CODE_SESSION_ID","GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete process.env[n];
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t3198-consult-")));
process.on("exit", () => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

// #3205: pm-state owner answers {id, name, session_id}; both words are scrubbed from the text sent to the PM.
const PM_NAME = "zz-pmname-3198";
const PM_ID = "pm-zzconsultx";
const OWNER = { id: PM_ID, name: PM_NAME, session_id: "3198aaaa-0000-4000-8000-000000000001" };
const PM_SID = "3198aaaa-0000-4000-8000-000000000001";
// pm-state stub: answers `owner --issue N...` from pm-owners.json ({"<N>": answer | "FAIL"}).
const PM_STUB = path.join(TMP, "pm-state-stub.js");
fs.writeFileSync(PM_STUB, `"use strict";
const fs = require("fs"); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(TMP, "pm-calls.jsonl"))}, JSON.stringify(a) + "\\n");
let map = {}; try { map = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(TMP, "pm-owners.json"))}, "utf8")); } catch (_e) {}
const issues = []; for (let i = 0; i < a.length; i++) if (a[i] === "--issue") issues.push(String(a[i + 1]).replace(/^#/, ""));
if (a[0] !== "owner" || !issues.length) process.exit(2);
const ans = (n) => (map[n] === undefined ? { pm: null } : map[n]);
if (issues.some((n) => ans(n) === "FAIL")) { process.stderr.write("stub: undecidable\\n"); process.exit(1); }
process.stdout.write(JSON.stringify(issues.length === 1 ? ans(issues[0]) : { owners: issues.map((n) => Object.assign({ issue: Number(n) }, ans(n))) }) + "\\n");
`);
// peer-msg stub: `verify` exits with peer.json's exit (default 0); every call is logged.
const PEER_STUB = path.join(TMP, "peer-msg-stub.js");
fs.writeFileSync(PEER_STUB, `"use strict";
const fs = require("fs"); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(TMP, "peer-calls.jsonl"))}, JSON.stringify(a) + "\\n");
let c = {}; try { c = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(TMP, "peer.json"))}, "utf8")); } catch (_e) {}
const i = a.indexOf("--msg-id"); const id = i >= 0 ? a[i + 1] : null;
if (c.expectMsgId && id !== c.expectMsgId) process.exit(4);
process.exit(Number(c.exit || 0));
`);

const REPO_URL = "https://github.com/example/repo";
const issueJson = (n, state, url) => JSON.stringify({ number: n, state, url: url || `${REPO_URL}/issues/${n}`, title: `t${n}` });
// gh: 21 OPEN; 22 CLOSED; 23 in another repo; 24 OPEN non-meta; 25 OPEN meta parent; else not found.
const GH_SPEC = { rules: [
  { match: "^repo view.*--jq", stdout: "example/repo" },
  { match: "^repo view", stdout: { nameWithOwner: "example/repo", url: REPO_URL } },
  { match: "^issue view 24 .*labels", stdout: "false\nfalse" },
  { match: "^issue view 25 .*labels", stdout: "true\ntrue" },
  { match: "^issue view 21( |$)", stdout: issueJson(21, "OPEN") },
  { match: "^issue view 22( |$)", stdout: issueJson(22, "CLOSED") },
  { match: "^issue view 23( |$)", stdout: issueJson(23, "OPEN", "https://github.com/other/elsewhere/issues/23") },
  { match: "^issue view 24( |$)", stdout: issueJson(24, "OPEN") },
  { match: "^issue view 25( |$)", stdout: issueJson(25, "OPEN") },
], fallback: { stderr: "GraphQL: Could not resolve to an issue or pull request", exit: 1 } };
const gh = makeStubGh(path.join(TMP, "gh"), GH_SPEC);

let n = 0;
// world(entries) -> { dir, notes, sid, keys } — a fresh git dir (origin = example/repo) with notes.
// entries: [{ t: title, s: severity, sec?: section, extra?: markers }]; keys[t] = findingKey.
function world(entries) {
  const dir = path.join(TMP, `w${++n}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  spawnSync("git", ["-C", dir, "remote", "add", "origin", `${REPO_URL}.git`]);
  const bySec = {};
  for (const e of entries) {
    const sec = e.sec || "BugsFound";
    const sev = e.s ? ` <!-- severity: ${e.s} -->` : "";
    (bySec[sec] = bySec[sec] || []).push(`- ${e.t}${sev}${e.extra || ""} <!-- pr-scope: other -->`);
  }
  let text = "# Worktree Notes\n";
  for (const [sec, ls] of Object.entries(bySec)) text += `\n## ${sec}\n${ls.join("\n")}\n`;
  const notes = path.join(dir, "WORKTREE_NOTES.md");
  fs.writeFileSync(notes, text);
  const { findingKey } = require(path.join(ROOT, "hooks", "lib", "finding-approval.js"));
  const keys = {};
  for (const e of entries) keys[e.t] = findingKey(e.sec || "BugsFound", e.t);
  return { dir, notes: fwd(notes), sid: `3198c0de-0000-4000-8000-${String(n).padStart(12, "0")}`, keys };
}

function setPm(map) { fs.writeFileSync(path.join(TMP, "pm-owners.json"), JSON.stringify(map || {})); }
function setPeer(c) { fs.writeFileSync(path.join(TMP, "peer.json"), JSON.stringify(c || {})); }
const readLog = (name) => {
  const p = path.join(TMP, name);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const resetLogs = () => { for (const f of ["pm-calls.jsonl", "peer-calls.jsonl"]) fs.rmSync(path.join(TMP, f), { force: true }); gh.resetCalls(); };

function consult(w, verb, args) {
  const env = Object.assign({}, process.env, gh.env, { PM_STATE_BIN: fwd(PM_STUB), PEER_MSG_BIN: fwd(PEER_STUB) });
  const r = spawnSync(process.execPath, [BIN, "consult", verb, w.notes].concat(args || []), { cwd: w.dir, encoding: "utf8", timeout: 60000, env });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", all: `${r.stdout || ""}${r.stderr || ""}` };
}
// kv(stdout) -> { NAME: value } of the KEY=VALUE lines.
function kv(out) {
  const o = {};
  for (const l of out.split(/\r?\n/)) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) o[m[1]] = m[2]; }
  return o;
}
// lastJson(stdout) -> the last stdout line parsed as JSON, or throws with the raw output.
function lastJson(out) {
  const ls = out.split(/\r?\n/).filter((l) => l.trim());
  try { return JSON.parse(ls[ls.length - 1]); } catch (_e) { throw new Error(`stdout is not a JSON line: ${out.slice(0, 600)}`); }
}
const prepare = (w, closes) => consult(w, "prepare", ["--session", w.sid, "--closes", closes === undefined ? "" : closes]);
function writeAck(w, name, lines) {
  const p = path.join(w.dir, name);
  fs.writeFileSync(p, ["[peer-ack v1]"].concat(lines).join("\n") + "\n");
  return fwd(p);
}
// resolveWith(w, selfLines, reply?) — prepare must have run; reply = { lines, msgId }.
function resolveWith(w, selfLines, reply) {
  const args = ["--session", w.sid, "--self-file", writeAck(w, "self.txt", selfLines)];
  if (reply) args.push("--reply-file", writeAck(w, "reply.txt", reply.lines), "--msg-id", reply.msgId || "11111111-2222-4333-8444-555555555555");
  return consult(w, "resolve", args);
}
const singles = (w, titles) => titles.map((t) => `single ${w.keys[t]}`);
const recordPath = (w) => path.join(process.env.WORKFLOW_PLANS_DIR, `${w.sid}-followup-consult.json`);
const argStr = (o) => [].concat(o.issueCreateArgs || []).join(" ");
const optKeys = (o) => [].concat(o.keys || []).slice().sort();
// questions(d) -> the dialog's questions array (the AskUserQuestion shape is assumed).
const questions = (d) => (Array.isArray(d.questions) ? d.questions : []);
const allOptions = (d) => questions(d).reduce((a, q) => a.concat(q.options || []), []);
// #3329: the dialog's approvals live in the issued record, not in its labels.
const issuedPath = (w) => path.join(process.env.WORKFLOW_STATE_DIR, `${w.sid}.finding-filing-issued`);
// issuedOf(w) -> the record of the last dialog printed for w.
function issuedOf(w) {
  assert.ok(fs.existsSync(issuedPath(w)), "printing the dialog writes its issued record");
  return JSON.parse(fs.readFileSync(issuedPath(w), "utf8").split("\n").filter(Boolean).pop());
}
// approvals(w, d) -> [{ label, approve, keys }] for every option of the printed dialog, in order.
function approvals(w, d) {
  const issued = issuedOf(w);
  assert.deepStrictEqual(issued.questions, questions(d), "the issued record holds the printed questions");
  return questions(d).flatMap((q, i) => q.options.map((o, j) => ({ label: o.label, ...issued.approvals[i][j] })));
}

module.exports = {
  ROOT, TMP, PM_NAME, PM_ID, OWNER, PM_SID, fwd, world, setPm, setPeer, readLog, resetLogs, consult, kv, lastJson,
  prepare, writeAck, resolveWith, singles, recordPath, argStr, optKeys, questions, allOptions, issuedPath, issuedOf, approvals, gh,
};
