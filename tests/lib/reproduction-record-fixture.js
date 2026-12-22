"use strict";
// tests/lib/reproduction-record-fixture.js
// Tests: tests/lib/reproduction-record-fixture.js
// Tags: test-infrastructure, shared-lib, reproduction-evidence, waiver, fixture, scope:common
// #3229: a reproduction record and its state annotation in the shape `reproduction-evidence run` leaves them,
// and an accepted waiver, without running a script. The caller pins WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR.
// CLI (for bash tests): node reproduction-record-fixture.js bind <sid> | waive <sid> <reason>
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const io = () => require(path.join(ROOT, "hooks/workflow-state/state-io"));
const recordFile = (sid) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-reproduction-evidence.md`);
const seqOf = (sid) => io().readState(sid).steps.write_code.updated_seq;
const event = (e) => Object.assign({ provenance: "observed", origin: "fixture" }, e);

// newSession(sid, {branch, signal, cwd}): write_code complete; branch and signal decide whether it is a bug fix.
function newSession(sid, o) {
  const a = Object.assign({ branch: "fix/3229-demo", cwd: process.cwd() }, o);
  io().writeState(sid, io().createInitialState(sid, { cwd: a.cwd, git_branch: a.branch }));
  const ev = [{ kind: "step_status", step: "write_code", status: "in_progress" }, { kind: "step_status", step: "write_code", status: "complete" }];
  if (a.signal) ev.push({ kind: "step_annotation", step: "branching_complete", key: "bugfix_signal", value: a.signal });
  io().appendEvents(sid, ev.map(event));
  return sid;
}
// entry({exit, stdout, head, seq, at}): one record entry; the fence is longer than any backtick run inside.
function entry(o) {
  const a = Object.assign({ exit: 0, stdout: "", head: HEAD, seq: 0, at: new Date().toISOString() }, o);
  const fenced = (t) => {
    const f = "`".repeat(Math.max(3, ...(t.match(/`+/g) || []).map((r) => r.length + 1)));
    return `${f}\n${t.replace(/\n$/, "")}\n${f}`;
  };
  return [`## Reproduction run ${a.at}`, "", "- script: repro.sh", `- started: ${a.at}`, `- ended: ${a.at}`, `- exit_code: ${a.exit}`,
    "- timed_out: no", `- head: ${a.head}`, "- diff_hash: d", `- write_code_updated_seq: ${a.seq}`, "", "### Script", "", fenced("exit 0"), "",
    "### stdout", "", fenced(a.stdout), "", "### stderr", "", fenced(""), "", ""].join("\n");
}
// annotate(sid, over): binds the record file as it is now to the current write_code; over replaces fields
// (a field set to undefined is dropped).
function annotate(sid, over) {
  const value = Object.assign({ file_sha256: crypto.createHash("sha256").update(fs.readFileSync(recordFile(sid))).digest("hex"),
    write_code_seq: seqOf(sid), head: HEAD, diff_hash: "d", exit_code: 0, at: new Date().toISOString() }, over);
  for (const k of Object.keys(value)) if (value[k] === undefined) delete value[k];
  io().appendEvents(sid, [event({ kind: "step_annotation", step: "write_code", key: "reproduction_evidence", value })]);
}
// record(sid, {exit, stdout, head, at}, over): what one finished run leaves behind.
let clock = Date.parse("2026-12-08T00:00:00.000Z");
function record(sid, o, over) {
  const a = Object.assign({ exit: 0, stdout: "", head: HEAD, at: new Date(clock += 1000).toISOString() }, o);
  fs.mkdirSync(path.dirname(recordFile(sid)), { recursive: true });
  fs.appendFileSync(recordFile(sid), entry(Object.assign({ seq: seqOf(sid) }, a)));
  annotate(sid, Object.assign({ exit_code: a.exit, head: a.head, at: a.at }, over));
}
const waive = (sid, reason) => io().appendEvents(sid, [event({ kind: "step_annotation", step: "write_code", key: "reproduction_waiver",
  value: { reason, at: new Date().toISOString() } })]);

if (require.main === module) {
  const [cmd, sid, arg] = process.argv.slice(2);
  if (cmd === "waive") waive(sid, arg);
  else if (cmd === "bind") {
    // The last entry's own exit line: the one before its `### ` sections, outside every fence.
    const { exits, ats } = topLines(fs.readFileSync(recordFile(sid), "utf8"));
    annotate(sid, { exit_code: exits.at(-1), at: ats.at(-1) });
  } else { process.stderr.write("usage: reproduction-record-fixture.js bind|waive <sid> [reason]\n"); process.exit(2); }
}
// topLines(text): the header and exit lines outside every fence, in file order.
function topLines(text) {
  const exits = [];
  const ats = [];
  let fence = "";
  for (const l of text.split(/\r?\n/)) {
    if (fence) { if (l === fence) fence = ""; continue; }
    if (/^`{3,}$/.test(l)) { fence = l; continue; }
    if (l.startsWith("## Reproduction run ")) ats.push(l.slice("## Reproduction run ".length));
    const m = /^- exit_code: (\d+)$/.exec(l);
    if (m) exits.push(Number(m[1]));
  }
  return { exits, ats };
}
module.exports = { HEAD, recordFile, newSession, entry, annotate, record, waive, seqOf };
