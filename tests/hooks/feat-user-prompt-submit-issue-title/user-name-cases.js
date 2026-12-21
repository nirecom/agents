"use strict";
// User-name cases of tests/hooks/feat-user-prompt-submit-issue-title-user-name.js (#3283). No case markers.
// Assumed contract (detail plan S4-S7): a PM / retired session keeps a /rename the user made. The hook keeps its own
// record per session, <WORKFLOW_STATE_DIR>/<sid>.control/issue-title-own.json {v, last_emitted, copied, retired_done}.
// A custom-title equal to the hook's own last_emitted is the hook's name; any other is the user's. A user name on a
// retiring PM gets the retired head once (retired_done), and a custom-title equal to the candidate is taken in (exit).
// Transcripts are real files per session; customTitle / shown append the custom-title rows Claude Code writes.
const assert = require("node:assert");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const PS = require("../../lib/pm-state-fixture");
const { sfx } = require("./name-cases");
const { seedPm } = require("./length-cases");

const ORIGIN = "https://github.com/o/r.git";
const OWN_FILE = "issue-title-own.json";
const RETIRED_AT = "2026-11-05T00:00:00.000Z";

function world(F) {
  const base = fs.mkdtempSync(path.join(path.dirname(F.neutral), "user-name-"));
  const tp = (sid) => { const p = path.join(base, `t-${sid}.jsonl`); if (!fs.existsSync(p)) fs.writeFileSync(p, ""); return p; };
  const customTitle = (sid, name) => fs.appendFileSync(tp(sid), JSON.stringify({ type: "custom-title", customTitle: name, sessionId: sid }) + "\n");
  const input = (sid, extra) => Object.assign(F.input(sid, "hello"), { transcript_path: tp(sid), __origin: ORIGIN }, extra || {});
  const prompt = (sid) => require(F.ENTRY).run(input(sid), F.deps());
  // shown(sid) -> prompt, with the emitted name written back as the custom-title Claude Code shows.
  const shown = (sid) => { const n = prompt(sid); if (typeof n === "string") customTitle(sid, n); return n; };
  const ownPath = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`, OWN_FILE);
  const own = (sid) => { try { return JSON.parse(fs.readFileSync(ownPath(sid), "utf8")); } catch (_) { return null; } };
  const patchState = (sid, fn) => { const p = F.WS.getStatePath(sid); const st = JSON.parse(fs.readFileSync(p, "utf8")); fn(st); fs.writeFileSync(p, JSON.stringify(st)); };
  const patchPm = (sid, fields) => patchState(sid, (st) => Object.assign(st.pm, fields));
  const pmSid = (issues, extra) => seedPm(F, Object.assign(PS.pm({ issues: issues || [5101] }), extra || {}));
  const PML2 = { pml2: { repos: [{ repo: "o/x", at: "2026-11-01T00:00:00.000Z" }], all: null } };
  const pmName = (sid, refs, title) => `[PM] PM-infra: ${refs} ${title}${sfx(sid)}`;
  const retiredName = (sid) => `[PM-retired] PM-infra: PM infra theme${sfx(sid)}`;
  return { base, tp, customTitle, input, prompt, shown, ownPath, own, patchState, patchPm, pmSid, PML2, pmName, retiredName };
}

// UN1-UN3 — an active PM keeps the user's /rename; the candidate itself is the exit back to the hook's names.
function activeUserName(F) {
  const W = world(F);
  test("UN1 an active PM whose custom-title is a user name X emits nothing and leaves X", () => {
    const sid = W.pmSid();
    W.customTitle(sid, "X");
    assert.strictEqual(W.prompt(sid), null);
  });
  test("UN2 after UN1 a refs change (/pm-add) still emits nothing", () => {
    const sid = W.pmSid();
    W.customTitle(sid, "X");
    W.prompt(sid);
    W.patchPm(sid, { issues: [{ number: 5101 }, { number: 5102 }] });
    assert.strictEqual(W.prompt(sid), null);
  });
  test("UN3 a custom-title equal to the candidate is taken into the own record; the next refs change emits again", () => {
    const sid = W.pmSid();
    const cand = W.pmName(sid, "#5101", "Title5101");
    W.customTitle(sid, cand);
    assert.strictEqual(W.prompt(sid), null, "the candidate the user typed is not emitted again");
    const o = W.own(sid);
    assert.ok(o, `no own record at ${W.ownPath(sid)}`);
    assert.strictEqual(o.last_emitted, cand);
    W.patchPm(sid, { issues: [{ number: 5101 }, { number: 5102 }] });
    assert.strictEqual(W.prompt(sid), W.pmName(sid, "#5101 #5102", "Title5101"));
  });
  // The real order: the hook names the PM (shown, so the own record exists), then the user renames it.
  test("UN1/UN2 emitted, then renamed to X: the next prompt and a refs change leave X", () => {
    const sid = W.pmSid();
    assert.strictEqual(W.shown(sid), W.pmName(sid, "#5101", "Title5101"));
    W.customTitle(sid, "X");
    assert.strictEqual(W.prompt(sid), null, "the next prompt overwrote the user's /rename");
    W.patchPm(sid, { issues: [{ number: 5101 }, { number: 5102 }] });
    assert.strictEqual(W.prompt(sid), null, "a refs change overwrote the user's /rename");
  });
}

// UN4-UN9 — a retiring PM with a user name gets the retired head on that name, once.
function retiredUserName(F) {
  const W = world(F);
  const HANDOVER = { successor_session_id: PS.uuid(0x3283) };
  for (const [label, retire] of [["handed over", HANDOVER], ["archived", { archived_at: RETIRED_AT }]]) {
    test(`UN4/UN5 ${label}: the user name [PM] mine keeps its body and suffix under [PM-retired]`, () => {
      const sid = W.pmSid([], retire);
      W.customTitle(sid, `[PM] mine${sfx(sid)}`);
      assert.strictEqual(W.prompt(sid), `[PM-retired] mine${sfx(sid)}`);
    });
  }
  // The real order: the hook names the active PM (shown), the user renames it, then the PM retires — the retire
  // happens with an own record in place (the cases above retire before the first prompt, with none).
  // An active PML2 must be a PM of its own holding its repo alone: the world is shared, every PS.pm() has one id
  // (levelOf finds the first PM of that id), and W.PML2's o/x is held by other PMs already.
  let solo = 0;
  const ownPml2 = () => {
    const n = String(++solo).padStart(4, "0");
    return { id: `pm-unsolo${n}`, pml2: { repos: [{ repo: `o/un-solo-${n}`, at: "2026-11-02T00:00:00.000Z" }], all: null } };
  };
  for (const [lv, level, head] of [["PML1", () => ({}), "PM"], ["PML2", ownPml2, "PML2"]]) {
    for (const [label, retire] of [["handed over", HANDOVER], ["archived", { archived_at: RETIRED_AT }]]) {
      test(`UN4/UN5 ${lv} emitted, renamed, then ${label}: the user name keeps its body and suffix under [${head}-retired]`, () => {
        const sid = W.pmSid(null, level());
        const first = W.shown(sid);
        assert.ok(typeof first === "string" && first.startsWith(`[${head}] PM-infra:`), `the active PM was not named: ${first}`);
        W.customTitle(sid, `[${head}] mine${sfx(sid)}`);
        assert.strictEqual(W.prompt(sid), null, "the user's /rename was overwritten while active");
        W.patchPm(sid, retire);
        assert.strictEqual(W.prompt(sid), `[${head}-retired] mine${sfx(sid)}`);
      });
    }
  }
  test("UN6/UN8 emitted, renamed, then retired: a head-less name gets the head; one already at [PM-retired] is left and marked", () => {
    const one = W.pmSid();
    assert.strictEqual(W.shown(one), W.pmName(one, "#5101", "Title5101"));
    W.customTitle(one, "mine");
    assert.strictEqual(W.prompt(one), null, "the user's /rename was overwritten while active");
    W.patchPm(one, HANDOVER);
    assert.strictEqual(W.prompt(one), "[PM-retired] mine");
    const two = W.pmSid();
    assert.strictEqual(W.shown(two), W.pmName(two, "#5101", "Title5101"));
    W.customTitle(two, "[PM-retired] mine");
    assert.strictEqual(W.prompt(two), null, "the user's /rename was overwritten while active");
    W.patchPm(two, HANDOVER);
    assert.strictEqual(W.prompt(two), null);
    const o = W.own(two);
    assert.ok(o && o.retired_done === true, `retired_done not set: ${JSON.stringify(o)}`);
  });
  test("UN5 PML2 archived: [PML2] mine becomes [PML2-retired] mine", () => {
    const sid = W.pmSid([], Object.assign({ archived_at: RETIRED_AT }, W.PML2));
    W.customTitle(sid, `[PML2] mine${sfx(sid)}`);
    assert.strictEqual(W.prompt(sid), `[PML2-retired] mine${sfx(sid)}`);
  });
  test("UN6 a head-less user name gets the level's retired head in front (PML1 and PML2)", () => {
    const one = W.pmSid([], HANDOVER);
    W.customTitle(one, "mine");
    assert.strictEqual(W.prompt(one), "[PM-retired] mine");
    const two = W.pmSid([], Object.assign({}, HANDOVER, W.PML2));
    W.customTitle(two, "mine");
    assert.strictEqual(W.prompt(two), "[PML2-retired] mine");
  });
  test("UN7 a head-less user name near NAME_MAX keeps the head and the suffix and cuts the body with …", () => {
    const sid = W.pmSid([], HANDOVER);
    W.customTitle(sid, `${"m".repeat(250)}${sfx(sid)}`);
    const got = W.prompt(sid);
    assert.strictEqual(got, `[PM-retired] ${"m".repeat(173)}…${sfx(sid)}`);
    assert.ok(got.length <= 200, `longer than NAME_MAX: ${got.length}`);
  });
  for (const shown of ["[PM-retired] mine", "[PML2]-obsolete mine"]) {
    test(`UN8 a user name already at ${shown.split(" ")[0]} emits nothing and sets the retired_done mark`, () => {
      const sid = W.pmSid([], HANDOVER);
      W.customTitle(sid, shown);
      assert.strictEqual(W.prompt(sid), null);
      const o = W.own(sid);
      assert.ok(o && o.retired_done === true, `retired_done not set: ${JSON.stringify(o)}`);
    });
  }
  test("UN9 after UN4 a second user /rename to [PM] again is left alone", () => {
    const sid = W.pmSid([], HANDOVER);
    W.customTitle(sid, `[PM] mine${sfx(sid)}`);
    assert.strictEqual(W.shown(sid), `[PM-retired] mine${sfx(sid)}`);
    W.customTitle(sid, "[PM] again");
    assert.strictEqual(W.prompt(sid), null);
  });
}

// UN10-UN12 — the hook's own name retires once; a shared record moved by another session does not re-emit it.
function retiredOnce(F) {
  const W = world(F);
  test("UN10 a retiring PM showing the hook's name gets the retired name once, then nothing even if the shared value moves", () => {
    const sid = W.pmSid();
    assert.strictEqual(W.shown(sid), W.pmName(sid, "#5101", "Title5101"));
    W.patchPm(sid, { successor_session_id: PS.uuid(0x3284) });
    assert.strictEqual(W.shown(sid), W.retiredName(sid));
    const rec = F.readRecord(sid);
    rec.last_emitted = "other";
    fs.writeFileSync(F.recordPath(sid), JSON.stringify(rec));
    assert.strictEqual(W.prompt(sid), null, "the retired name was emitted again after the shared value moved");
  });
  test("UN11 retired, back to pm (emits the PM name), retired again: the mark stays and nothing is emitted", () => {
    const sid = W.pmSid();
    assert.strictEqual(W.shown(sid), W.pmName(sid, "#5101", "Title5101"));
    W.patchPm(sid, { successor_session_id: PS.uuid(0x3285) });
    assert.strictEqual(W.shown(sid), W.retiredName(sid));
    W.patchPm(sid, { successor_session_id: null });
    assert.strictEqual(W.shown(sid), W.pmName(sid, "#5101", "Title5101"), "the pm route emits as usual");
    W.patchPm(sid, { successor_session_id: PS.uuid(0x3285) });
    assert.strictEqual(W.prompt(sid), null);
    const o = W.own(sid);
    assert.ok(o && o.retired_done === true, `retired_done lost: ${JSON.stringify(o)}`);
  });
  test("UN12 retired A and its downstream B take turns on one chain record: B follows its refs, A emits once", () => {
    const a = W.pmSid([5101]);
    const b = W.pmSid([5201]);
    W.patchState(b, (st) => { st.first_session_id = a; st.previous_session_ids = [a]; });
    W.patchPm(a, { successor_session_id: b });
    assert.strictEqual(W.shown(a), W.retiredName(a));
    assert.strictEqual(W.shown(b), W.pmName(b, "#5201", "Title5201"));
    assert.strictEqual(W.shown(a), null, "A re-emitted after B wrote the shared record");
    W.patchPm(b, { issues: [{ number: 5201 }, { number: 5202 }] });
    assert.strictEqual(W.shown(b), W.pmName(b, "#5201 #5202", "Title5201"));
    assert.strictEqual(W.shown(a), null, "A re-emitted on the second turn");
    W.patchPm(b, { issues: [{ number: 5201 }, { number: 5202 }, { number: 5203 }] });
    assert.strictEqual(W.shown(b), W.pmName(b, "#5201 #5202 #5203", "Title5201"));
  });
  // A directory at the shared record's path fails its rename on every platform; the own record beside it stays writable.
  test("UN14 a failed shared write emits nothing and leaves the own record; the next prompt gives the retired user name", () => {
    const sid = W.pmSid();
    assert.strictEqual(W.shown(sid), W.pmName(sid, "#5101", "Title5101"));
    W.customTitle(sid, `[PM] mine${sfx(sid)}`);
    assert.strictEqual(W.prompt(sid), null, "the user's /rename was overwritten while active");
    W.patchPm(sid, { successor_session_id: PS.uuid(0x3286) });
    const before = W.own(sid);
    assert.ok(before && before.retired_done === false, `unexpected own record: ${JSON.stringify(before)}`);
    const shared = F.recordPath(sid);
    const body = fs.readFileSync(shared, "utf8");
    fs.rmSync(shared);
    fs.mkdirSync(shared);
    try {
      assert.strictEqual(W.prompt(sid), null, "a name was emitted although the shared record was not written");
      assert.deepStrictEqual(W.own(sid), before, "the own record remembers an emit that was never given");
    } finally {
      fs.rmdirSync(shared);
      fs.writeFileSync(shared, body);
    }
    assert.strictEqual(W.prompt(sid), `[PM-retired] mine${sfx(sid)}`);
  });
}

// alone(fn) — fn against a fresh state / plans dir whose PM id migration is recorded done (the /clear hand-over
// scans every PM state in the root); the pins come back after.
function alone(fn) {
  const saved = { s: process.env.WORKFLOW_STATE_DIR, p: process.env.WORKFLOW_PLANS_DIR };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "user-name-alone-"));
  for (const d of ["state", "plans"]) fs.mkdirSync(path.join(dir, d));
  process.env.WORKFLOW_STATE_DIR = path.join(dir, "state");
  process.env.WORKFLOW_PLANS_DIR = path.join(dir, "plans");
  const at = "2026-12-01T00:00:00.000Z";
  fs.writeFileSync(path.join(dir, "state", "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: at, notes_done_at: at, done_at: at }));
  try { return fn(); } finally {
    process.env.WORKFLOW_STATE_DIR = saved.s;
    process.env.WORKFLOW_PLANS_DIR = saved.p;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// UN13 — a /clear hand-over without a resume mark: the copied custom-title is not the user's; a later /rename is.
function clearHandover(F) {
  const W = world(F);
  test("UN13 /clear hand-over with no resume mark: the copied name is not a user name; after the own record a /rename stays", () => alone(() => {
    const old = PS.uuid(0x3283a);
    PS.seedPm(old, PS.pm({ id: "pm-unclearaaa", name: "PM-un13", issues: [{ number: 5301, repo: "o/r" }] }));
    const nu = PS.uuid(0x3283b);
    PS.seedState(nu, { ctx: { cwd: F.neutral, git_branch: "main", transcript_path: W.tp(nu) } });
    fs.appendFileSync(W.tp(nu), JSON.stringify({ type: "derived-from", v: 1, sessionId: nu, sessions: [{ type: "claude_code_session", id: old, via: "clear" }] }) + "\n");
    W.customTitle(nu, `[PM] PM-un13: #5301 Title5301${sfx(old)}`);
    PS.load("hooks/pm-session/clear-handover.js").arm(nu);
    const { createHookBudget } = require(path.join(F.ROOT, "hooks", "pm-session", "budget.js"));
    const deps = Object.assign(F.deps(), { budget: createHookBudget({ startedAt: Date.now() }) });
    const r = require(path.join(F.ROOT, "hooks", "user-prompt-submit-issue-title", "title.js")).respond(W.input(nu), deps);
    assert.ok(PS.readPm(nu) && PS.readPm(old).successor_session_id === nu, `the PM was not handed over: ${JSON.stringify(PS.readPm(nu))}`);
    const mine = `[PM] PM-un13: #5301 Title5301${sfx(nu)}`;
    assert.strictEqual(r.title, mine, "the first prompt names the session by its own PM name");
    W.customTitle(nu, mine);
    W.customTitle(nu, "mine");
    W.patchPm(nu, { issues: PS.readPm(nu).issues.concat([{ number: 5302, repo: "o/r" }]) });
    assert.strictEqual(W.prompt(nu), null, "the user's /rename after the hand-over was overwritten");
    assert.strictEqual(deps.clearInherited, true, "maybeRun did not flag the hand-over on the deps it was given");
  }));
}

module.exports = { activeUserName, retiredUserName, retiredOnce, clearHandover };
