"use strict";
// #2791 cases: the receipt's identity is the plan
// as it was when its URL line was shown, not as it is at Stop. An edit after the URL line is denied at
// CONFIRM on both the readable-tail and the undecidable path; an edit before the URL line passes on
// both; the Stop hashes and resolves no link itself (spy on computeContentSha / linkForFile).
// The edit between the URL line and the Stop is replayed by the fixture (the after-write path run as
// a child, then the Stop); real PostToolUse / Stop ordering is not covered.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const PRF = require("../../lib/presentation-record-fixture");
const H = require("../feature-2811-confirm-continue-active/helpers");
const PCAS = require("../../lib/pre-confirm-audit-settle");
const { R } = PRF;
const { U, A, T, W, TR } = R;
const SPY = path.join(__dirname, "stop-spy-preload.js");
const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };
const MODES = ["readable", "undecidable"];

let tag = 9791;
// edit(s, n): a tool edit of the outline, its after-write (records a version) and the audit settled
// again on the new content, so the turn stays a plan presentation turn.
function edit(s, n) {
  fs.appendFileSync(s.plan, `\nedit ${n}\n`);
  const aw = PRF.afterWrite(s.sid, "outline");
  assert.equal(aw.rc, 0, `after-write driver exit ${aw.rc}: ${aw.err}`);
  PCAS.trySettle(s.sid, "outline", "CONTINUE");
}

// scene(when, mode, o) -> {s, st}: one prompt turn presenting the outline through bin/plan-link and
// closing on its line at anchorTs; `when` puts one plan edit "before" the plan-link run or "after"
// the closing line (before the Stop). mode "readable": the transcript holds the closing entry;
// "undecidable": it ends mid-turn and only last_assistant_message closes on the line.
function scene(when, mode, o) {
  const s = R.sessionAt("outline", { tag: ++tag });
  PRF.newPromptTurn(s.sid);
  const t0 = new Date().toISOString();
  PRF.sleepMs(25);
  if (when === "before") { edit(s, "before"); PRF.sleepMs(25); }
  const pv = PRF.presentVia(s, ["outline"]);
  PRF.sleepMs(25);
  const anchorTs = new Date().toISOString();
  PRF.sleepMs(25);
  if (when === "after") edit(s, "after");
  R.turnMarker(s.sid, "outline", s.plan);
  const head = [PRF.stamped(U("write the plan", "u-prompt"), t0), PRF.stamped(A("a-w0", W(s.plan, "w0")), t0), PRF.stamped(TR("w0", "u-tr0"), t0)];
  const opts = Object.assign({}, (o && o.stop) || {});
  let tp;
  if (mode === "readable") {
    tp = R.writeTranscript(s.sid, head.concat([PRF.stamped(A("a-anchor", T(pv.close)), anchorTs)]));
    opts.last = pv.close;
  } else {
    tp = R.writeTranscript(s.sid, head.concat(H.MID.map((e) => PRF.stamped(e, anchorTs))));
    opts.last = H.relinked(pv.close);
  }
  return { s, st: H.stopOf(s, tp, opts), pv };
}

function editAfterDenied(mode) {
  const { s, st } = scene("after", mode);
  const e = R.echo(s.sid, "outline");
  assert.ok(e.denied && !e.dialog, `CONFIRM reached the dialog on content never presented: stop rc=${st.rc} out=${st.out} echo=${show(e.json)}`);
  if (mode === "readable") assert.match(show(e.json), /\(content\)/, `readable path denies with cause content: ${show(e.json)}`);
}

function editBeforePasses(mode) {
  const { s, st } = scene("before", mode);
  const e = R.echo(s.sid, "outline");
  assert.ok(e.dialog && !e.denied, `CONFIRM denied a plan shown as it is: stop rc=${st.rc} out=${st.out} echo=${show(e.json)}`);
}

function afterWriteAppendsVersion() {
  const { s } = scene("after", "readable");
  const rec = PRF.readRecord(s.sid, "outline");
  assert.ok(rec && Array.isArray(rec.versions), `no outline presentation record: ${PRF.recordFiles(s.sid).join(",")}`);
  assert.ok(rec.versions.length >= 2, `versions: ${show(rec.versions)}`);
  assert.ok(new Set(rec.versions.map((v) => show(v.identity))).size >= 2, `the edit did not change the recorded identity: ${show(rec.versions)}`);
}

// spyControl(dir): the preload logs both functions when a child calls them.
function spyControl(dir) {
  const log = path.join(dir, `spy-control-${process.pid}.log`);
  const s = R.sessionAt("outline", { tag: ++tag });
  const code = `const p=require(${JSON.stringify(path.join(PRF.ROOT, "hooks/lib/plan-link.js"))});` +
    `const c=require(${JSON.stringify(path.join(PRF.ROOT, "hooks/workflow-state/completion-approval.js"))});` +
    `p.linkForFile(${JSON.stringify(s.plan)});c.computeContentSha(${JSON.stringify(s.plan)});`;
  const env = R.envFor({ env: { CC_SPY_LOG: log } });
  env.NODE_OPTIONS = R.nodeOptions([R.PRELOAD, SPY]);
  const r = require("node:child_process").spawnSync(process.execPath, ["-e", code], { env, encoding: "utf8", timeout: 60000, cwd: R.TDIR });
  assert.equal(r.status, 0, r.stderr);
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).sort() : [];
  assert.deepEqual(calls, ["computeContentSha", "linkForFile"]);
}

function stopComputesNothing(dir, mode) {
  const log = path.join(dir, `spy-${mode}-${process.pid}.log`);
  const { st } = scene("before", mode, { stop: { pre: [SPY], env: { CC_SPY_LOG: log } } });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  // Control: the spy is live in the Stop child (the preload ran and the hook settled).
  assert.ok(st.rc === 0 || st.rc === 2, `stop rc=${st.rc} err=${st.err}`);
  assert.deepEqual(calls, [], `Stop-time calls: ${calls.join(", ")}`);
}

module.exports = { MODES, editAfterDenied, editBeforePasses, afterWriteAppendsVersion, spyControl, stopComputesNothing };
