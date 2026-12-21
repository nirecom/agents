"use strict";
// Tests: hooks/confirm-checkpoint.js, hooks/lib/presentation-state.js
// Tags: TL2, hooks, stop-hook, pre-tool-use, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: what the state file keeps of a shown line. A local path line stands for the content the Stop hook
// saw. A broken state file refuses the echo; the Stop hook discards it and asks the shown line for its sentinel.
// TL3 gap (what this test does NOT catch):
// - the line as a real claude turn writes it, and the approval dialog itself
// Closest-to-action mitigation: the registered hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T13-a-local-path-line-stands-for-the-content-the-stop-hook-saw", "hooks/confirm-checkpoint.js");
each("T13", X.PLANS, "a local path line was shown, then the file changed -> the echo is refused with the present line", async (m) => {
  const s = X.planScene(m, { unprovisioned: true });
  await J.present(s, "T13 setup", X.cliLine(s));
  fs.writeFileSync(s.file, X.body(m, s.sid, "rewritten after the presentation"));
  X.settlePlanAudit(s);
  J.deniedWithLine(s, await X.echo(s), "T13 local path");
});
caseEnd();

// filesUnder(dir) -> {path: mtime+size}: the state files the hook itself left are found, never assumed.
function filesUnder(dir, out) {
  const acc = out || {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, acc);
    else { const st = fs.statSync(p); acc[p] = `${st.mtimeMs}/${st.size}`; }
  }
  return acc;
}
// presentThenBreak(s): presented, then every approval state file that presentation left is made unreadable.
async function presentThenBreak(s) {
  const text = X.cliLine(s);
  const before = filesUnder(process.env.WORKFLOW_STATE_DIR);
  await J.present(s, "T10 setup", text);
  const now = filesUnder(process.env.WORKFLOW_STATE_DIR);
  const mine = Object.keys(now).filter((p) => now[p] !== before[p] && p.includes(s.sid) && path.basename(p) !== `${s.sid}.json` && !/\.jsonl$/.test(p));
  assert.ok(mine.length > 0, "T10 setup: the Stop hook left a state file");
  for (const p of mine) fs.writeFileSync(p, "{ broken");
}
caseBegin("T10-a-broken-state-file-is-discarded-and-the-line-asked-for-its-sentinel", "hooks/stop-confirm-plan-guard/ending.js");
each("T10", X.ALL, "the approval state file is broken, the line shown -> the sentinel, and the echo reaches the dialog", async (m) => {
  const s = X.scene(m);
  await presentThenBreak(s);
  X.newTurn(s);
  await J.present(s, "T10 state file", X.cliLine(s));
  J.dialog(await X.echo(s), "T10 state file (echo)");
});
caseEnd();

caseBegin("T10-a-broken-state-file-refuses-the-echo", "hooks/lib/presentation-state.js");
each("T10", X.ALL, "the approval state file is broken -> the echo is refused with the present line", async (m) => {
  const s = X.scene(m);
  await presentThenBreak(s);
  J.deniedWithLine(s, await X.echo(s), "T10 broken state");
});
caseEnd();
