"use strict";
// The way through the review step of the issue-create driver (#3342), one helper per phase; used by
// feature-3342-review-switch.js and its pm-contact.js on the world of the IC tests. No case markers.
//   review-pm --result listed --input <ListAgents output> | failed; review-pick --result answered --input <PM name>
//   review-sent --result ok | failed; review-reply --result received --input <the message> | timeout
//   review-agent --result done | failed; unreviewed --result approved | declined
// The list of agents is asked for first; the PM is picked after it when several are in charge.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");

const LIST = "fixture list of agents\n";

module.exports = (T) => {
  const noHalt = (r) => assert.ok(r.code === 0 && !["stop", "blocked"].includes(r.kv.ACTION), r.show);
  // exchange(f) -> the material and the reply path of the one open request.
  function exchange(f) {
    const files = T.exchangeFiles(f).map((n) => path.join(T.plansDir, n));
    const material = files.find((n) => n.endsWith("-material.md"));
    assert.ok(files.length === 1 && material, `one request is open at a time: ${files}`);
    return { material, reply: material.replace(/material\.md$/, "reply.json") };
  }
  // surveyedFor(f): the answer to a finished survey.
  function surveyedFor(f) {
    H.assertAction(T.start(f), "launch-worker");
    return T.at(f, "survey", "complete", T.survey(f));
  }
  // toSend(f): a PM was found, the list of agents is asked for and handed in.
  function toSend(f) {
    const r = surveyedFor(f);
    H.assertAction(r, "run");
    T.assertNoFiling(r);
    assert.ok(r.steps.some((s) => s.includes("ListAgents")), r.show);
    return T.at(f, "review-pm", "listed", LIST);
  }
  function toWait(f) {
    noHalt(toSend(f));
    const r = T.at(f, "review-sent", "ok");
    noHalt(r);
    return r;
  }
  function withPm(staged = {}) {
    const f = T.fixture();
    T.pm.found();
    T.stage(f, { final: {}, gate: "no", ...staged });
    return f;
  }
  const timerOf = (r) => T.named(r).filter((c) => c.tool === "peer-msg" && c.args[0] === "timer");
  // guardOf(r) -> how often r prints the sentinels that hold the stop guard for the wait and let it go.
  const guardOf = (r) => ["PAUSE", "RESUME"].map((k) => r.cmds.filter((c) => c.command.includes(`<<WORKFLOW_NEXT_STEP_${k}: `)).length);
  // answers(f, o): the reply file and the message of the PM arrive; o.msg / o.from forge the message.
  function answers(f, o) {
    fs.writeFileSync(exchange(f).reply, "{}");
    return T.at(f, "review-reply", "received", T.peer.ack(o));
  }
  // assertUnreviewed(r, f): the one question about filing without a review; the gate was never asked.
  function assertUnreviewed(r, f) {
    T.assertDialog(r, f, T.CONFIRM, "confirm-gate", { flags: { "--reasons": "G4" } });
    assert.ok(T.named(r)[0].args.includes("--unreviewed"), r.show);
    assert.deepStrictEqual(T.gate.calls(), [], "the gate would spend the normal approval and defer a HIGH finding");
  }
  return { LIST, noHalt, exchange, surveyedFor, toSend, toWait, withPm, timerOf, guardOf, answers, assertUnreviewed };
};
