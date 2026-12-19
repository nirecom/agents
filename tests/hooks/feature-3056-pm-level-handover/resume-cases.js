"use strict";
// Cases of tests/hooks/feature-3056-pm-level-handover.js (#3056 p3 review-tests concerns C1-C3). No case markers:
// the dispatcher wraps each export in its caseBegin / caseEnd.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const V = require("./world");

const { X, F, D, WF, P, H, CH, show, count, world, oldPm, handedTo, pending, destOf, lastReq, holderOf, withWip, assertMoved } = V;
const DAY_MS = 24 * 3600 * 1000;
const cursorFile = (sid) => path.join(X.ctlDir(sid), "pm-handover.json");

// targetAt(sid, n) -> a workflow session at a chosen sid (F.target's shape), so the scan order is fixed: these
// sids sort before every WF.nextSid() sid (old PM, new sid).
function targetAt(sid, n) {
  const plans = process.env.WORKFLOW_PLANS_DIR;
  fs.writeFileSync(path.join(plans, `${sid}-intent.md`), `# intent\n\n## Issues\n\n- example-owner/example-repo#${n} fixture\n\n## Goal\n\nfixture\n`);
  fs.writeFileSync(path.join(plans, `${sid}-outline.md`), "# outline\n\nfixture outline body\n");
  X.io().writeState(sid, X.io().createInitialState(sid, { cwd: V.TMP, git_branch: "fixture" }));
  X.io().markStep(sid, "workflow_init", "complete");
  return sid;
}
const orderedSid = (k) => `00000000-0000-4000-8000-${String(k).padStart(12, "0")}`;

// C1: a hand-over cut by the deadline after its first record resumes at the next real hook event.
function cursorResume() {
  test("a hand-over cut after the first record resumes at the next UPS prompt (not PostToolUse): the rest move once, the cursor is dropped", () => world(() => {
    const old = oldPm();
    const [s1, s2, s3, s4] = [1, 2, 3, 4].map((k) => targetAt(orderedSid(k), old.n));
    const a1 = { sid: s1, run: F.arm(s1) };
    F.dest(s1, a1.run, old.sid);
    const a3 = { sid: s3, run: F.arm(s3) };
    F.dest(s3, a3.run, old.sid);
    for (const s of [s2, s4]) F.addRows(s, [F.reqRow(1, old.sid, 77, X.FP.a)]);
    const nu = handedTo(old);
    const r1 = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "hook", deadline: Date.now() - 1 });
    assert.strictEqual(r1.cursor, s1, `the walk stops after the first session: ${show(r1)}`);
    assert.deepStrictEqual(r1.pm_destinations.retargeted, [`audit:${s1}`], `only the first record moved: ${show(r1)}`);
    const saved = JSON.parse(fs.readFileSync(cursorFile(nu), "utf8"));
    assert.deepStrictEqual([saved.upstreamSid, saved.cursor], [old.sid, s1], `the cursor is kept for the next event: ${show(saved)}`);
    const firstFindings = F.findings(s1).length;
    // p3 S1-6: PostToolUse keeps only the drain; the cursor waits for the next prompt.
    const pt = V.postTool(nu, V.transcript(nu, null)).r;
    assert.strictEqual(pt.status, 0, String(pt.stderr).slice(0, 400));
    assert.ok(fs.existsSync(cursorFile(nu)), "a PostToolUse event does not continue the scan (S1-6)");
    const outs = [];
    for (let i = 0; i < 3 && fs.existsSync(cursorFile(nu)); i++) outs.push(V.ups(nu, V.transcript(nu, null)).r);
    for (const r of outs) assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 400));
    assert.strictEqual(outs.length, 1, `one UPS prompt finishes the scan: ${outs.length} events`);
    assert.ok(!fs.existsSync(cursorFile(nu)), "the cursor sidecar is removed once the scan ends");
    assert.strictEqual(F.findings(s1).length, firstFindings, `the first record is not retargeted twice: ${show(F.findings(s1))}`);
    for (const s of [s2, s4]) assert.strictEqual(F.readRows(s).length, 2, `${s}: one retarget row on top of the request: ${show(F.readRows(s))}`);
    assertMoved(old, nu, { aud: a1, rev: { sid: s2, fp: X.FP.a } }, "cut pair");
    assertMoved(old, nu, { aud: a3, rev: { sid: s4, fp: X.FP.a } }, "resumed pair");
  }));
}

// backdate(p) -> every file of both record sessions (state, control dir, rows) dated 30 days back, before the hand-over.
function backdate(p) {
  const past = new Date(Date.now() - 30 * DAY_MS);
  const rows = F.readRows(p.rev.sid).map((r) => Object.assign({}, r, { at: past.toISOString() }));
  fs.writeFileSync(X.recPath(p.rev.sid), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  for (const sid of [p.aud.sid, p.rev.sid]) {
    const dir = X.ctlDir(sid);
    for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), past, past);
    fs.utimesSync(dir, past, past);
    const supState = require(path.join(V.ROOT, "hooks", "lib", "supervisor-state-writer", "shared")).getStatePath(sid);
    for (const f of [P.statePath(sid), supState]) if (f && fs.existsSync(f)) fs.utimesSync(f, past, past);
  }
  assert.ok(fs.statSync(X.ctlDir(p.aud.sid)).mtimeMs < Date.now() - 29 * DAY_MS, "fixture: the control dir is backdated");
}

// C2: records written long before the hand-over move on each of the three routes, and the judges then admit the new sid.
const ROUTES = {
  typed: async (old) => {
    const nu = WF.nextSid();
    P.seedState(nu);
    await withWip(old, nu, () => D.ok(D.run(nu, "resume-session", `--from ${old.sid}`)));
    return nu;
  },
  clear: async (old) => {
    const nu = WF.nextSid();
    P.seedState(nu);
    CH().arm(nu);
    await withWip(old, nu, () => CH().maybeRun(V.clearInput(nu, V.transcript(nu, old.sid))));
    assert.strictEqual((P.readPm(nu) || {}).id, old.id, `/clear: the new sid holds the PM: ${show(P.readPm(nu))}`);
    return nu;
  },
  runFrom: async (old) => {
    const nu = handedTo(old);
    await withWip(old, nu, () => {
      const { r, view } = V.runFromCli(nu, old.sid);
      assert.ok(view && view.pm_destinations, `runFrom: the view carries pm_destinations: ${r.stdout} ${r.stderr}`);
      assert.strictEqual(count(view.pm_destinations.retargeted), 2, show(view.pm_destinations));
    });
    return nu;
  },
};
function backdated(route) {
  test(`${route}: pending records written 30 days before the hand-over move to the new sid and the judges admit it`, async () => world(async () => {
    const old = oldPm();
    const p = pending(old);
    backdate(p);
    const nu = await ROUTES[route](old);
    assertMoved(old, nu, p, `${route} (backdated)`);
  }));
}

// audit.js appendPmDestRetarget: the run is judged again under the state lock, so only a pending run of an old sid moves.
function auditRetarget() {
  test("appendPmDestRetarget refuses bad sids, a settled run and another PM's run, moves a pending one once", () => world(() => {
    const A = X.mod("hooks/lib/supervisor-state-writer/audit.js");
    const old = oldPm();
    const other = oldPm();
    const p = pending(old);
    const nu = WF.nextSid();
    const olds = new Set([old.sid]);
    const same = (fn, label) => { const before = show(F.findings(p.aud.sid)); const r = fn(); assert.ok(!r.ok, `${label}: refused: ${show(r)}`); assert.strictEqual(show(F.findings(p.aud.sid)), before, `${label}: nothing appended`); return r; };
    assert.strictEqual(same(() => A.appendPmDestRetarget("../x", p.aud.run, olds, nu), "bad state sid").reason, "invalid-sid");
    assert.strictEqual(same(() => A.appendPmDestRetarget(p.aud.sid, p.aud.run, olds, "not a sid"), "bad new sid").reason, "invalid-sid");
    assert.strictEqual(same(() => A.appendPmDestRetarget(p.aud.sid, p.aud.run, [old.sid], nu), "old sids not a Set").reason, "invalid-old-sids");
    assert.strictEqual(same(() => A.appendPmDestRetarget(p.aud.sid, p.aud.run, new Set([old.sid, nu]), nu), "new sid among the old").reason, "invalid-old-sids");
    assert.strictEqual(same(() => A.appendPmDestRetarget(p.aud.sid, p.aud.run, new Set([other.sid]), nu), "run addressed to another PM").reason, "not-old-destination");
    const ok = A.appendPmDestRetarget(p.aud.sid, p.aud.run, olds, nu);
    assert.ok(ok.ok, `the pending run moves: ${show(ok)}`);
    assert.strictEqual(destOf(p.aud), nu);
    same(() => A.appendPmDestRetarget(p.aud.sid, p.aud.run, olds, nu), "repeat after the move");
    const s = pending(old, X.FP.b);
    F.settle(s.aud.sid, s.aud.run);
    const before = show(F.findings(s.aud.sid));
    const r = A.appendPmDestRetarget(s.aud.sid, s.aud.run, olds, nu);
    assert.ok(!r.ok && r.reason === "run-not-pending" && show(F.findings(s.aud.sid)) === before, `a settled run is never rewritten: ${show(r)}`);
  }));
}

// C3: Git Bash hands paths as /c/...; every hand-over entry normalizes them before a file or process call.
const posix = (p) => String(p).replace(/^([A-Za-z]):[\\/]/, (_m, d) => `/${d.toLowerCase()}/`).replace(/\\/g, "/");
const samePath = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();
const WIN_ONLY = { skip: process.platform !== "win32" && "the /c/... drive form exists on Windows only" };
function posixPaths() {
  test("transfer: a /c/... cwd reaches retargetWip as an existing Windows path and the records move", WIN_ONLY, () => world(() => {
    const old = oldPm();
    const p = pending(old);
    const nu = handedTo(old);
    const seen = [];
    const r = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: posix(WF.home), mode: "cli", retargetWip: (a) => { seen.push(a.cwd); return { retargeted: [], unchanged: [], failed: [] }; } });
    assert.ok(seen.length === 1 && fs.existsSync(seen[0]) && samePath(seen[0], WF.home), `retargetWip got the normalized cwd: ${show(seen)}`);
    assert.strictEqual(count(r.pm_destinations.retargeted), 2, show(r));
    assertMoved(old, nu, p, "transfer /c/ cwd");
  }));
  test("/clear: a /c/... transcript_path and cwd still inherit the PM and move the records and the WIP holder", WIN_ONLY, async () => world(async () => {
    const old = oldPm();
    const p = pending(old);
    const nu = WF.nextSid();
    P.seedState(nu);
    CH().arm(nu);
    await withWip(old, nu, async () => {
      const input = Object.assign(V.clearInput(nu, posix(V.transcript(nu, old.sid))), { cwd: posix(WF.home) });
      await CH().maybeRun(input);
      assert.strictEqual((P.readPm(nu) || {}).id, old.id, `the new sid holds the PM: ${show(P.readPm(nu))}`);
      assertMoved(old, nu, p, "/clear /c/ paths");
      assert.strictEqual(holderOf(old.n), nu, "the WIP holder moved (wip-state ran in the normalized cwd)");
    });
  }));
  test("runFrom: a downstream state cwd in /c/... form still moves the records and the WIP holder", WIN_ONLY, () => world(() => {
    const old = oldPm();
    const p = pending(old);
    const nu = handedTo(old);
    return withWip(old, nu, () => {
      const st = P.raw(nu);
      Object.assign(st, { cwd: posix(WF.home), session_start_context: Object.assign({}, st.session_start_context, { cwd: posix(WF.home) }) });
      P.writeRaw(nu, st);
      const { r, view } = V.runFromCli(nu, old.sid);
      assert.ok(view && view.pm_destinations, `${r.stdout} ${r.stderr}`);
      assertMoved(old, nu, p, "runFrom /c/ cwd");
      assert.strictEqual(holderOf(old.n), nu, `the WIP holder moved: ${show(view.wip_holder)}`);
    });
  }));
}

module.exports = { cursorResume, backdated, auditRetarget, posixPaths };
