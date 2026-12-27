"use strict";
// Case bodies of ../feature-3118-pm-route-record.js. The gate, the CLI and the hooks run as children under the owner
// stub; routeOf, pickRequested, askHint and the write judgment run in-process. One stage arms at most 3 runs (TR2 cap).
const X = require("../../bin/feature-3118-pm-destination/ctx");

const SENTINEL = "WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN";
const ISSUES = [3901, 3902];

function ctxOf(t) {
  const { PR, D, P } = t;
  const F = PR.fx();
  const AR = () => P.mod("bin/workflow/lib/next-step/pm-audit-route.js");
  const cli = (sid, ...args) => X.runCli(["--session", sid, ...args], { base: D.childEnv({}, PR.pmEnv()) });
  // several(answer?) -> two assigned PMs and a session closing one issue of each.
  function several() {
    const A = F.pm("PM-alpha");
    const B = F.pm("PM-beta");
    F.setOwners({ 3901: A, 3902: B });
    return { A, B, sid: PR.session(ISSUES) };
  }
  const gate = (sid, value) => PR.gateAt(sid, value ? ["--audit-route", value] : []);
  // nextAudit(sid, n) -> settles the run in flight and edits the plan, so the next gate needs a new audit.
  function nextAudit(sid, n) {
    D.S.finalize(sid, D.audit(sid).audit_run_id, "CONTINUE");
    D.editPlan(sid, "outline", n);
  }
  return Object.assign({ F, AR, W: P.W, cli, several, gate, nextAudit }, t);
}

// checks(t) -> the shared assertions on a gate answer and on a CLI answer.
function checks(t) {
  const { assert, PR, D } = t;
  return {
    armed(sid, g, pm, tag) {
      const run = PR.runOf(g);
      assert.ok(run !== "" && PR.destNames(sid, run, pm), `${tag}: armed for ${pm.name}: ${g.out || g.err}`);
      assert.ok(g.reason.includes("pm-route:pm") && g.hint.includes(pm.session_id), `${tag}: the hint names ${pm.name}: ${g.out || g.err}`);
      return run;
    },
    asks(g, tag) {
      assert.ok(g.reason.includes("pm-route:ask") && PR.runOf(g) === "", `${tag}: asks and arms nothing: ${g.out || g.err}`);
    },
    goes(r, pm, tag) {
      assert.deepStrictEqual([r.code, r.keys.DESTINATION, r.keys.PM_SESSION_ID], [0, "pm", pm.session_id], `${tag}: ${X.brief(r)}`);
    },
    stops(r, reason, tag) {
      assert.deepStrictEqual([r.code, r.keys.DESTINATION, r.keys.REASON], [3, "ask", reason], `${tag}: ${X.brief(r)}`);
    },
    recorded(sid, pm, tag) {
      const b = X.bytes(sid);
      assert.ok(b !== null, `${tag}: a record exists ${D.show(D.audit(sid))}`);
      assert.strictEqual(JSON.parse(b).pm_id, pm.id, tag);
    },
  };
}

function registerMark(t) {
  const { test, assert, W, F } = ctxOf(t);
  const run = "run-3118-a";
  const pmSid = "11111111-2222-4333-8444-555555555555";
  test("M1 destFinding: once adds pick=once between pm= and the run token; without it the finding is unchanged", () => {
    const plain = W().destFinding(run, pmSid);
    assert.deepStrictEqual(W().destFinding(run, pmSid, {}), plain);
    assert.deepStrictEqual(W().destFinding(run, pmSid, { once: false }), plain);
    assert.doesNotMatch(plain.detail, /pick=/);
    const once = W().destFinding(run, pmSid, { once: true });
    assert.ok(once.detail.endsWith(` pm=${pmSid} pick=once run=${run}`), once.detail);
    assert.ok(W().destFinding(null, pmSid, { once: true }).detail.endsWith(` pm=${pmSid} pick=once`), "armCore appends the run token later");
    assert.strictEqual(W().destOfRun([once], run), pmSid);
    assert.strictEqual(W().runTokenOf(once.detail), run);
  });
  test("M2 isOnceRun: any marked destination finding of that run, and of no other run or reporter", () => {
    const once = W().destFinding(run, pmSid, { once: true });
    const later = W().destFinding(run, F.pm("PM-next").session_id);
    const other = Object.assign({}, once, { reporter: "fixture:other" });
    const rows = [
      { name: "marked", findings: [once], want: true },
      { name: "marked, then an unmarked hand-over finding", findings: [once, later], want: true },
      { name: "unmarked", findings: [later], want: false },
      { name: "marked for another run", findings: [W().destFinding("run-3118-b", pmSid, { once: true }), later], want: false },
      { name: "the mark on another reporter's finding", findings: [other], want: false },
      { name: "none", findings: [], want: false },
      { name: "not a list", findings: null, want: false },
    ];
    for (const { name, findings, want } of rows) assert.strictEqual(W().isOnceRun(findings, run), want, name);
  });
}

function registerRecord(t) {
  const { test, assert, PR, D, W, AR, cli, several, gate, nextAudit } = ctxOf(t);
  const K = checks(t);
  test("R1 routeOf, a gate without a value and the hooks create no record", () => {
    const { A, sid } = several();
    assert.strictEqual(AR().routeOf(sid, { runId: null }).route, "ask");
    K.asks(gate(sid), "several PMs");
    PR.mark(sid, `echo "<<${SENTINEL}: outline fixture>>"`);
    const run = D.audit(sid).audit_run_id || "";
    assert.notStrictEqual(run, "", "fixture: the sentinel armed the conventional audit");
    PR.verdictHook(A.session_id, sid, run);
    assert.strictEqual(X.bytes(sid), null, "no record before the user names a PM");
    // Positive control: the same path does show a record once the user names one.
    gate(sid, `pm:${A.id}`);
    K.recorded(sid, A, "control");
  });
  test("R2 pm:<id> is recorded, the next audit goes there unasked, and another pm:<id> replaces it", () => {
    const { A, B, sid } = several();
    K.armed(sid, gate(sid, `pm:${B.id}`), B, "pm:<B>");
    K.recorded(sid, B, "pm:<B>");
    nextAudit(sid, 2);
    K.armed(sid, gate(sid), B, "next audit");
    const run = K.armed(sid, gate(sid, `pm:${A.id}`), A, "pm:<A>");
    K.recorded(sid, A, "pm:<A>");
    assert.strictEqual(W().isOnceRun(D.audit(sid).findings, run), false, "a recorded choice carries no mark");
  });
  test("R3 the CLI and the gate give the same destination, whichever recorded it", () => {
    const { A, B, sid } = several();
    K.goes(cli(sid, "--pm", B.id), B, "CLI choice");
    K.armed(sid, gate(sid), B, "gate after the CLI choice");
    K.goes(cli(sid), B, "CLI repeats");
    K.armed(sid, gate(sid, `pm:${A.id}`), A, "gate choice");
    K.goes(cli(sid), A, "CLI after the gate choice");
  });
  test("R4 the conventional audit chosen with a PM: this run has no PM, the next audit goes to the recorded PM", () => {
    const { B, sid } = several();
    K.asks(gate(sid), "first ask");
    K.goes(cli(sid, "--pm", B.id), B, "the PM of the same screen");
    PR.mark(sid, `echo "<<${SENTINEL}: outline fixture>>"`);
    const g = gate(sid);
    assert.ok(g.reason.includes("pm-route:subagent") && PR.LAUNCH_RE.test(g.hint), `the conventional audit runs now: ${g.out || g.err}`);
    assert.strictEqual(PR.findingsOf(sid, "route:pm-dest", PR.runOf(g)).length, 0, "no PM destination on this run");
    K.recorded(sid, B, "the record outlives the conventional run");
    nextAudit(sid, 2);
    K.armed(sid, gate(sid), B, "next audit");
  });
}

function registerOnce(t) {
  const { test, assert, D, F, W, cli, several, gate, PR } = ctxOf(t);
  const K = checks(t);
  test("O1 a choice under a failing lookup marks the run; --audit-run keeps that PM after the lookup recovers", () => {
    const A = F.pm("PM-alpha");
    const B = F.pm("PM-beta");
    F.setOwners({ 3901: A, 3902: B, 3903: "timeout" });
    const sid = PR.session([3901, 3902, 3903]);
    const run = K.armed(sid, gate(sid, `pm:${B.id}`), B, "row 1");
    assert.strictEqual(W().isOnceRun(D.audit(sid).findings, run), true);
    assert.strictEqual(X.bytes(sid), null, "row 1 records nothing");
    K.goes(cli(sid, "--audit-run", run), B, "still failing");
    F.setOwners({ 3901: A, 3902: B, 3903: null });
    X.putRecord(sid, X.recordOf(A, A, B));
    K.goes(cli(sid, "--audit-run", run), B, "recovered, the record names A");
    K.goes(cli(sid), A, "a new contact follows the record");
  });
  test("O2 a record that cannot be written: ask offers pm-once:<id>, which arms a marked run --audit-run accepts", () => {
    const { B, sid } = several();
    X.blockRecord(sid);
    const g = gate(sid, `pm:${B.id}`);
    K.asks(g, "record-write-failed");
    assert.ok(g.out.includes("record-write-failed") && g.hint.includes(`pm-once:${B.id}`), g.out);
    const run = K.armed(sid, gate(sid, `pm-once:${B.id}`), B, "pm-once");
    assert.strictEqual(W().isOnceRun(D.audit(sid).findings, run), true);
    K.goes(cli(sid, "--audit-run", run), B, "--audit-run");
  });
  test("O3 pm-once leaves an existing record alone", () => {
    const { A, B, sid } = several();
    X.putRecord(sid, X.recordOf(A, A, B));
    const before = X.bytes(sid);
    K.armed(sid, gate(sid, `pm-once:${B.name}`), B, "pm-once by name");
    assert.strictEqual(X.bytes(sid), before);
  });
  test("O4 an id-less PM: offered and armed as pm-session:<sid>, unrecorded, and its verdict write is accepted", () => {
    const A = F.pm("PM-alpha");
    const N = Object.assign(F.pm("PM-noid"), { id: null });
    F.setOwners({ 3901: A, 3902: N });
    const sid = PR.session(ISSUES);
    const g = gate(sid);
    K.asks(g, "an id-less candidate");
    assert.ok(g.hint.includes(`--audit-route pm-session:${N.session_id}`) && g.hint.includes(`--audit-route pm:${A.id}`), g.hint);
    const run = K.armed(sid, gate(sid, `pm-session:${N.session_id}`), N, "pm-session");
    assert.strictEqual(X.bytes(sid), null);
    const ok = W().judgePmWrite({ callerSid: N.session_id, targetSid: sid, kind: "audit", runId: run });
    assert.ok(ok && ok.ok, D.show(ok));
    const no = W().judgePmWrite({ callerSid: A.session_id, targetSid: sid, kind: "audit", runId: run });
    assert.ok(no && !no.ok, `another PM is refused: ${D.show(no)}`);
    K.goes(cli(sid, "--audit-run", run), N, "--audit-run");
  });
}

function registerHandOff(t) {
  const { test, assert, D, cli, several, gate, PR } = ctxOf(t);
  const K = checks(t);
  test("H1 the record moved to another PM: a gate without a value keeps the run and names its PM; --audit-route pm leaves the ask", () => {
    const { A, B, sid } = several();
    const run = K.armed(sid, gate(sid, `pm:${B.id}`), B, "arm");
    K.goes(cli(sid, "--audit-run", run), B, "unchanged");
    K.goes(cli(sid, "--pm", A.id), A, "a later contact chose A");
    K.stops(cli(sid, "--audit-run", run), "run-destination-changed", "the run still names B");
    const again = gate(sid);
    assert.strictEqual(K.armed(sid, again, B, "gate without a value"), run, "the run waiting for a verdict is not replaced");
    assert.ok(!again.hint.includes(A.session_id), `the hint does not name the recorded A: ${again.hint}`);
    assert.strictEqual(PR.ledgerLen(sid), 1, D.show(D.audit(sid)));
    const next = K.armed(sid, gate(sid, "pm"), A, "--audit-route pm");
    assert.notStrictEqual(next, run);
    K.goes(cli(sid, "--audit-run", next), A, "the new run passes");
  });
  test("H2 the record broke after the arm: --audit-route pm asks, the user's pm:<id> repairs it, the next --audit-run passes", () => {
    const { B, sid } = several();
    const run = K.armed(sid, gate(sid, `pm:${B.id}`), B, "arm");
    X.putRecord(sid, "{ not json");
    K.stops(cli(sid, "--audit-run", run), "record-unreadable", "broken record");
    const g = gate(sid, "pm");
    assert.ok(g.reason.includes("pm-route:ask") && g.hint.includes(`--audit-route pm:${B.id}`), g.out || g.err);
    assert.strictEqual(PR.ledgerLen(sid), 1, "the ask arms nothing");
    const next = K.armed(sid, gate(sid, `pm:${B.id}`), B, "chosen again");
    assert.notStrictEqual(next, run);
    K.goes(cli(sid, "--audit-run", next), B, "the new run passes");
  });
}

function registerHint(t) {
  const { test, assert, AR } = ctxOf(t);
  const A = { id: "pm-aaaaaaaaaa", name: "PM-alpha", session_id: "11111111-2222-4333-8444-555555555555" };
  const N = { id: null, name: "PM-noid", session_id: "66666666-7777-4888-8999-aaaaaaaaaaaa" };
  test("A1 askHint: an id-less PM is offered by session only, and the conventional choice carries the PM through bin/pm-destination", () => {
    for (const step of ["clarify_intent", "outline", "detail"]) {
      const h = AR().askHint(step, "pm-id-missing", [A, N], null);
      assert.ok(h.includes(`--audit-route pm:${A.id}`) && h.includes(`--audit-route pm-session:${N.session_id}`), h);
      assert.doesNotMatch(h, /pm:(null|undefined)?[\s),]/, h);
      assert.ok(h.includes("bin/pm-destination") && h.includes(`<<${SENTINEL}: ${step} `), h);
      assert.ok(h.includes("next-step --gate") && /\blater\b/i.test(h), `row 1 also offers waiting: ${h}`);
      assert.ok(!h.includes("pm-once:"), `pm-once only after a failed write: ${h}`);
    }
  });
  test("A2 askHint after a failed record write offers pm-once:<id> for each PM", () => {
    const B = Object.assign({}, A, { id: "pm-bbbbbbbbbb", name: "PM-beta" });
    const h = AR().askHint("outline", "record-write-failed", [A, B], null);
    for (const p of [A, B]) assert.ok(h.includes(`--audit-route pm-once:${p.id}`), h);
  });
}

module.exports = { registerMark, registerRecord, registerOnce, registerHandOff, registerHint };
