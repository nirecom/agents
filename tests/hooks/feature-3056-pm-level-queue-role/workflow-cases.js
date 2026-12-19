"use strict";
// The workflow route of tests/hooks/feature-3056-pm-level-queue-role.js (#3056 p3 R2-5): a workflow session's once
// payload after a compaction still comes as before, through the #3019 world (fake gh resolving the owner PM). No case
// markers. Regression guard: it passes before R2 as well.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const W8 = require("../feature-3019-pm-instructions/world");

exports.workflowOnce = () => {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pml-queue-role-wf-"));
  after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* Windows may hold it */ } });
  const S = W8.makeShared(TMP);
  const w = W8.makeWorld(S, "pml-queue-role");
  const env = { AGENTS_STATE_DIR: path.join(TMP, "agents-state"), CONV_LANG: "english" };
  let tu = 0;
  const fire = (sid, event, over) => w.hook(event === "PostCompact" ? "post-compact.js" : event === "SessionStart" ? "session-start.js" : "conv-lang-reinject.js",
    sid, event, env, Object.assign(event === "PostToolUse" ? { tool_name: "Bash", tool_use_id: `toolu_qrwf_${++tu}` } : {}, over));
  test("R2 workflow session: after a compaction the once payload still names the session's PM (regression)", () => {
    const pmSid = W8.P.uuid(0x30560900);
    const wf = W8.P.uuid(0x30560901);
    w.pm(pmSid, W8.P.pm({ id: "pm-pmlqrwfaa", name: "PM-qrwf", issues: [6290] }));
    w.plain(wf);
    w.intent(wf, ["#6290"]);
    fs.appendFileSync(path.join(S.transcripts, `${wf}.jsonl`), "x".repeat(5000));
    fire(wf, "SessionStart", { source: "startup" });
    fire(wf, "PostToolUse");
    fire(wf, "PostCompact");
    const r = fire(wf, "PostToolUse");
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(r.ctx.includes("[pm-instructions role=workflow"), `no workflow once payload: ${r.ctx.slice(0, 300)}`);
    assert.ok(r.ctx.includes("PM-qrwf"), `the PM of the closes issue is not named: ${r.ctx.slice(0, 300)}`);
  });
};
