"use strict";
// bin/pm-destination as a child process: key lines, candidate lines and exit codes 0 / 1 / 2 / 3.
const fs = require("node:fs");
const path = require("node:path");
const X = require("./ctx");

const { P, CLI, bytes, idsOf, runCli, brief } = X;
const KEYS = ["DESTINATION", "PM_ID", "PM_NAME", "PM_SESSION_ID", "REASON", "RECORDED", "ROW"];
const CLI_BOUND_MS = 15000;

function register({ test, assert, F }) {
  const answer = (r, code, want) => {
    assert.strictEqual(r.code, code, brief(r));
    assert.deepStrictEqual(Object.keys(r.keys).sort(), KEYS, `every key line on exit ${code}: ${brief(r)}`);
    for (const [k, v] of Object.entries(want)) assert.strictEqual(r.keys[k], v, `${k}: ${brief(r)}`);
  };
  const named = (p, row, recorded) => ({ DESTINATION: "pm", ROW: String(row), PM_ID: p.id || "", PM_NAME: p.name, PM_SESSION_ID: p.session_id, RECORDED: recorded });
  const NOBODY = { PM_ID: "", PM_NAME: "", PM_SESSION_ID: "", RECORDED: "no" };

  test("C1 nobody and one candidate exit 0 without a record, under the 15 s lookup bound", () => {
    const A = F.pm("PM-alpha");
    F.setOwners({ 3901: null, 3902: A });
    const none = F.target([3901]);
    answer(runCli(["--session", none]), 0, Object.assign({ DESTINATION: "none", ROW: "2" }, NOBODY));
    const one = F.target([3902]);
    F.clearLog();
    answer(runCli(["--session", one]), 0, named(A, 2, "no"));
    assert.deepStrictEqual(F.batchCalls().map((c) => c.timeoutMs), [CLI_BOUND_MS]);
    assert.deepStrictEqual([bytes(none), bytes(one)], [null, null]);
  });
  test("C2 several candidates: exit 3 with one line each; the shown argument picks and records, the next run repeats it", () => {
    const A = F.pm("PM-alpha");
    const B = F.pm("PM-beta");
    F.setOwners({ 3901: A, 3902: B });
    const sid = F.target([3901, 3902]);
    const ask = runCli(["--session", sid]);
    answer(ask, 3, Object.assign({ DESTINATION: "ask", ROW: "5", REASON: "several-assigned-pms" }, NOBODY));
    assert.deepStrictEqual(ask.cands.map((c) => c[0]), [1, 2], brief(ask));
    assert.deepStrictEqual(ask.cands.map((c) => c.slice(1)).sort(), [[A.id, A.name, `--pm ${A.id}`], [B.id, B.name, `--pm ${B.id}`]].sort(), brief(ask));
    assert.strictEqual(bytes(sid), null);
    const pick = ask.cands.find((c) => c[1] === B.id)[3].split(" ");
    answer(runCli(["--session", sid, ...pick]), 0, named(B, 3, "yes"));
    assert.deepStrictEqual(JSON.parse(bytes(sid)).candidate_ids, idsOf(A, B));
    const again = runCli(["--session", sid]);
    answer(again, 0, { DESTINATION: "pm", ROW: "4", PM_SESSION_ID: B.session_id });
    answer(runCli(["--session", sid, "--pm", "PM-alpha"]), 0, named(A, 3, "yes"));
    assert.strictEqual(JSON.parse(bytes(sid)).pm_id, A.id);
  });
  test("C3 --once goes to the PM and records nothing", () => {
    const A = F.pm("PM-alpha");
    const B = F.pm("PM-beta");
    F.setOwners({ 3901: A, 3902: B });
    const sid = F.target([3901, 3902]);
    answer(runCli(["--session", sid, "--pm", B.id, "--once"]), 0, { DESTINATION: "pm", PM_SESSION_ID: B.session_id, RECORDED: "no" });
    assert.strictEqual(bytes(sid), null);
  });
  test("C4 an id-less candidate is listed as - with --pm-session, and that argument picks it unrecorded", () => {
    const A = F.pm("PM-alpha");
    const N = Object.assign(F.pm("PM-noid"), { id: null });
    F.setOwners({ 3901: A, 3902: N });
    const sid = F.target([3901, 3902]);
    const ask = runCli(["--session", sid]);
    answer(ask, 3, { DESTINATION: "ask", ROW: "1", REASON: "pm-id-missing" });
    const line = ask.cands.find((c) => c[2] === N.name);
    assert.deepStrictEqual(line && line.slice(1), ["-", N.name, `--pm-session ${N.session_id}`], brief(ask));
    answer(runCli(["--session", sid, ...line[3].split(" ")]), 0, named(N, 1, "no"));
    assert.strictEqual(bytes(sid), null);
  });
  test("C5 same-named candidates: the name is refused with exit 3, the id works", () => {
    const A = F.pm("PM-same");
    const B = F.pm("PM-same");
    F.setOwners({ 3901: A, 3902: B });
    const sid = F.target([3901, 3902]);
    answer(runCli(["--session", sid, "--pm", "PM-same"]), 3, Object.assign({ DESTINATION: "ask", REASON: "pm-name-ambiguous" }, NOBODY));
    assert.strictEqual(bytes(sid), null);
    answer(runCli(["--session", sid, "--pm", B.id]), 0, named(B, 3, "yes"));
  });
  test("C6 a failed lookup exits 3 with lookup-failed and no candidate line", () => {
    F.setOwners({ 3901: F.pm("PM-alpha") });
    F.setBatchFailure("timeout");
    const r = runCli(["--session", F.target([3901])]);
    answer(r, 3, Object.assign({ DESTINATION: "ask", ROW: "1", REASON: "lookup-failed" }, NOBODY));
    assert.deepStrictEqual(r.cands, []);
  });
  test("C7 --audit-run: exit 0 with the run's PM, exit 3 without a destination, no record either way", () => {
    const A = F.pm("PM-alpha");
    F.setOwners({ 3901: A });
    const sid = F.target([3901]);
    const run = F.arm(sid);
    answer(runCli(["--session", sid, "--audit-run", run]), 3, Object.assign({ DESTINATION: "ask", REASON: "run-destination-missing" }, NOBODY));
    F.dest(sid, run, A.session_id);
    answer(runCli(["--session", sid, "--audit-run", run]), 0, named(A, 2, "no"));
    assert.strictEqual(bytes(sid), null);
  });
  const S = ["--session", "fixture-session"];
  const USAGE = [
    { name: "no --session", args: [] },
    { name: "--session without a value", args: ["--session"] },
    { name: "--pm with --pm-session", args: [...S, "--pm", "pm-aaaaaaaaaa", "--pm-session", "s2"] },
    { name: "--audit-run with --pm", args: [...S, "--audit-run", "run-1", "--pm", "pm-aaaaaaaaaa"] },
    { name: "--audit-run with --pm-session", args: [...S, "--audit-run", "run-1", "--pm-session", "s2"] },
    { name: "--audit-run with --once", args: [...S, "--audit-run", "run-1", "--once"] },
    { name: "--once without a choice", args: [...S, "--once"] },
    { name: "--pm without a value", args: [...S, "--pm"] },
    { name: "an unknown flag", args: [...S, "--bogus"] },
  ];
  test("C8 usage errors exit 2 without a DESTINATION line", () => {
    for (const { name, args } of USAGE) {
      const r = runCli(args);
      assert.strictEqual(r.code, 2, `${name}: ${brief(r)}`);
      assert.strictEqual(r.keys.DESTINATION, undefined, `${name}: ${brief(r)}`);
      assert.ok(r.err.trim() !== "", `${name}: the reason is on stderr`);
    }
  });
  test("C8b a session id that is a path names no destination: exit 1 or 2", () => {
    assert.ok(fs.existsSync(CLI), "bin/pm-destination does not exist yet");
    const r = runCli(["--session", "../x", "--pm", "pm-aaaaaaaaaa"]);
    assert.ok([1, 2].includes(r.code) && r.keys.DESTINATION === undefined, brief(r));
  });
  test("C9 an internal failure exits 1 and names no destination", () => {
    assert.ok(fs.existsSync(CLI), "bin/pm-destination does not exist yet");
    F.setOwners({ 3901: F.pm("PM-alpha") });
    const r = runCli(["--session", F.target([3901])], { preloads: [path.join(__dirname, "resolve-throw-preload.js")] });
    assert.strictEqual(r.code, 1, brief(r));
    assert.ok(!["pm", "none"].includes(r.keys.DESTINATION), brief(r));
    assert.match(r.err, /fixture internal failure/, brief(r));
  });
}

module.exports = { register };
