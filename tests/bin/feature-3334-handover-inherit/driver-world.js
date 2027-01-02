"use strict";
// The resume-session driver cases of feature-3334-handover-inherit.js, on the skill-driver harness of #3331 with a
// stubbed bin/resume-session-detect. Not a test on its own; no case markers.

const assert = require("node:assert");
const H = require("../../skills/feature-3331-drivers/harness");
const { makeParts, val } = require("../../skills/feature-3331-drivers-upkeep/parts");

const W = H.makeWorld();
const P = makeParts(W, ["resume-session"], {
  detect: { rel: "bin/resume-session-detect", writes: (a) => a.includes("--from") && !a.includes("--check") },
  duties: { rel: "bin/pm-instructions", writes: () => true },
});
const OLD = "11111111-2222-4333-8444-555555555555";
const TICKET = "77777777-2222-4333-8444-555555555555";
const TREE = "/srv/a tree";
const CHECK = ["--from", OLD, "--ticket", TICKET, "--check"];
const ADOPT = ["--from", OLD, "--ticket", TICKET];

// session(o) -> sid; o.check is what the check answers, o.worktree the live linked worktree of the session-upstream.
function session(o = {}) {
  P.answers({ detect: [
    Object.assign({ match: "--check$", stdout: "{}\n" }, o.check),
    { match: "^--classify-cwd", stdout: `${JSON.stringify({ classification: o.worktree ? "live-linked-worktree" : "main-worktree", worktree_path: o.worktree || null })}\n` },
    { match: "^--from", stdout: "{}\n" },
  ] });
  return W.session("workflow_init");
}
const at = (sid, point, ...more) => P.drive("resume-session", ["--at", point, "--session", sid, ...more], { env: { CLAUDE_CODE_SESSION_ID: sid } });
const begin = (sid, result = `${OLD}:${TICKET}`) => at(sid, "ticket", "--result", result);
const ran = (r) => r.did.map((c) => c.args);

function assertAdopts(sid, r) {
  H.assertAction(r, "run");
  const did = P.play(r, { env: { CLAUDE_CODE_SESSION_ID: sid } }).did;
  assert.deepStrictEqual(did[0].args, ADOPT);
  assert.strictEqual(did.filter((c) => c.name === "detect").length, 1);
}

function adoptsInPlace() {
  const sid = session();
  const r = begin(sid);
  assert.deepStrictEqual(ran(r), [CHECK, ["--classify-cwd", OLD]], r.show);
  assertAdopts(sid, r);
}
function entersFirst() {
  const sid = session({ worktree: TREE });
  const r = begin(sid);
  H.assertAction(r, "enter");
  assert.strictEqual(val(r, "WORKTREE_PATH"), TREE);
  assertAdopts(sid, at(sid, "entered"));
}
function stopsOnCheck() {
  const r = begin(session({ check: { exit: 1, stdout: "", stderr: "ticket-expired" } }));
  H.assertHalt(r, "stop");
  assert.match(r.show, /ticket-expired/);
  assert.deepStrictEqual(ran(r), [CHECK]);
}
// Refused before the detect command is asked anything; the valid form shows that the stub would have recorded it.
function refusesInput() {
  for (const result of [OLD, `:${TICKET}`, `../x:${TICKET}`, `${OLD}:`, `${OLD}:$(id)`, `${OLD}:7`]) {
    const r = begin(session(), result);
    if (r.code === 0) H.assertHalt(r, "blocked");
    else assert.deepStrictEqual([r.code, r.out], [2, ""], r.show);
    assert.deepStrictEqual(ran(r), [], result);
  }
  assert.deepStrictEqual(ran(begin(session()))[0], CHECK);
}

module.exports = { adoptsInPlace, entersFirst, stopsOnCheck, refusesInput, cleanup: W.cleanup };
