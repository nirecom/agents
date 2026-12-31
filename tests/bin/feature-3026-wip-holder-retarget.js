"use strict";
// Tests: bin/lib/resume-session/wip-holder-retarget.js, bin/resume-session-detect
// Tags: TL2, scope:issue-specific, issue-3026, resume-session, wip-state, issue-3396, session-title
// #3026 decision 12: `resume-session-detect --from <up>` moves the WIP holder of each closes issue of the downstream
// from any old id of the chain (the --from id, the upstream's previous_session_ids, its first_session_id) to the
// downstream id. Assumed API: retargetWipHolders({downstreamSid, upstreamSid, cwd, deps: {runWipState(args, {cwd,
// timeout}) -> {status, stdout, stderr}, now()}}) -> {retargeted, unchanged, failed: [{issue, reason}]}; the issue
// list is getClosesIssues(downstreamSid); 20 s per call, 60 s in all, the rest failed with reason "budget". The CLI
// runs wip-state through WIP_STATE_SH (a logging stub here) and prints wip_holder when availability is not none.
// TL3 gap: the real wip-state.sh against a GitHub Projects board is never called (no forge in tests).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wip-retarget-"));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const ROOT = path.resolve(__dirname, "..", "..");
const fx = require("../lib/state-handoff-record-fixture");
const io = require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
const load = (rel) => { try { return require(path.join(ROOT, rel)); } catch (e) { return new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : () => { throw new Error(`cannot load ${rel}: ${e.message}`); }) }); } };
const R = () => load("bin/lib/resume-session/wip-holder-retarget.js");
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const CWD = fs.mkdtempSync(path.join(tmp, "downstream-cwd-"));

let serial = 0;
const sid = (p) => `${p}-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
const intent = (s, issues) => fs.writeFileSync(path.join(PLANS, `${s}-intent.md`), `**Title:** retarget fixture\n\n## Issues\n${issues.map((i) => `- ${i}`).join("\n")}\n`);
// chain(issues) -> {up, down, prev, first}: an upstream with previous_session_ids [prev] and first_session_id first,
// and a downstream; every generation's intent lists issues, so whichever owner the plan resolver picks reads them.
function chain(issues) {
  const c = { up: sid("aaaa0001"), down: sid("bbbb0002"), prev: sid("cccc0003"), first: sid("dddd0004") };
  fx.makeState(c.up, CWD);
  fx.setTopLevel(c.up, { previous_session_ids: [c.prev], first_session_id: c.first });
  io.writeState(c.down, io.createInitialState(c.down, { cwd: CWD, git_branch: "feature/x" }));
  for (const s of [c.up, c.down, c.prev, c.first]) intent(s, issues);
  return c;
}
// fakeWip(holders, opt) -> {deps, calls}: holder <N> answers holders[N] ("" none, null a failure); set fails for
// the numbers in opt.failSet; every call advances the clock by opt.step ms.
function fakeWip(holders, opt) {
  const o = opt || {};
  const calls = [];
  let t = 0;
  const deps = {
    now: () => t,
    runWipState: (args, ro) => {
      calls.push({ args: args.map(String), cwd: ro && ro.cwd, timeout: ro && ro.timeout, at: t });
      t += o.step || 10;
      const n = Number(args[1]);
      if (args[0] === "holder") return holders[n] === null ? { status: 1, stdout: "", stderr: "warn: forge" } : { status: 0, stdout: `${holders[n] || ""}\n`, stderr: "" };
      if (args[0] === "set") return (o.failSet || []).includes(n) ? { status: 1, stdout: "", stderr: "warn: set" } : { status: 0, stdout: "", stderr: "" };
      return { status: 2, stdout: "", stderr: "unexpected verb" };
    },
  };
  return { deps, calls };
}
const num = (x) => (typeof x === "number" ? x : x && x.number !== undefined ? Number(x.number) : Number(String(x).replace(/^.*#/, "")));
const nums = (v) => (Array.isArray(v) ? v.map(num).sort((a, b) => a - b) : v);
const failedOf = (r) => (r.failed || []).map((f) => [num(f.issue), f.reason]).sort((a, b) => a[0] - b[0]);
const sets = (calls) => calls.filter((c) => c.args[0] === "set");
const run = (c, deps) => R().retargetWipHolders({ downstreamSid: c.down, upstreamSid: c.up, cwd: CWD, deps });

caseBegin("wip-holder-retarget-unit", "bin/lib/resume-session/wip-holder-retarget.js");
test("U1 holders on the --from id, a previous id and the first id move to the downstream; another holder is left", () => {
  const c = chain(["#41", "#42", "#43", "other/x#44"]);
  const w = fakeWip({ 41: c.up, 42: c.prev, 43: sid("eeee0005"), 44: c.first });
  const r = run(c, w.deps);
  const moved = Array.isArray(r.retargeted) ? nums(r.retargeted) : r.retargeted;
  assert.deepStrictEqual(moved, Array.isArray(r.retargeted) ? [41, 42, 44] : 3, JSON.stringify(r));
  assert.deepStrictEqual(Array.isArray(r.unchanged) ? nums(r.unchanged) : r.unchanged, Array.isArray(r.unchanged) ? [43] : 1, JSON.stringify(r));
  assert.deepStrictEqual(failedOf(r), [], JSON.stringify(r));
  const s = sets(w.calls);
  assert.deepStrictEqual(s.map((x) => Number(x.args[1])).sort(), [41, 42, 44], JSON.stringify(w.calls));
  for (const x of s) assert.ok(x.args.includes("--session-id") && x.args[x.args.indexOf("--session-id") + 1] === c.down, JSON.stringify(x));
});
test("U2 --repo is passed only for the cross-repo issue; every call runs in the downstream cwd within 20 s", () => {
  const c = chain(["#41", "other/x#44"]);
  const w = fakeWip({ 41: c.up, 44: c.up });
  run(c, w.deps);
  assert.ok(w.calls.length >= 2, JSON.stringify(w.calls));
  for (const x of w.calls) {
    const n = Number(x.args[1]);
    const repo = x.args.includes("--repo") ? x.args[x.args.indexOf("--repo") + 1] : null;
    assert.strictEqual(repo, n === 44 ? "other/x" : null, JSON.stringify(x));
    assert.strictEqual(path.resolve(String(x.cwd)), path.resolve(CWD), JSON.stringify(x));
    assert.ok(typeof x.timeout === "number" && x.timeout > 0 && x.timeout <= 20000, JSON.stringify(x));
  }
  assert.ok(sets(w.calls).some((x) => x.args[1] === "44" && x.args.includes("--repo")), JSON.stringify(w.calls));
});
test("U3 a failed holder read or set is reported per issue and does not stop the others", () => {
  const c = chain(["#41", "#42", "#43"]);
  const w = fakeWip({ 41: null, 42: c.up, 43: c.up }, { failSet: [42] });
  const r = run(c, w.deps);
  assert.deepStrictEqual(failedOf(r).map((f) => f[0]), [41, 42], JSON.stringify(r));
  assert.ok(failedOf(r).every((f) => typeof f[1] === "string" && f[1] !== ""), JSON.stringify(r));
  assert.deepStrictEqual(Array.isArray(r.retargeted) ? nums(r.retargeted) : r.retargeted, Array.isArray(r.retargeted) ? [43] : 1, JSON.stringify(r));
});
test("U4 no closes issue -> no wip-state call and an empty result", () => {
  const c = chain([]);
  const w = fakeWip({});
  const r = run(c, w.deps);
  assert.strictEqual(w.calls.length, 0, JSON.stringify(w.calls));
  assert.deepStrictEqual(failedOf(r), [], JSON.stringify(r));
  assert.ok([0, undefined].includes(Array.isArray(r.retargeted) ? r.retargeted.length : r.retargeted), JSON.stringify(r));
});
test("U4b the closes issue list cannot be read -> one failed entry naming it, no wip-state call", () => {
  const c = chain(["#41"]);
  const w = fakeWip({ 41: c.up });
  const deps = Object.assign({ getClosesIssues: () => { throw new Error("intent unreadable"); } }, w.deps);
  const r = run(c, deps);
  assert.strictEqual(w.calls.length, 0, JSON.stringify(w.calls));
  assert.strictEqual((r.failed || []).length, 1, JSON.stringify(r));
  assert.match(String(r.failed[0].reason), /unreadable/, JSON.stringify(r));
  assert.deepStrictEqual(r.retargeted, [], JSON.stringify(r));
});
test("U5 past the 60 s budget the remaining issues fail with reason budget and no further call is made", () => {
  const c = chain(["#41", "#42", "#43"]);
  const w = fakeWip({ 41: c.up, 42: c.up, 43: c.up }, { step: 30000 });
  const r = run(c, w.deps);
  assert.ok(w.calls.every((x) => x.at < 60000), `a call started past the budget: ${JSON.stringify(w.calls)}`);
  assert.ok(w.calls.every((x) => x.timeout <= Math.min(20000, 60000 - x.at)), JSON.stringify(w.calls));
  const f = failedOf(r);
  assert.ok(f.some((x) => x[0] === 43 && x[1] === "budget"), JSON.stringify(r));
});
caseEnd();

// The CLI: a logging WIP_STATE_SH stub answers `holder 42` with WIP_STUB_HOLDER and logs every call.
const STUB = path.join(tmp, "wip-state-stub.sh");
const LOG = path.join(tmp, "wip-calls.log");
fs.writeFileSync(STUB, '#!/usr/bin/env bash\necho "$*" >> "$WIP_STUB_LOG"\ncase "$1" in holder) echo "$WIP_STUB_HOLDER" ;; esac\nexit 0\n', { mode: 0o755 });
// A failing stub: logs, then exits 1 with a warning when the verb is WIP_STUB_FAIL ("holder" or "set").
const FAIL_STUB = path.join(tmp, "wip-state-fail-stub.sh");
fs.writeFileSync(FAIL_STUB, '#!/usr/bin/env bash\necho "$*" >> "$WIP_STUB_LOG"\nif [ "$1" = "$WIP_STUB_FAIL" ]; then echo "warn: stub $1 failed" >&2; exit 1; fi\ncase "$1" in holder) echo "$WIP_STUB_HOLDER" ;; esac\nexit 0\n', { mode: 0o755 });
const TBASE = fs.mkdtempSync(path.join(tmp, "transcripts-"));
const HOME = fs.mkdtempSync(path.join(tmp, "home-"));
function cliFrom(up, down, holder, failVerb) {
  fs.writeFileSync(LOG, "");
  const env = Object.assign({}, process.env, { HOME, USERPROFILE: HOME, CLAUDE_TRANSCRIPT_BASE_DIR: TBASE, CLAUDE_CODE_SESSION_ID: down,
    WIP_STUB_FAIL: failVerb || "", WIP_STATE_SH: (failVerb ? FAIL_STUB : STUB).replace(/\\/g, "/"), WIP_STUB_LOG: LOG.replace(/\\/g, "/"), WIP_STUB_HOLDER: holder || "" });
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "resume-session-detect"), "--from", up], { cwd: HOME, env, encoding: "utf8", timeout: 90000 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { json = null; }
  return { code: r.status, out: r.stdout, err: r.stderr, json, log: fs.readFileSync(LOG, "utf8").trim() };
}

caseBegin("resume-from-wip-holder-cli", "bin/resume-session-detect");
test("W1 --from on a live upstream moves #42 from the upstream id and reports wip_holder in the JSON", () => {
  const c = chain(["#42"]);
  const r = cliFrom(c.up, c.down, c.up);
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  assert.ok(r.json && r.json.availability !== "none", r.out);
  assert.ok(r.json.wip_holder && typeof r.json.wip_holder === "object", r.out);
  assert.deepStrictEqual(failedOf(r.json.wip_holder), [], r.out);
  assert.ok(/(^|\n)set 42 .*--session-id /.test(r.log) && r.log.includes(c.down), r.log);
});
test("W2 --from an unknown upstream (exit 3) prints no wip_holder and calls no wip-state", () => {
  const down = sid("bbbb0009");
  io.writeState(down, io.createInitialState(down, { cwd: CWD, git_branch: "feature/x" }));
  intent(down, ["#42"]);
  const r = cliFrom(sid("ffff0009"), down, "");
  assert.strictEqual(r.code, 3, `${r.out}${r.err}`);
  assert.ok(r.json && r.json.wip_holder === undefined, r.out);
  assert.strictEqual(r.log, "", r.log);
});
for (const verb of ["holder", "set"]) {
  test(`W3 a failing wip-state ${verb} does not stop the hand-over: exit 0 and wip_holder.failed names #42 with a reason`, () => {
    const c = chain(["#42"]);
    const r = cliFrom(c.up, c.down, c.up, verb);
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok(r.json && r.json.availability !== "none", r.out);
    assert.ok(r.json.wip_holder && typeof r.json.wip_holder === "object", r.out);
    const f = failedOf(r.json.wip_holder);
    assert.deepStrictEqual(f.map((x) => x[0]), [42], r.out);
    assert.ok(typeof f[0][1] === "string" && f[0][1] !== "", r.out);
    assert.ok(new RegExp(`(^|\\n)${verb} 42`).test(r.log), r.log);
  });
}
caseEnd();

// #3056 p3 Step 11: `--from <up>` on an upstream PM not yet handed over tells the user to type
// `/resume-session --from <full up sid>` (the typed form is what moves the PM); the CLI itself never moves the PM.
// Only "the output contains that string" is fixed, not the shape of the note.
const P = require("../lib/pm-state-fixture");
const RETYPE = (up) => `/resume-session --from ${up}`;
// withUpPm(c, pmValue) -> the upstream state carrying pmValue under `pm` (undefined leaves it without one).
function withUpPm(c, pmValue) {
  assert.ok(P.exists(c.up), "fixture: the upstream state file is where pm-state-fixture reads it");
  if (pmValue === undefined) return;
  const st = P.raw(c.up);
  st.pm = pmValue;
  P.writeRaw(c.up, st);
}
const upPm = (extra) => Object.assign(P.pm({ id: "pm-detectaaaa", name: "PM-detect", issues: [42] }), extra || {});

caseBegin("resume-from-pm-retype-hint", "bin/resume-session-detect");
test("R1 an upstream PM not handed over: the output names /resume-session --from <full up sid>, and no PM moves", () => {
  const c = chain(["#42"]);
  withUpPm(c, upPm());
  const r = cliFrom(c.up, c.down, "");
  assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
  assert.ok(`${r.out}${r.err}`.includes(RETYPE(c.up)), `the retype note with the full sid: ${r.out}${r.err}`);
  assert.strictEqual(P.raw(c.up).pm.successor_session_id, undefined, "the CLI hands nothing over");
  assert.strictEqual(P.readPm(c.down), undefined, "the downstream gets no PM from the CLI");
});
const QUIET_ROWS = [
  { name: "R2 an upstream PM already handed over", pm: (c) => upPm({ successor_session_id: c.down }) },
  { name: "R3 a non-PM upstream", pm: () => undefined },
  { name: "R4 an unreadable upstream pm value (a number id)", pm: () => ({ id: 42 }) },
  { name: "R4b an unreadable upstream pm value (a string)", pm: () => "not a pm" },
];
for (const row of QUIET_ROWS) {
  test(`${row.name}: exit 0 and no retype note`, () => {
    const c = chain(["#42"]);
    withUpPm(c, row.pm(c));
    const r = cliFrom(c.up, c.down, "");
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.ok(!`${r.out}${r.err}`.includes("/resume-session --from"), `no retype note: ${r.out}${r.err}`);
  });
}
caseEnd();

const renameCall = require("./feature-3026-wip-holder-retarget/rename-call");
after(renameCall.cleanup);

caseBegin("resume-from-title-by-host", "bin/resume-session-detect");
renameCall.means();
caseEnd();

caseBegin("resume-from-title-once", "bin/resume-session-detect");
renameCall.once();
caseEnd();

caseBegin("resume-from-title-record-failures", "bin/resume-session-detect");
renameCall.failures();
caseEnd();
