"use strict";
// Own-record cases of tests/hooks/feature-3056-pm-level-cost.js (#3283 S2, OR1-OR9). No case markers.
// Assumed contract (detail plan S4 / S6 / S7): record.js readOwn(sid) -> {exists, last_emitted, copied, retired_done}
// and writeOwn(sid, own) on <WORKFLOW_STATE_DIR>/<sid>.control/issue-title-own.json. A PM prompt dedups against the
// own record and returns a name only when both records were written. Without an own record a custom-title equal to the
// previous session's own last_emitted, or to the shared last_emitted, is the hook's name; any other is the user's.
// A /clear prompt whose home cannot be read emits nothing but keeps the copied name in own.copied.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ORIGIN = "https://github.com/o/r.git";
const OWN_FILE = "issue-title-own.json";
const TIMEOUT = () => ({ status: null, signal: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) });

// make(ctx) -> the helpers; ctx = {W, P, seed, patchPm, neutral} of the calling file.
function make(ctx) {
  const { W, P, seed, patchPm, neutral } = ctx;
  const TITLE = () => P.load("hooks/user-prompt-submit-issue-title/title.js");
  const RECORD = () => P.load("hooks/user-prompt-submit-issue-title/record.js");
  const tp = (sid) => { const p = path.join(neutral, `own-${sid}.jsonl`); if (!fs.existsSync(p)) fs.writeFileSync(p, ""); return p; };
  const append = (sid, row) => fs.appendFileSync(tp(sid), JSON.stringify(row) + "\n");
  const customTitle = (sid, name) => append(sid, { type: "custom-title", customTitle: name, sessionId: sid });
  const userRow = (sid) => append(sid, { type: "user", message: { role: "user", content: "next" }, sessionId: sid });
  const ctl = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`);
  const ownPath = (sid) => path.join(ctl(sid), OWN_FILE);
  const own = (sid) => { try { return JSON.parse(fs.readFileSync(ownPath(sid), "utf8")); } catch (_) { return null; } };
  const putFile = (sid, file, body) => { fs.mkdirSync(ctl(sid), { recursive: true }); fs.writeFileSync(path.join(ctl(sid), file), typeof body === "string" ? body : JSON.stringify(body)); };
  const putShared = (sid, last) => putFile(sid, "issue-title.json", { v: 1, last_emitted: last, titles: {}, failures: {} });
  const putOwn = (sid, last) => putFile(sid, OWN_FILE, { v: 1, last_emitted: last, copied: null, retired_done: false });
  const root = (sid) => { const st = P.raw(sid); st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: tp(sid) }); P.writeRaw(sid, st); };
  const pmRoot = (name, extra) => { const s = seed(name, undefined, extra); root(s.sid); return s; };
  // downstream(prev) -> a new sid holding prev's PM on prev's chain (first_session_id / previous_session_ids).
  const downstream = (prev) => {
    const sid = W.nextSid();
    P.seedState(sid);
    const st = P.raw(sid);
    st.first_session_id = prev;
    st.previous_session_ids = [prev];
    st.pm = P.readPm(prev);
    P.writeRaw(sid, st);
    return sid;
  };
  const deps = (extra) => Object.assign({ fetchTitle: () => "Fixture title", now: () => Date.now() }, extra || {});
  const failing = () => deps({ spawnSync: (cmd) => (cmd === "git" ? TIMEOUT() : { status: 1, stdout: "", stderr: "stub" }) });
  const input = (sid, extra) => Object.assign({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt: "next", cwd: W.home, __origin: ORIGIN, transcript_path: tp(sid) }, extra || {});
  const nameNow = (sid, d, extra) => TITLE().run(input(sid, extra), d || deps());
  const shown = (sid) => { const n = nameNow(sid); if (typeof n === "string") customTitle(sid, n); return n; };
  // nameOf(sid, holder) -> the hook's PM name for sid, whose issues are those of holder's PM (home o/r shows #N).
  const nameOf = (sid, holder) => {
    const pm = P.readPm(holder || sid);
    return `[PM] ${pm.name}: ${pm.issues.map((r) => `#${r.number}`).join(" ")} Fixture title${P.suffix(sid)}`;
  };
  const addIssue = (sid, ref) => patchPm(sid, { issues: P.readPm(sid).issues.concat([ref]) });
  return { TITLE, RECORD, tp, customTitle, userRow, ownPath, own, putFile, putShared, putOwn, root, pmRoot, downstream, deps, failing, input, nameNow, shown, nameOf, addIssue };
}

// OR1-OR3 — no own record yet: the previous session's own name and the shared name are the hook's, any other the user's.
function judgeWithoutRecord(ctx) {
  const { world, P } = ctx;
  test("OR1 a resumed sid without a record: the previous sid's own last_emitted is the hook's name, auto-update goes on", () => world(() => {
    const H = make(ctx);
    const a = H.pmRoot("PM-or1");
    const last = H.nameOf(a.sid);
    H.putOwn(a.sid, last);
    H.putShared(a.sid, "other");
    const b = H.downstream(a.sid);
    H.customTitle(b, last);
    const n = H.nameNow(b);
    assert.strictEqual(n, H.nameOf(b));
    const o = H.own(b);
    assert.ok(o && o.last_emitted === n, `own record of the new sid: ${JSON.stringify(o)}`);
    H.customTitle(b, n);
    H.addIssue(b, { number: 9901 });
    assert.strictEqual(H.nameNow(b), H.nameOf(b), "the auto-update stopped");
  }));
  test("OR2 without a record, a custom-title equal to the shared last_emitted is the hook's name", () => world(() => {
    const H = make(ctx);
    const a = H.pmRoot("PM-or2");
    const b = H.downstream(a.sid);
    const shared = H.nameOf(a.sid);
    H.putShared(a.sid, shared);
    H.customTitle(b, shared);
    const n = H.nameNow(b);
    assert.strictEqual(n, H.nameOf(b));
    const o = H.own(b);
    assert.ok(o && o.last_emitted === n, `own record: ${JSON.stringify(o)}`);
  }));
  test("OR3 without a record, a custom-title matching neither is the user's: nothing emitted", () => world(() => {
    const H = make(ctx);
    const a = H.pmRoot("PM-or3");
    H.putShared(a.sid, "something else");
    H.customTitle(a.sid, "the user's pick");
    assert.strictEqual(H.nameNow(a.sid), null);
    assert.ok(P.readPm(a.sid), "the PM is still there");
  }));
}

// OR4-OR7 — the /clear copied name survives an unresolved home; the first emit clears it; a /rename before it stays.
function copiedName(ctx) {
  const { world, P } = ctx;
  // cleared(H, name) -> a PM root on a /clear prompt (mark "clear") whose transcript holds another sid's copied name,
  // after that prompt ran with no writer origin (no __origin key), the origin read failing and no record home.
  const cleared = (H, name) => {
    const s = H.pmRoot(name, { issues: [{ number: 9950, repo: "o/r" }] });
    const copied = `[PM] ${name}: #9950 Fixture title${P.suffix(P.uuid(0x3283ff))}`;
    H.customTitle(s.sid, copied);
    require(path.join(P.ROOT, "hooks", "lib", "session-name.js")).armResumeMark(s.sid, "clear");
    const i = H.input(s.sid);
    delete i.__origin;
    const first = H.TITLE().run(i, H.failing());
    return { s, copied, first };
  };
  test("OR4 a /clear prompt with the home unreadable emits nothing and keeps the copied name in own.copied", () => world(() => {
    const H = make(ctx);
    const x = cleared(H, "PM-or4");
    assert.strictEqual(x.first, null);
    const o = H.own(x.s.sid);
    assert.ok(o && o.copied === x.copied, `own.copied: ${JSON.stringify(o)}`);
  }));
  test("OR5 the prompt after OR4 (mark used) with the copied name still shown emits the own name and clears copied", () => world(() => {
    const H = make(ctx);
    const x = cleared(H, "PM-or5");
    const n = H.nameNow(x.s.sid);
    assert.strictEqual(n, `[PM] PM-or5: #9950 Fixture title${P.suffix(x.s.sid)}`);
    const o = H.own(x.s.sid);
    assert.ok(o && o.copied === null && o.last_emitted === n, `own record after the emit: ${JSON.stringify(o)}`);
  }));
  test("OR6 after OR4 a user /rename Y before the first emit stays", () => world(() => {
    const H = make(ctx);
    const x = cleared(H, "PM-or6");
    H.customTitle(x.s.sid, "Y");
    assert.strictEqual(H.nameNow(x.s.sid), null);
  }));
  test("OR7 the emitted name's custom-title row lands before the next user row: still the hook's name", () => world(() => {
    const H = make(ctx);
    const s = H.pmRoot("PM-or7");
    const first = H.shown(s.sid);
    assert.strictEqual(first, H.nameOf(s.sid));
    H.userRow(s.sid);
    H.addIssue(s.sid, { number: 9971 });
    const n = H.nameNow(s.sid);
    assert.strictEqual(n, H.nameOf(s.sid), "the hook's own name was taken for the user's");
    const o = H.own(s.sid);
    assert.ok(o && o.last_emitted === n, `own record: ${JSON.stringify(o)}`);
  }));
}

// OR8-OR9 — an unwritable or broken own record: fail-open, retried, read as absent.
function ownRecordIo(ctx) {
  const { world } = ctx;
  test("OR8 an own record that cannot be written: no emit, no throw; the next prompt retries and emits", () => world(() => {
    const H = make(ctx);
    const s = H.pmRoot("PM-or8");
    fs.mkdirSync(H.ownPath(s.sid), { recursive: true });
    let first;
    assert.doesNotThrow(() => { first = H.nameNow(s.sid); });
    assert.strictEqual(first, null, "a name was returned though the own record was not written");
    fs.rmSync(H.ownPath(s.sid), { recursive: true, force: true });
    assert.strictEqual(H.nameNow(s.sid), H.nameOf(s.sid), "the next prompt did not retry");
    assert.ok(H.own(s.sid), "the retry wrote no own record");
  }));
  test("OR9 a broken own record is read as absent; readOwn drops mistyped fields", () => world(() => {
    const H = make(ctx);
    const s = H.pmRoot("PM-or9");
    H.putFile(s.sid, OWN_FILE, "{not json");
    assert.deepStrictEqual(H.RECORD().readOwn(s.sid), { exists: false, last_emitted: null, copied: null, retired_done: false });
    H.putShared(s.sid, "something else");
    H.customTitle(s.sid, "the user's pick");
    assert.strictEqual(H.nameNow(s.sid), null, "the broken record was not read as absent");
    H.putFile(s.sid, OWN_FILE, { v: 1, last_emitted: 5, copied: "c", retired_done: "yes" });
    const got = H.RECORD().readOwn(s.sid);
    assert.strictEqual(got.last_emitted, null);
    assert.strictEqual(got.copied, "c");
    assert.strictEqual(got.retired_done, false);
    assert.strictEqual(H.RECORD().writeOwn(s.sid, { last_emitted: "n", copied: null, retired_done: true }), true);
    assert.deepStrictEqual(H.RECORD().readOwn(s.sid), { exists: true, last_emitted: "n", copied: null, retired_done: true });
  }));
}

module.exports = { make, judgeWithoutRecord, copiedName, ownRecordIo };
