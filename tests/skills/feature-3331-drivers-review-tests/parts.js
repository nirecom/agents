"use strict";
// Shared parts of tests/skills/feature-3331-drivers-review-tests*.js (#3331). No case markers.
// makeReview() -> the review-tests driver in a tree where every CLI it starts is a stub, and at(), a driver
// call that also checks what holds for every output of this fork-run skill.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, make, nodeStub } = require("../feature-3331-drivers-workflow/kit");
const { envStub, assertReaches } = require("../feature-3331-drivers/env-stub");

const WRAPPER = "skills/review-tests/scripts/run-codex-review-loop.sh";
const FALLBACK = "skills/review-tests/scripts/run-fallback-review.sh";
const FP = "0123456789abcdef";
const RETURNED = /<<WORKFLOW_REVIEW_TESTS_(COMPLETE|WARNINGS):/;
const PREFIX = "RUN-IN-MAIN (one standalone Bash call, then next-step): ";
const HALTS = ["stop", "blocked", "ask_user"];
const rel = (name) => `skills/review-tests/scripts/${name}`;
const mainLines = (r) => r.lines.filter((l) => l.startsWith("RUN-IN-MAIN"));
const value = (args, flag) => args[args.indexOf(flag) + 1];

function makeReview() {
  const K = make("review-tests", (W) => ({
    gate: { rel: rel("gate.js"), stub: nodeStub(W, "gate", rel("gate.js")) },
    select: { rel: rel("select-staged-files.sh"), stub: W.script("select") },
    assemble: { rel: "bin/assemble-test-review-input.js", stub: nodeStub(W, "assemble", "bin/assemble-test-review-input.js") },
    wrapper: { rel: WRAPPER, stub: envStub(W, "wrapper") },
    fallback: { rel: FALLBACK, stub: envStub(W, "fallback") },
    fingerprint: { rel: "bin/compute-review-scope-fingerprint.js", stub: nodeStub(W, "fingerprint", "bin/compute-review-scope-fingerprint.js") },
    glossary: { rel: "bin/check-glossary-drift", stub: nodeStub(W, "glossary", "bin/check-glossary-drift") },
    handoff: { rel: "bin/workflow/handoff-append", stub: nodeStub(W, "handoff", "bin/workflow/handoff-append") },
  }));
  const { W, stubs } = K;
  const worktree = path.join(W.tmp, "it's local", "work tree");
  fs.mkdirSync(worktree, { recursive: true });

  // gateSays(sid, o): rows are the HIGH= / JUDGE= / ADVISORY= / NOTE= lines; head replaces the ACTION block.
  function gateSays(sid, { rows = [], head, wt = H.fwd(worktree), exit = 0, stderr = "" } = {}) {
    const top = head || ["ACTION=done", "NEXT_HINT='fixture'", "REASON='gate-checked'"];
    const high = rows.filter((l) => l.startsWith("HIGH=")).length;
    const text = [...top, `WORKTREE=${wt}`, `SESSION=${sid}`, `HIGH_COUNT=${high}`, ...rows, ""].join("\n");
    stubs.gate.set({ match: "", stdout: text, exit, stderr });
  }
  const assembleSays = (scope, o) => stubs.assemble.set(Object.assign({ match: "", stdout: `SCOPE=${scope}\nREASON=fixture-reason\n` }, o));
  const fingerprintSays = (o) => stubs.fingerprint.set(Object.assign({ match: "", stdout: `${FP}\n` }, o));

  // at(): one driver call. A sentinel is only ever handed to the main conversation, on one line, never on a halt.
  function at(sid, point, a, o) {
    const r = K.at(sid, point, a, o);
    assert.ok(mainLines(r).length <= 1, r.show);
    assert.ok(!r.runs.some((c) => c.includes("<<WORKFLOW_")), r.show);
    assert.ok(!r.lines.some((l) => RETURNED.test(l) && !l.startsWith("RUN-IN-MAIN") && !l.startsWith("NEXT_HINT=")), r.show);
    if (HALTS.includes(r.kv.ACTION)) assert.ok(!mainLines(r).some((l) => RETURNED.test(l)), r.show);
    return r;
  }
  // fresh(o): a session whose stubs all succeed; o.rows are gate rows, o.scope the SCOPE of the assembly.
  function fresh({ rows, scope = "full" } = {}) {
    const sid = W.session("review_tests");
    gateSays(sid, { rows });
    stubs.select.set({ stdout: "tests/a.js\nbin/a.js\n" });
    assembleSays(scope);
    fingerprintSays();
    for (const n of ["wrapper", "fallback"]) stubs[n].set({});
    for (const n of ["glossary", "handoff"]) stubs[n].set({ match: "" });
    return sid;
  }
  function started(o) {
    const sid = fresh(o);
    H.assertAction(at(sid, "start"), "run");
    return sid;
  }
  const exit = (sid, rc, text = "REVIEW_LOOP_VERDICT: fixture\n") => at(sid, "exit", { result: rc, input: text });
  const triage = (sid, o) => at(sid, "triage", { input: Object.assign({ rejects: [], fixed: [], drift: [], remaining: [], upstream: [] }, o) });
  function concerned(o) {
    const sid = started(o);
    H.assertAction(exit(sid, 1), "judge");
    return sid;
  }
  // settled(sid, r): the output that carries the result: r itself, or `report` once r's commands were run.
  const settled = (sid, r) => (mainLines(r).length === 0 && r.kv.ACTION === "run" ? at(sid, "report") : r);

  // assertResult(r, warnings): the last line returns COMPLETE (warnings 0) or WARNINGS with that count, nothing
  // else is left to run but the handoff record, and that record is printed or already written.
  function assertResult(r, warnings) {
    assert.strictEqual(r.code, 0, r.show);
    assert.ok(["run", "done"].includes(r.kv.ACTION), r.show);
    const last = r.lines[r.lines.length - 1];
    if (warnings === 0) assert.strictEqual(last, `${PREFIX}echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${FP}>>"`, r.show);
    else {
      const head = `${PREFIX}echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS: fingerprint=${FP} warnings=${warnings}`;
      assert.ok(last.startsWith(head) && /^( [^>"`$\\]*)?>>"$/.test(last.slice(head.length)), r.show);
    }
    assert.ok(K.tools(r).every((t) => t === "bin/workflow/handoff-append"), r.show);
    const written = stubs.handoff.calls().map((a) => `${value(a, "--class")} ${value(a, "--step")} ${value(a, "--key")}`);
    assert.deepStrictEqual([...new Set([...K.handoffs(r), ...written])], ["E review_tests review-tests:sentinel"], r.show);
  }
  // assertCall(r, sid, tool, args): the one command is that script, and run as printed it gets this session.
  function assertCall(r, sid, tool, args) {
    assert.deepStrictEqual(K.named(r).map((c) => [c.kind, c.tool]), [["RUN", tool]], r.show);
    assertReaches(W, K.run.root, r.runs[0], tool === WRAPPER ? stubs.wrapper : stubs.fallback, { sid, args });
  }
  // assertReview(r, sid): the output starts a review: the codex wrapper, or the settled fallback report.
  function assertReview(r, sid, tool = WRAPPER, args = []) {
    H.assertAction(r, "run");
    assertCall(r, sid, tool, args);
  }
  return Object.assign({}, K, { at, assertCall, worktree, gateSays, assembleSays, fingerprintSays, fresh, started, concerned, exit, triage, settled, assertResult, assertReview });
}

module.exports = { H, WRAPPER, FALLBACK, FP, makeReview, mainLines, value };
