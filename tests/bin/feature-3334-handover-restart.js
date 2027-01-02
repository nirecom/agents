"use strict";
// Tests: hooks/lib/session-handover/restart.js, hooks/lib/session-handover/relay.js, hooks/session-start-followup.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: after a failed handover the upstream goes on exactly once, in its own worktree, and the detached body outlives
// the process that started it.
// TL3 gap: a real `claude stop` ending the process tree of the session that started the relay.
// Closest-to-action mitigation: a real relay process that ends while its body runs on; the real SessionStart hook.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { F, world } = require("./feature-3334-handover-stages/sim.js");

const restart = F.load("hooks/lib/session-handover/restart.js");
const relay = F.load("hooks/lib/session-handover/relay.js");
after(F.cleanup);

// cancelled(o) -> a world whose ticket is cancelled and whose upstream is in the state the case needs.
function cancelled(o = {}) {
  const w = world({ hook: o.hook === true });
  F.putTicket(Object.assign(F.getTicket(w.id), { status: "cancelled", reason: "deadline-passed", settled_at: F.iso(F.T0), restart: Object.assign({ count: 0, last_at: null, done_at: null, copies: [] }, o.restart) }));
  if (o.status) w.sessions[w.U].status = o.status;
  if (o.gone) { w.sessions[w.U].alive = false; w.pids.clear(); }
  w.go = () => w.act(() => restart.continueUpstream(w.id, w.deps));
  w.did = () => w.names().filter((n) => n === "stop" || n === "resume");
  return w;
}

caseBegin("handover-restart-by-state", "hooks/lib/session-handover/restart.js");
for (const [name, o, did, open] of [
  ["idle: stopped, then restarted", { status: "idle" }, ["stop", "resume"], false],
  ["busy: left alone", { status: "busy" }, [], true],
  ["waiting: left alone", { status: "waiting" }, [], true],
  ["an unexpected status: left alone", { status: "paused-by-future-version" }, [], true],
  ["not in the list: restarted", { gone: true }, ["resume"], false],
  ["its hook still waits: left to the hook", { hook: true, status: "idle" }, [], true],
]) {
  test(name, async () => {
    const w = cancelled(o);
    await w.go();
    assert.deepStrictEqual(w.did(), did);
    assert.strictEqual(F.isOpen(w.id), open);
  });
}
test("an unreadable list: nothing is done and the marker stays for the next try", async () => {
  for (const answer of ["unavailable", "deadline-exceeded"]) {
    const w = cancelled({ status: "idle" });
    w.deps.sessions = () => answer;
    await w.go();
    assert.deepStrictEqual(w.did(), [], answer);
    assert.ok(F.isOpen(w.id));
  }
});
test("no restart while the stopped process is still there", async () => {
  const w = cancelled({ status: "idle" });
  const { pid } = w.sessions[w.U];
  let asked = 0;
  w.deps.stop = () => ({ ok: true });
  w.deps.isPidAlive = (p) => p === pid && (asked += 1) < 5;
  w.sessions[w.U].alive = true;
  w.deps.resume = () => { assert.ok(asked >= 5, "restarted beside the old process"); w.resumed = true; return { status: "started", attachId: "a0a0a0a0", output: "" }; };
  await w.go();
  assert.ok(w.resumed);
  const never = cancelled({ status: "idle" });
  never.deps.stop = () => ({ ok: true });
  await never.go();
  assert.ok(!never.names().includes("resume"));
  assert.ok(F.isOpen(never.id));
});
caseEnd();

caseBegin("handover-restart-evidence", "hooks/lib/session-handover/restart.js");
test("exit 0 without a started turn is a failure, and every copy it made is stopped", async () => {
  const w = cancelled({ gone: true });
  const copy = "c0c0c0c0-0000-4000-8000-000000000001";
  const seen = "e0e0e0e0-0000-4000-8000-000000000001";
  w.deps.resume = () => {
    const t = F.getTicket(w.id);
    t.restart.copies = [copy, seen];
    F.putTicket(t);
    return { status: "started", attachId: "c0c0c0c0", output: "backgrounded" };
  };
  const from = w.clock;
  await w.go();
  assert.ok(w.clock - from >= 60 * F.SEC, "gave up before 60 s");
  assert.ok(F.isOpen(w.id), "the marker went without a started turn");
  assert.deepStrictEqual(w.calls.filter((c) => c[0] === "stop").map((c) => c[1]).sort(), ["c0c0c0c0", "e0e0e0e0"]);
});
test("one slot per minute, three in all", async () => {
  for (const [name, r, resumed, open] of [
    ["59 s after the last", { count: 1, last_at: F.iso(F.T0 - 59 * F.SEC) }, false, true],
    ["60 s after the last", { count: 1, last_at: F.iso(F.T0 - 60 * F.SEC) }, true, false],
    ["already three", { count: 3, last_at: F.iso(F.T0 - F.DAY) }, false, false],
    ["already started", { count: 1, last_at: F.iso(F.T0), done_at: F.iso(F.T0) }, false, false],
  ]) {
    const w = cancelled({ gone: true, restart: r });
    await w.go();
    assert.strictEqual(w.names().includes("resume"), resumed, name);
    assert.strictEqual(F.isOpen(w.id), open, `${name}: marker`);
  }
});
test("two settlers at once take one slot", async () => {
  const w = cancelled({ gone: true });
  w.start(() => restart.continueUpstream(w.id, w.deps));
  w.start(() => restart.continueUpstream(w.id, w.deps));
  await w.drain();
  assert.deepStrictEqual(w.did(), ["resume"]);
  assert.strictEqual(F.getTicket(w.id).restart.count, 1);
});
test("the prompt names the ticket; an unknown reason is never copied into it", () => {
  const t = F.putTicket({ status: "cancelled", reason: "`rm -rf` $(x)" });
  const text = restart.restartPrompt(t);
  assert.ok(text.includes(t.ticket_id));
  assert.ok(!text.includes("rm -rf"), text);
});
caseEnd();

caseBegin("handover-relay-outlives-its-starter", "hooks/lib/session-handover/relay.js");
test("the body runs on after the relay has ended, with the ticket it was given", async () => {
  const dir = F.under("relay");
  const at = (n) => path.join(dir, n);
  const src = JSON.stringify(path.join(F.P.ROOT, "hooks/lib/session-handover/relay.js"));
  // Stands in for bin/session-handover: `relay <kind> --ticket <id>` is the middle process, `<kind> --ticket <id>` the body.
  fs.writeFileSync(at("program.js"), `const fs = require("fs"); const a = process.argv.slice(2);
if (a[0] === "relay") { fs.writeFileSync(${JSON.stringify(at("middle"))}, String(process.pid)); require(${src}).relay({ kind: a[1], ticketId: a[3] }, { program: __filename }); }
else { fs.writeFileSync(${JSON.stringify(at("args"))}, a.join(" ")); let n = 0; const t = setInterval(() => { fs.writeFileSync(${JSON.stringify(at("ticks"))}, String(n += 1)); if (n >= 40) clearInterval(t); }, 50); }`);
  const id = F.P.uuid(5);
  relay.start({ kind: "settle", ticketId: id }, { program: at("program.js") });
  // Never goes back: a read that lands inside the body's rewrite of the file sees it empty.
  let seen = 0;
  const ticks = () => { try { seen = Math.max(seen, Number(fs.readFileSync(at("ticks"), "utf8"))); } catch { /* not written yet */ } return seen; };
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(ok(), "timed out"); };
  const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
  await until(() => ticks() > 0);
  await until(() => gone(Number(fs.readFileSync(at("middle"), "utf8"))));
  const n = ticks();
  await until(() => ticks() > n);
  assert.strictEqual(fs.readFileSync(at("args"), "utf8"), `settle --ticket ${id}`);
  await until(() => ticks() >= 40);
});
caseEnd();

// seated(dirty) -> a session of a linked worktree at `docs`; a staged document in `dirty` settles docs by evidence there.
let n = 0;
function seated(dirty) {
  const wt = path.join(F.TMP, `wt-${n += 1}`).replace(/\\/g, "/");
  F.git(F.REPO, "worktree", "add", "-q", "-b", `b${n}`, wt);
  const dir = dirty === "main" ? F.REPO : wt;
  fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
  fs.writeFileSync(path.join(dir, "docs", `n${n}.md`), "x\n");
  F.git(dir, "add", "docs");
  return { wt, sid: F.workflowAt("docs", { cwd: wt, worktree: wt }) };
}
const started = (sid, cwd) => F.node("hooks/session-start-followup.js", [], { cwd, env: { CLAUDE_PROJECT_DIR: cwd }, input: { session_id: sid, cwd, source: "resume", hook_event_name: "SessionStart" } });

caseBegin("handover-restart-session-start", "hooks/session-start-followup.js");
test("a session restarted in the main worktree is shown the next step of its own worktree", () => {
  const { wt, sid } = seated("worktree");
  assert.match(started(sid, wt).out, /review-docs/, "the fixture's own evidence does not settle docs");
  const r = started(sid, F.REPO);
  assert.match(r.out, /review-docs/);
  assert.doesNotMatch(r.out, /\/update-docs/);
});
test("the evidence of the main worktree settles nothing in its state", () => {
  const { sid } = seated("main");
  const r = started(sid, F.REPO);
  F.git(F.REPO, "reset", "-q");
  assert.match(r.out, /\/update-docs/);
  assert.strictEqual(F.P.io().readState(sid).steps.docs.status, "pending");
});
caseEnd();
