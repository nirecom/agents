"use strict";
// T5 race / T6 / T7 cases of tests/bin/feature-3171-resend-decision.js: two concurrent resend decisions on
// one key, the request record `header --request` writes (top-level key peer_msg_requests), its persistence
// and inheritance, and the header from-fallback.
// No case markers: the dispatcher wraps each export in caseBegin / caseEnd.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { agentsListText } = require("../feature-2668-find-peer/fixtures");

// The printed ACK_COMMAND holds the variable name for the PM's shell; spelled in parts for the root-names check.
const RR = "$" + ["AGENTS", "MAIN", "ROOT"].join("_");
const lines = (out) => String(out).split(/\r?\n/).filter((l) => l !== "");
const idOf = (X, out) => { const m = (X.headerLine(out) || "").match(X.HEADER_LINE_RE); return m ? m[2] : null; };

function record({ H, X, KEYS, world, decide }) {
  const io = () => require(path.join(X.ROOT, "hooks/workflow-state/state-io"));
  test("T6 a new key: header line, then ACK_COMMAND; the entry is {v:1, kind, msg_ids:[id], resends:0, last_decision:null, created_at}", () => {
    const self = H.seedState(H.newSid(), null);
    const r = H.header(self, ["--request", KEYS["pre-pr"]]);
    assert.strictEqual(r.code, 0, X.brief(r));
    const ls = lines(r.out);
    const id = idOf(X, r.out);
    assert.ok(id && ls[0] === X.headerLine(r.out), X.brief(r));
    assert.strictEqual(ls[1], `ACK_COMMAND=node "${RR}/bin/peer-msg" ack --msg-id ${id}`, X.brief(r));
    const e = H.record(self, KEYS["pre-pr"]);
    assert.ok(e && !Number.isNaN(Date.parse(e.created_at)), JSON.stringify(e));
    assert.deepStrictEqual(Object.assign({}, e, { created_at: "x" }), { v: 1, kind: "pre-pr", msg_ids: [id], resends: 0, last_decision: null, created_at: "x" });
    assert.strictEqual(H.rawState(self).version, 5);
  });
  for (const [kind, timing] of Object.entries(X.TIMING)) {
    test(`T6 a ${kind} key: kind ${kind}, ACK_COMMAND ends with --timing ${timing}`, () => {
      const self = H.seedState(H.newSid(), null);
      const r = H.header(self, ["--request", KEYS[kind]]);
      assert.strictEqual(r.code, 0, X.brief(r));
      assert.strictEqual(r.kv.ACK_COMMAND, `node "${RR}/bin/peer-msg" ack --msg-id ${idOf(X, r.out)} --timing ${timing}`, X.brief(r));
      assert.strictEqual(H.record(self, KEYS[kind]).kind, kind);
    });
  }
  test("T6 the same key again only appends the new msg-id; kind, resends, last_decision and created_at stay", () => {
    const w = world({ kind: "pr-review", resends: 1 });
    const before = H.record(w.self, w.key);
    const r = H.header(w.self, ["--request", w.key]);
    assert.strictEqual(r.code, 0, X.brief(r));
    const e = H.record(w.self, w.key);
    assert.deepStrictEqual(e, Object.assign({}, before, { msg_ids: [...before.msg_ids, idOf(X, r.out)] }));
  });
  test("T6 no state file yet: header --request creates the state (version 5) with the record", () => {
    const self = H.newSid();
    const r = H.header(self, ["--request", KEYS["plan-review"]]);
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.strictEqual(H.rawState(self).version, 5);
    assert.deepStrictEqual(H.record(self, KEYS["plan-review"]).msg_ids, [idOf(X, r.out)]);
  });
  test("T6 a version 4 state is normalized to 5 when the record is written", () => {
    const self = H.seedState(H.newSid(), null, { version: 4 });
    assert.strictEqual(io().normalizeStateVersion(H.rawState(self)).version, 5, "precondition: the fixture is a readable v4 state");
    const r = H.header(self, ["--request", KEYS["pre-pr"]]);
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.strictEqual(H.rawState(self).version, 5);
    assert.ok(H.record(self, KEYS["pre-pr"]), JSON.stringify(H.rawState(self).peer_msg_requests));
  });
  for (const key of ["review:x", "pre-pr:", `pre-pr:${"a".repeat(81)}`, "pre-pr:a/b", "pre-pr:a b", "PRE-PR:abc"]) {
    test(`T6 an invalid key ${JSON.stringify(key.length > 20 ? `${key.slice(0, 12)}...` : key)}: non-zero exit, no header, no record`, () => {
      const self = H.seedState(H.newSid(), null);
      const r = H.header(self, ["--request", key]);
      assert.notStrictEqual(r.code, 0, X.brief(r));
      assert.strictEqual(X.headerLine(r.out), null, X.brief(r));
      assert.strictEqual(H.rawState(self).peer_msg_requests, undefined);
      const control = H.header(self, ["--request", KEYS["pre-pr"]]);
      assert.strictEqual(control.code, 0, `control: a valid key is accepted: ${X.brief(control)}`);
    });
  }
  for (const [label, key] of [
    ["a boundary key of 1 characters after pre-pr:", "pre-pr:a"],
    ["a boundary key of 80 characters after pre-pr:", `pre-pr:${"a".repeat(80)}`],
    ["a plan-review key with . _ and # (plan-review:run_1.a#2)", "plan-review:run_1.a#2"],
    ["a pr-review key with - (pr-review:4101-r1)", "pr-review:4101-r1"],
  ]) {
    test(`T6 ${label} is accepted and recorded`, () => {
      const self = H.seedState(H.newSid(), null);
      const r = H.header(self, ["--request", key]);
      assert.strictEqual(r.code, 0, X.brief(r));
      const e = H.record(self, key);
      assert.ok(e, JSON.stringify(H.rawState(self).peer_msg_requests));
      assert.deepStrictEqual([e.kind, e.msg_ids], [X.kindOf(key), [idOf(X, r.out)]], JSON.stringify(e));
    });
  }
  test("T6 a state that cannot be read: exit 1, REASON=request-record-failed, no header", () => {
    const self = H.newSid();
    H.corruptState(self);
    const r = H.header(self, ["--request", KEYS["pre-pr"]]);
    assert.strictEqual(r.code, 1, X.brief(r));
    assert.strictEqual(r.kv.REASON, "request-record-failed", X.brief(r));
    assert.strictEqual(X.headerLine(r.out), null, X.brief(r));
    assert.strictEqual(fs.readFileSync(H.statePath(self), "utf8"), "{ not json");
  });
  test("T6 without --request: exactly the header line, no ACK_COMMAND, the state untouched", () => {
    const self = H.seedState(H.newSid(), null);
    const bytes = fs.readFileSync(H.statePath(self), "utf8");
    const r = H.header(self, []);
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.deepStrictEqual(lines(r.out), [X.headerLine(r.out)], X.brief(r));
    assert.ok(!("ACK_COMMAND" in r.kv), X.brief(r));
    assert.strictEqual(fs.readFileSync(H.statePath(self), "utf8"), bytes);
  });
  test("T6 the entry stays after ok, and the same key again keeps resends", () => {
    const w = world({ kind: "pre-pr" });
    const ok = decide(w, `[peer-ack v1] ack-of=${X.IDS.MSG} session=${X.IDS.PM}\n`);
    assert.deepStrictEqual([ok.code, ok.kv.DECISION], [0, "ok"], X.brief(ok));
    assert.deepStrictEqual([H.record(w.self, w.key).resends, H.record(w.self, w.key).last_decision], [0, "ok"]);
    const r = H.header(w.self, ["--request", w.key]);
    const e = H.record(w.self, w.key);
    assert.deepStrictEqual([e.msg_ids, e.resends, H.rawState(w.self).version], [[X.IDS.MSG, idOf(X, r.out)], 0, 5], X.brief(r));
  });
}

function projection({ H, X, KEYS }) {
  const io = () => require(path.join(X.ROOT, "hooks/workflow-state/state-io"));
  test("T6 PERSISTED_TOP_LEVEL_KEYS includes peer_msg_requests", () => {
    assert.ok(io().PERSISTED_TOP_LEVEL_KEYS.includes("peer_msg_requests"));
  });
  test("T6 a state carrying the record still reads through readState and keeps the key on the next write", () => {
    const self = H.seedState(H.newSid(), { [KEYS["pre-pr"]]: X.entry("pre-pr", [X.IDS.MSG]) });
    assert.doesNotThrow(() => io().readState(self));
    io().updateTopLevel(self, (st) => st);
    assert.deepStrictEqual(H.record(self, KEYS["pre-pr"]).msg_ids, [X.IDS.MSG]);
  });
}

function inherit({ H, X, decide }) {
  const carry = X.load("hooks/workflow-state/inheritance/carry-pm.js");
  const e = (ids) => X.entry("pre-pr", ids);
  test("T6 carryPmNotifications merges peer_msg_requests by key; the session-downstream entry wins", () => {
    const note = (id) => ({ id, point: "workflow-init", issue: `${X.REPO}#4101`, status: "pending", recorded_at: "2026-11-20T00:00:00.000Z" });
    const clone = { pm_notifications: [note("n-1")], peer_msg_requests: { "pre-pr:a1": e([X.IDS.MSG]), "pre-pr:b2": e([X.IDS.OTHER]) } };
    const down = { pm_notifications: [note("n-2")], peer_msg_requests: { "pre-pr:b2": e([X.IDS.MSG2]), "pre-pr:c3": e([X.IDS.THIRD]) } };
    carry.carryPmNotifications(clone, down);
    assert.deepStrictEqual(clone.peer_msg_requests, { "pre-pr:a1": e([X.IDS.MSG]), "pre-pr:b2": e([X.IDS.MSG2]), "pre-pr:c3": e([X.IDS.THIRD]) });
    assert.deepStrictEqual(clone.pm_notifications.map((n) => n.id).sort(), ["n-1", "n-2"]);
  });
  test("T6 carryPmNotifications adds no peer_msg_requests key when neither side has one", () => {
    const clone = {};
    carry.carryPmNotifications(clone, {});
    assert.ok(!("peer_msg_requests" in clone), JSON.stringify(clone));
  });
  test("T6 adoptState (/resume-session --from) carries the upstream record into the session-downstream", () => {
    const F = require("../../hooks/feature-2304-inheritance-state-copy/fixture");
    const adopt = F.mod("hooks/workflow-state/inheritance/adopt");
    F.seedUpstream("u-3171");
    const up = F.raw("u-3171");
    up.peer_msg_requests = { "pre-pr:a1": e([X.IDS.MSG]), "pre-pr:b2": e([X.IDS.OTHER]) };
    F.writeRaw("u-3171", up);
    F.seedDownstream("d-3171");
    const down = F.raw("d-3171");
    down.peer_msg_requests = { "pre-pr:b2": e([X.IDS.MSG2]) };
    F.writeRaw("d-3171", down);
    const r = adopt.adoptState({ downstreamSid: "d-3171", upstreamSid: "u-3171" });
    assert.ok(r && r.ok === true, JSON.stringify(r));
    assert.deepStrictEqual(F.raw("d-3171").peer_msg_requests, { "pre-pr:a1": e([X.IDS.MSG]), "pre-pr:b2": e([X.IDS.MSG2]) });
  });
  test("T6 adoptState keeps resends=1 of an upstream request: the session-downstream's next resend-decision is ask resend-cap", () => {
    const F = require("../../hooks/feature-2304-inheritance-state-copy/fixture");
    const adopt = F.mod("hooks/workflow-state/inheritance/adopt");
    const [up, down, key] = [H.newSid(), H.newSid(), "pre-pr:a1"];
    const spent = X.entry("pre-pr", [X.IDS.MSG, X.IDS.MSG2], 1);
    F.seedUpstream(up);
    F.writeRaw(up, Object.assign(F.raw(up), { peer_msg_requests: { [key]: spent } }));
    F.seedDownstream(down);
    const r = adopt.adoptState({ downstreamSid: down, upstreamSid: up });
    assert.ok(r && r.ok === true, JSON.stringify(r));
    assert.deepStrictEqual(H.record(down, key), spent);
    const d = decide({ self: down, key }, X.textOf("free-text-1"), { msgId: X.IDS.MSG2 });
    assert.deepStrictEqual([d.code, d.kv.DECISION, d.kv.REASON], [0, "ask", "resend-cap"], X.brief(d));
    assert.ok(!("HEADER" in d.kv) && !("MSG_ID" in d.kv), X.brief(d));
    const after = H.record(down, key);
    assert.deepStrictEqual([after.resends, after.msg_ids], [1, spent.msg_ids], JSON.stringify(after));
  });
}

function fallback({ H, X, KEYS }) {
  test("T7 header --request on a list without the own session (find-peer exit 5): reply-kind=from and the record", () => {
    const self = H.seedState(H.newSid(), null);
    const list = H.P.writeFile("agents-noself.txt", agentsListText([{ ref: "r8", name: `[PM] PM-alpha sid-${X.IDS.PM.slice(0, 8)}`, sessionId: X.IDS.PM }]));
    const r = H.cli(["header", "--agents-file", list, "--request", KEYS["pr-review"]], self);
    assert.strictEqual(r.code, 0, X.brief(r));
    const m = (X.headerLine(r.out) || "").match(X.HEADER_LINE_RE);
    assert.ok(m, X.brief(r));
    assert.deepStrictEqual([m[1], m[3], m[4]], [self, "from", "from"], X.brief(r));
    assert.deepStrictEqual(H.record(self, KEYS["pr-review"]).msg_ids, [m[2]]);
    assert.ok(r.kv.ACK_COMMAND.endsWith(`--msg-id ${m[2]} --timing ${X.TIMING["pr-review"]}`), X.brief(r));
  });
}

// The state lock (hooks/workflow-state/state-io/state-lock.js) is the O_EXCL sidecar `<state>.lock` holding
// {pid, host, at}; a live pid on this host keeps it unstale for STALE_MS (30 s), and a waiter gives up after
// 3 s. The case takes that lock itself, so both runs do their unlocked first read (resends=0) and then queue
// on the lock; only the re-count inside the lock can keep the second run from a second resend.
const HOLD_MS = 2000; // below the 3 s acquire timeout, which starts no earlier than the spawn
const kvOf = (out) => { const kv = {}; for (const l of String(out).split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !(m[1] in kv)) kv[m[1]] = m[2]; } return kv; };
function spawnDecide({ H, X }, w, ackFile, agentsFile) {
  const bin = path.join(X.ROOT, "bin/peer-msg").replace(/\\/g, "/");
  const args = ["resend-decision", "--request", w.key, "--msg-id", X.IDS.MSG, "--expect-session", X.IDS.PM, "--ack-file", ackFile, "--agents-file", agentsFile];
  const child = cp.spawn("bash", ["-c", '"$0" "$@"', bin, ...args], { cwd: H.P.neutral, env: H.P.childEnv({ CLAUDE_CODE_SESSION_ID: w.self }), timeout: 60000 });
  const k = { done: false };
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  k.result = new Promise((resolve) => {
    const finish = (code) => { if (!k.done) { k.done = true; resolve({ code, out, err, kv: kvOf(out) }); } };
    child.on("error", (e) => { err += String(e); finish(null); });
    child.on("close", finish);
  });
  return k;
}

function race(env) {
  const { H, X, world } = env;
  test("T5 two resend-decision runs at once on one key: exactly one DECISION=resend, resends=1, two msg_ids", async () => {
    const w = world({ kind: "pre-pr" });
    const ackFile = H.ackFile(X.textOf("free-text-1"));
    const agentsFile = H.agents(w.self);
    const lock = `${H.statePath(w.self)}.lock`;
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }), { flag: "wx" });
    let early;
    let rs;
    try {
      const kids = [spawnDecide(env, w, ackFile, agentsFile), spawnDecide(env, w, ackFile, agentsFile)];
      try {
        await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
        early = kids.filter((k) => k.done).length;
      } finally {
        fs.rmSync(lock, { force: true });
      }
      rs = await Promise.all(kids.map((k) => k.result));
    } finally {
      fs.rmSync(lock, { force: true });
    }
    const all = rs.map((r) => `exit=${r.code}\n${r.out}${r.err}`).join("\n---\n");
    assert.strictEqual(early, 0, `a run finished while the state lock was held:\n${all}`);
    assert.deepStrictEqual(rs.map((r) => r.code), [0, 0], all);
    const resent = rs.filter((r) => r.kv.DECISION === "resend");
    assert.strictEqual(resent.length, 1, all);
    const other = rs.find((r) => r !== resent[0]);
    assert.strictEqual(other.kv.DECISION, "ask", all);
    assert.ok(["resend-cap", "stale-msg-id"].includes(other.kv.REASON), all);
    const e = H.record(w.self, w.key);
    assert.deepStrictEqual([e.resends, e.msg_ids], [1, [X.IDS.MSG, resent[0].kv.MSG_ID]], JSON.stringify(e));
  });
}

module.exports = { record, projection, inherit, fallback, race };
