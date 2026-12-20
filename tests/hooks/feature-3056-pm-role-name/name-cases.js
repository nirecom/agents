"use strict";
// Cases of tests/hooks/feature-3056-pm-role-name.js: names after a role moves (S3 (e)(f)). No case markers.

const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const V = require("./world");
const { ROUTES } = require("./routes");

const { F, W, P, roleOf, show, customTitle, nameNow, head, suffix8, transcriptOf } = V;
const { world, patchPm } = F;

// renamed(x) -> the name old is given once the route ran: when old typed the command itself (demote, remove), the
// writer runs before the title in that same prompt, so that prompt already carries the rename (the title hook emits a
// changed name once); otherwise old's next prompt does (outline (f): the name follows the state, shown by the title hook).
const renamed = (x) => (x.actor === x.old.sid ? x.r.title : nameNow(x.old.sid));

exports.routeNames = () => {
  for (const [label, go] of Object.entries(ROUTES)) {
    test(`S3 (f) ${label}: the state role moves first; old's next (or the same, when old ran it) prompt renames it to the matching head, PM name and sid- kept`, () => world(() => {
      const x = go("mark");
      assert.ok(!x.r.block, `${label} accepted: ${show(x.r)}`);
      // The name still carries the old head here: the role is already the state's.
      assert.strictEqual(roleOf(x.old.sid).role, x.after.role, `${label}: role ${show(P.readPm(x.old.sid))}`);
      const n = renamed(x);
      assert.strictEqual(head(n), x.after.head, `${label}: ${n}`);
      assert.ok(n.startsWith(`${x.after.head} PM-a:`) && n.endsWith(suffix8(x.old.sid)), `${label}: ${n}`);
    }));
  }
  for (const label of ["--from", "/clear", "remove"]) {
    test(`S3 (f) ${label}: a hand-made [PML2]-obsolete name is left as it is`, () => world(() => {
      const x = ROUTES[label]("obsolete");
      assert.ok(!x.r.block, `${label} accepted: ${show(x.r)}`);
      assert.strictEqual(roleOf(x.old.sid).role, "retired");
      // When old ran the route itself, that prompt is the one that would rewrite the name.
      if (x.actor === x.old.sid) assert.strictEqual(x.r.title, null, `${label}: the route's own prompt rewrote the obsolete name: ${show(x.r)}`);
      assert.strictEqual(nameNow(x.old.sid), null, `${label}: the obsolete name is not rewritten`);
    }));
  }
};

exports.reattach = () => {
  test("S3 (f) a retired PM that is a PM again loses the retired postfix on its next prompt", () => world(() => {
    const x = ROUTES.remove("mark");
    assert.strictEqual(head(renamed(x)), "[PML2-retired]", show(x.r));
    // Claude Code shows the emitted name: unwritten, the older name would read as a user-given one.
    customTitle(x.old.sid, renamed(x));
    patchPm(x.old.sid, { archived_at: null });
    assert.strictEqual(roleOf(x.old.sid).role, "pml2");
    const n = nameNow(x.old.sid);
    assert.ok(typeof n === "string" && n.startsWith("[PML2] PM-a:"), String(n));
  }));
  test("S3 (f) demote leaves an active [PM], never a retired postfix (the PM stays)", () => world(() => {
    const x = ROUTES.demote("mark");
    const n = renamed(x);
    assert.ok(typeof n === "string" && n.startsWith("[PM] PM-a:"), String(n));
    assert.doesNotMatch(n, /-retired\]/);
  }));
};

// pmless: a session without `pm` is a workflow session by state, but an active level head left in its last name gets
// that level's retired postfix (outline Adopted approach, role judgement item; detail S3; intent (f)). The head is the
// only change: the rest of the name stays. A hand-made -obsolete name and a name with no head are left as they are.
exports.pmless = () => {
  for (const [label, before, want] of [
    ["a PML2 name", (sid) => `[PML2] PM-a: Fixture title ${suffix8(sid)}`, "[PML2-retired]"],
    ["a PM name", (sid) => `[PM] PM-a: Fixture title ${suffix8(sid)}`, "[PM-retired]"],
    ["a hand-typed [PM] name", () => "[PM] manual", "[PM-retired]"],
  ]) {
    test(`S3 (f) no pm, ${label} shown: the next prompt adds the retired postfix to that level, the rest kept, once`, () => world(() => {
      const sid = V.workflow();
      const old = before(sid);
      customTitle(sid, old);
      assert.strictEqual(roleOf(sid).role, "workflow", "the state says workflow");
      const n = nameNow(sid);
      assert.strictEqual(head(n), want, `${label}: ${n}`);
      assert.strictEqual(n.slice(want.length), old.slice(head(old).length), `${label}: the rest of the name is kept: ${n}`);
      customTitle(sid, n);
      assert.strictEqual(nameNow(sid), null, "once: a retired head is left as it is");
    }));
  }
  for (const [label, name] of [["a hand-made [PML2]-obsolete name", (sid) => `[PML2]-obsolete PM-a: Fixture title ${suffix8(sid)}`], ["a name with no level head", () => "my own name"]]) {
    test(`S3 (f) no pm, ${label} shown: left as it is`, () => world(() => {
      const sid = V.workflow();
      customTitle(sid, name(sid));
      assert.strictEqual(nameNow(sid), null);
    }));
  }
};

// sessionStart(sid, source) ->the spawned hooks/session-start.js for sid (its own transcript), env pins as the process.
function sessionStart(sid, source) {
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  const input = { session_id: sid, hook_event_name: "SessionStart", source, transcript_path: transcriptOf(sid), cwd: W.home };
  return cp.spawnSync(process.execPath, [path.join(P.ROOT, "hooks", "session-start.js")], { cwd: W.home, env, input: JSON.stringify(input), encoding: "utf8", timeout: 60000 });
}
// copiedName(nu, oldSid) -> nu's transcript as /clear leaves it: the derived-from row, then the old name copied over.
function copiedName(nu, oldSid) {
  fs.appendFileSync(transcriptOf(nu), JSON.stringify({ type: "derived-from", v: 1, sessionId: nu, sessions: [{ type: "claude_code_session", id: oldSid, via: "clear" }] }) + "\n");
  customTitle(nu, `[PML2] PM-a: Fixture title ${suffix8(oldSid)}`);
}

exports.clearRename = () => {
  test("S3 (e) after /clear the copied name is not the user's: the first prompt renames once to the session's own name", () => world(() => {
    const oldSid = V.workflow();
    const nu = W.nextSid();
    copiedName(nu, oldSid);
    const r = sessionStart(nu, "clear");
    assert.strictEqual(r.status, 0, r.stderr);
    const mark = require(path.join(P.ROOT, "hooks", "workflow-state", "state-io", "control-dir")).getSessionControlDir(nu);
    assert.ok(fs.readdirSync(mark).includes(V.SN().RESUME_MARK_FILE), `SessionStart(clear) arms the resume mark: ${fs.readdirSync(mark)}`);
    const n = nameNow(nu);
    assert.ok(typeof n === "string" && n.endsWith(suffix8(nu)) && !n.startsWith("[PM"), `renamed to its own name: ${n}`);
    assert.strictEqual(nameNow(nu), null, "only once");
  }));
  test("S3 (e) /clear that hands the PM over: the new sid's first prompt names it [PML2] with the new sid's own sid- suffix", () => world(() => {
    const old = V.pm("PM-a", F.rec({ "o/x": 1 }));
    V.shown(old.sid);
    const nu = W.nextSid();
    P.seedState(nu);
    V.root(nu);
    copiedName(nu, old.sid);
    P.load("hooks/pm-session/clear-handover.js").arm(nu);
    const r = V.respond(nu, "hello");
    assert.ok(!r.block, `first prompt accepted: ${show(r)}`);
    assert.strictEqual(roleOf(nu).role, "pml2", `the new sid holds the PM: ${show(P.readPm(nu))}`);
    const n = r.title;
    assert.ok(typeof n === "string" && n.startsWith("[PML2] ") && n.endsWith(suffix8(nu)), `renamed to [PML2] ... ${suffix8(nu)}: ${n}`);
    assert.ok(!n.includes(suffix8(old.sid)), `the copied old suffix is gone: ${n}`);
  }));
  test("S3 (e) control: after a startup the copied custom-title stays the user's name (no rename)", () => world(() => {
    const oldSid = V.workflow();
    const nu = W.nextSid();
    copiedName(nu, oldSid);
    const r = sessionStart(nu, "startup");
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(nameNow(nu), null);
  }));
};
