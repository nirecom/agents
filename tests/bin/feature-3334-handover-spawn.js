"use strict";
// Tests: bin/lib/session-spawn/index.js, bin/lib/session-spawn/args.js, bin/lib/session-spawn/launch.js, hooks/lib/session-reservations/spawn.js, hooks/lib/session-reservations/stage.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover, session-spawn
//
// #3334: a valid ticket lets the downstream start beside its own upstream, and lets nothing else through.
// TL3 gap: a real `claude --bg` and `claude --resume ... --bg`, and that the resumed session keeps its ID.
// Closest-to-action mitigation: the stub `claude` of #3380 records the arguments the real launch code gives it.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");
const S = require("./feature-3380-spawn-cli/fixture");

const { P } = F;
const W = S.makeWorld();
after(() => { W.dispose(); F.cleanup(); });

const args = F.load("bin/lib/session-spawn/args.js");
const launcher = F.load("bin/lib/session-spawn/launch.js");
const stage = F.load("hooks/lib/session-reservations/stage.js");

// Stands in for the detached `run`: no terminal, CLAUDECODE set.
fs.writeFileSync(path.join(W.agents, "bin", "handover-driver.js"), `const o = JSON.parse(process.argv[2]);
require("./lib/session-spawn/index.js").spawnSession(o).then((r) => process.stdout.write(JSON.stringify(r)));`);

const KEY = "owner/repo#1";
function worker(c, sid, key = KEY) {
  P.seedState(sid, { wfInit: "complete", ctx: { cwd: W.proj, git_branch: "main", transcript_path: "/fixture/t/s.jsonl" } });
  P.writeRaw(sid, Object.assign(P.raw(sid), { pm_owner_records: { [key]: {} } }));
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), `# Fixture\n\n## Issues\n\n- ${key}\n`);
  c.session(sid);
}
function manager(c, sid, name = "Ops") {
  P.seedPm(sid, P.pm({ id: `pm-${sid.slice(0, 8)}`, name }), { wfInit: null, ctx: { cwd: W.proj, git_branch: "main", transcript_path: "/fixture/t/s.jsonl" } });
  c.session(sid);
}
// begin(type, { env, over, at }) -> a live upstream with a ticket; go(extra) runs the launch for it.
function begin(type, o = {}) {
  const c = W.fresh({ env: o.env });
  const up = F.nextSid();
  (type === "pm" ? manager : worker)(c, up);
  const ticket = F.putTicket(Object.assign({ session_type: type, upstream: { sid: up, cwd: W.proj, checkout: W.proj } }, o.over), { dir: path.join(c.home, ".agents", "session-handover"), issuedAt: Date.now() - (o.age || 0) });
  const go = (handover = { ticketId: ticket.ticket_id }) => {
    const r = c.run("bin/handover-driver.js", [JSON.stringify({ kind: type, origin: "handover", cwd: W.proj, deadline: null, handover })], { env: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: up } });
    try { return JSON.parse(r.out); } catch { return { ok: null, reason: r.all.slice(0, 400) }; }
  };
  return { c, up, ticket, go };
}
const started = (b, r) => {
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const { argv } = b.c.only();
  assert.ok(argv.includes(`/resume-session --from ${b.up} --ticket ${b.ticket.ticket_id}`), argv.join(" | "));
};
const refused = (b, r, reason, name) => {
  assert.strictEqual(r.ok, false, `${name}: ${JSON.stringify(r)}`);
  if (reason) assert.strictEqual(r.reason, reason, name);
  assert.strictEqual(b.c.calls().length, 0, `${name}: claude was called`);
};

caseBegin("handover-spawn-exception", "bin/lib/session-spawn/index.js");
test("a valid ticket starts the downstream at the limit, beside its upstream, from no terminal", () => {
  for (const type of ["workflow", "pm"]) {
    const b = begin(type, { env: "MAX_SESSIONS_PER_HOST=1\n" });
    started(b, b.go());
    assert.ok(S.samePath(b.c.only().cwd || W.proj, W.proj), "not started in the main worktree");
  }
});
test("nothing but a valid ticket of this upstream opens the exception", () => {
  for (const type of ["workflow", "pm"]) {
    for (const [name, o, handover] of [
      ["no ticket", {}, null],
      ["an unknown ticket", {}, { ticketId: P.uuid(7) }],
      ["not an id", {}, { ticketId: "../x" }],
      ["expired", { age: F.DAY }],
      ["cancelled", { over: { status: "cancelled" } }],
      ["already established", { over: { status: "established" } }],
      ["a ticket of the other session type", { over: { session_type: type === "pm" ? "workflow" : "pm" } }],
    ]) {
      const b = begin(type, o);
      refused(b, b.go(handover === undefined ? undefined : handover), null, `${type}, ${name}`);
    }
  }
});
test("the ticket excuses only its own upstream", () => {
  const second = begin("workflow");
  worker(second.c, F.nextSid());
  refused(second, second.go(), "running", "another session of the same issue");
  const starting = begin("workflow");
  const at = new Date().toISOString();
  starting.c.seedReservations([{ id: "1.s1", purpose: "session-spawn", issue: `spawn:${KEY}`, holder_session: null, reserved_at: at, expires_at: "9999-12-31T23:59:59.999Z", claimed_by: null,
    spawn: { launch_id: P.uuid(8), short_id: null, kind: "workflow", weight: 1, issues: [KEY], name: null, launch_until: new Date(Date.now() + 100000).toISOString(), claude_dir: starting.c.config, prior: [] } }]);
  refused(starting, starting.go(), "starting", "another launch of the same issue");
  const other = begin("pm");
  manager(other.c, F.nextSid());
  refused(other, other.go(), "pm-name-taken", "another PM of the same name");
});
caseEnd();

caseBegin("handover-spawn-qcd-claim", "hooks/lib/session-reservations/spawn.js");
test("the reservation its own upstream claimed does not refuse, and stays", () => {
  const b = begin("workflow");
  const claim = S.qcdRecord(KEY, { claimed_by: b.up });
  b.c.seedReservations([claim]);
  started(b, b.go());
  assert.ok(b.c.reservations().some((r) => r.id === claim.id && r.claimed_by === b.up), "the claimed reservation is gone");
});
test("a reservation another live session claimed still refuses", () => {
  const b = begin("workflow");
  const other = F.nextSid();
  worker(b.c, other, "owner/repo#77");
  b.c.seedReservations([S.qcdRecord(KEY, { claimed_by: other })]);
  refused(b, b.go(), "running", "claimed by another");
});
caseEnd();

caseBegin("handover-spawn-first-prompt", "bin/lib/session-spawn/args.js");
test("the first prompt names both ids, and the plain forms stay", () => {
  const sid = F.nextSid();
  const id = P.uuid(6);
  assert.strictEqual(args.firstPrompt({ kind: "workflow", handover: { fromSid: sid, ticketId: id }, refs: [] }), `/resume-session --from ${sid} --ticket ${id}`);
  assert.match(args.firstPrompt(args.parseWf(["1"])), /^\/wf-init\b/);
});
caseEnd();

caseBegin("handover-launch-of-session", "hooks/lib/session-reservations/stage.js");
test("the launch of a session is found through the job record, not through its first 8 digits", () => {
  const plain = F.launched(`abcdef01-0000-4000-8000-${"1".repeat(12)}`, { attachId: "abcdef01" });
  const cleared = F.launched(F.nextSid(), { attachId: "abcdef02" });
  for (const l of [plain, cleared]) assert.deepStrictEqual(stage.launchOfSession(l.sid), { launch_id: l.launchId, attach_id: l.attachId });
  assert.strictEqual(stage.launchOfSession(F.nextSid()), null, "a session with no launch record");
  fs.rmSync(path.join(F.CFG, "jobs", "abcdef02"), { recursive: true });
  assert.strictEqual(stage.launchOfSession(cleared.sid), null, "no job record");
  fs.writeFileSync(F.spawnFile(cleared.launchId, ".id"), "not-an-id");
  assert.deepStrictEqual(stage.launchOfSession(plain.sid), { launch_id: plain.launchId, attach_id: plain.attachId }, "a broken .id beside it");
});
caseEnd();

caseBegin("handover-spawn-local-llm", "bin/lib/session-spawn/index.js");
test("the downstream uses the local LLM exactly when its upstream's settings name a gateway", () => {
  for (const [url, wants] of [["http://127.0.0.1:9", true], ["", false], [null, false]]) {
    const attach = "abcdef0a";
    const launchId = P.uuid(0x900 + (wants ? 1 : url === null ? 2 : 3));
    const b = begin("workflow", { env: "MAX_SESSIONS_PER_HOST=9\n", over: {} });
    const dir = path.join(b.c.home, ".agents", "session-spawn");
    F.putJson(path.join(dir, `${launchId}.settings.json`), { env: url === null ? {} : { ANTHROPIC_BASE_URL: url } });
    fs.writeFileSync(path.join(dir, `${launchId}.id`), attach);
    F.putTicket(Object.assign(b.ticket, { upstream: Object.assign(b.ticket.upstream, { launch_id: launchId, attach_id: attach }) }), { dir: path.join(b.c.home, ".agents", "session-handover"), issuedAt: Date.now() });
    const r = b.go();
    // No LOCAL_LLM_SETTINGS_FILE here, so asking for the local LLM shows as its refusal.
    if (wants) { assert.strictEqual(r.ok, false); assert.match(JSON.stringify(r), /LOCAL_LLM_SETTINGS_FILE/); } else started(b, r);
  }
});
caseEnd();

caseBegin("handover-restart-command", "bin/lib/session-spawn/launch.js");
test("the restart passes the full session ID, --bg and the prompt, and no other flag", async () => {
  const c = W.fresh();
  const sid = F.nextSid();
  const text = "go on; $(x) `y`\nsecond line";
  const env = Object.assign({}, c.env, { CLAUDECODE: "1" });
  c.control({ id: "a0a0a0a0" });
  const r = await launcher.resume({ claude: W.claude, sessionId: sid, prompt: text, cwd: W.proj, env, timeoutMs: 20000 });
  assert.deepStrictEqual([r.status, r.attachId], ["started", "a0a0a0a0"]);
  const call = c.only();
  assert.deepStrictEqual(call.argv, ["--resume", sid, "--bg", text]);
  assert.ok(!("CLAUDECODE" in call.env), "the caller's session variables reach claude");
});
caseEnd();
