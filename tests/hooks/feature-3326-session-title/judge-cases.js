"use strict";
// Judgement order, replacement and user_base cases (#3326 decision 4). No case markers.
// Whether a title counts as the user's shows in the next /wf-init: a user name stays (title null), the hook's is replaced.
const assert = require("node:assert");
const { test } = require("node:test");
const { SHARED, OWN } = require("./world");

const WF = "/wf-init #12";
const kept = (s, msg) => assert.strictEqual(s.ask(WF).title, null, msg || "a user name was replaced");
const replaced = (s, msg) => assert.strictEqual(s.ask(WF).title, s.name(12), msg || "the hook's name was not replaced");

function order(W) {
  test("order 1: no title -> the hook names the session", () => {
    const s = W.session();
    assert.strictEqual(s.ask("hello").title, s.none);
  });
  test("isAskedFor true on a name the hook gave is the hook's: an issue replaces it", () => {
    const s = W.named();
    s.rename(s.none, { asked: true });
    replaced(s);
  });
  test("order 2: isAskedFor true on a title equal to the candidate is the hook's; the next issue replaces it", () => {
    const s = W.named();
    s.rename(s.name(12), { asked: true });
    assert.strictEqual(s.ask(WF).title, null);
    assert.strictEqual(s.ask("/wf-init #13").title, s.name(13), "the isAskedFor check came before the candidate comparison");
  });
  test("order 4: a typed title equal to the candidate is the hook's; the next issue replaces it", () => {
    const s = W.named();
    s.typed(s.name(12));
    assert.strictEqual(s.ask(WF).title, null);
    assert.strictEqual(s.ask("/wf-init #13").title, s.name(13));
  });
  test("order 6: isAskedFor false is the hook's: the record takes the title with adopted, and an issue replaces it", () => {
    const s = W.summed();
    assert.strictEqual(s.ask("hello").title, null);
    assert.strictEqual(s.own().last_emitted, s.summary);
    assert.strictEqual(s.own().adopted, true, JSON.stringify(s.own()));
    assert.strictEqual(s.shared().last_emitted, s.summary);
    assert.strictEqual(s.shared().adopted, true, JSON.stringify(s.shared()));
    replaced(s);
    assert.ok(!s.own().adopted && !s.shared().adopted, "adopted was kept after the hook gave a name");
  });
  // Own and shared records that disagree: with an own record only that one speaks for the hook.
  for (const [label, own, shared, judge] of [
    ["the title is the own last_emitted -> the hook's", { last_emitted: "A" }, { last_emitted: "B" }, replaced],
    ["the title is the shared last_emitted only -> the user's", { last_emitted: "B" }, { last_emitted: "A" }, kept],
    ["adopted in the own record only -> the user's", { last_emitted: "A", adopted: true }, { last_emitted: "A" }, kept],
    ["adopted in the shared record only -> the hook's", { last_emitted: "A" }, { last_emitted: "A", adopted: true }, replaced],
  ]) {
    test(`order 7, own against shared: ${label}`, () => {
      const s = W.session();
      W.putOwn(s.sid, own);
      W.putShared(s.sid, shared);
      s.title("A");
      judge(s);
    });
  }
  for (const adopted of [undefined, true]) {
    test(`no own record: the previous session's own name, ${adopted ? "adopted there -> the user's" : "not adopted -> the hook's"}`, () => {
      const up = W.session();
      W.putOwn(up.sid, { last_emitted: "A", adopted });
      W.putShared(up.sid, { last_emitted: "B" });
      const s = W.session();
      s.patchState((st) => { st.first_session_id = up.sid; st.previous_session_ids = [up.sid]; });
      s.title("A");
      (adopted ? kept : replaced)(s);
    });
  }
  test("order 7: a title equal to last_emitted without adopted is the hook's", () => replaced(W.named()));
  test("order 8: any other title is the user's", () => {
    const s = W.named();
    s.title("mine");
    kept(s);
  });
  test("no own record: a shared adopted name without a bound record is the user's", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: "Fix login", adopted: true });
    s.title("Fix login");
    kept(s);
  });
  test("no own record: an isAskedFor false record is older than the hook's first run here, so the name is the user's", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: "Fix login", adopted: true });
    s.rename("Fix login");
    kept(s);
  });
  test("no own record: a shared last_emitted without adopted is the hook's", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: "Fix login" });
    s.title("Fix login");
    replaced(s);
  });
}

function replacement(W) {
  test("a summary title is replaced when the session becomes a PM", () => {
    const s = W.summed();
    s.patchState((st) => { st.pm = W.pmValue({ name: "PM-sum" }); });
    assert.strictEqual(s.ask("hello").title, `[PM] PM-sum: #5101 Title5101${s.sfx}`);
  });
  test("a name the user edited after the summary stays, for an issue and for a PM", () => {
    const s = W.summed();
    s.ask("hello");
    s.title(`Fix login page${s.sfx}`);
    kept(s);
    s.patchState((st) => { st.pm = W.pmValue(); });
    assert.strictEqual(s.ask("hello").title, null);
  });
  test("a shared record swapped by an inheritance does not turn the hook's none name into a user name", () => {
    const up = W.session();
    W.putShared(up.sid, { last_emitted: `#9 Old${up.sfx}` });
    const s = W.named();
    s.patchState((st) => { st.first_session_id = up.sid; st.previous_session_ids = [up.sid]; });
    replaced(s);
  });
  test("a shared record that does not name this session does not stop its first none name", () => {
    const up = W.session();
    W.putShared(up.sid, { last_emitted: `#9 Old${up.sfx}` });
    const s = W.session();
    s.patchState((st) => { st.first_session_id = up.sid; st.previous_session_ids = [up.sid]; });
    assert.strictEqual(s.ask("hello").title, s.none);
  });
  for (const file of [SHARED, OWN]) {
    test(`a failed write of ${file} while taking the summary in is redone on the next prompt`, () => {
      const s = W.summed();
      const f = W.failing(file, () => s.ask("hello"));
      assert.strictEqual(f.r.title, null);
      assert.ok(f.hits() > 0, "the summary was not written at all");
      s.ask("hello");
      assert.strictEqual(s.own().last_emitted, s.summary, "the next prompt did not take the summary in");
      replaced(s);
    });
  }
  test("a failed write of the shared record while replacing the summary is redone on the next prompt", () => {
    const s = W.summed();
    const f = W.failing(SHARED, () => s.ask(WF));
    assert.strictEqual(f.r.title, null);
    replaced(s);
  });
}

// waiting(W, name) -> a session showing the user name `name`, with the wait decoration shown on top of it.
function waiting(W, name = "mine") {
  const s = W.named({ status: "complete" });
  s.title(name);
  s.wait();
  s.decorated = `-wait #7600 ${name}`;
  assert.strictEqual(s.ask("hello").title, s.decorated);
  return s;
}

function userBase(W) {
  test("a decorated user name reflected with isAskedFor false stays the user's, and so does the restored one", () => {
    const s = waiting(W);
    assert.deepStrictEqual(s.own().user_base, { name: "mine", shown: s.decorated });
    s.rename(s.decorated);
    assert.strictEqual(s.ask(WF).title, null, "the issue name took the place of the user's under the decoration");
    s.unwait();
    assert.strictEqual(s.ask("hello").title, "mine");
    s.rename("mine");
    kept(s, "the restored user name was taken for the hook's");
  });
  test("a user name under the retired head reflected with isAskedFor false stays the user's", () => {
    const s = W.pmSession();
    s.shown("hello");
    s.title("mine");
    s.patchPm({ archived_at: "2026-11-05T00:00:00.000Z" });
    assert.strictEqual(s.ask("hello").title, "[PM-retired] mine");
    assert.deepStrictEqual(s.own().user_base, { name: "mine", shown: "[PM-retired] mine" });
    s.rename("[PM-retired] mine");
    s.ask("hello");
    assert.strictEqual((s.own().user_base || {}).name, "mine");
    s.patchPm({ archived_at: null });
    const back = s.ask("hello").title;
    assert.ok([null, "mine", "[PM] mine"].includes(back), `the user's name was lost: ${back}`);
  });
  test("a title that moved off user_base.shown drops user_base", () => {
    const s = waiting(W);
    assert.ok(s.own().user_base, "no user_base to drop");
    s.title("another pick");
    s.unwait();
    const back = s.shown("hello").title;
    assert.ok([null, "another pick"].includes(back), `the older name came back: ${back}`);
    assert.ok([undefined, "another pick"].includes((s.own().user_base || {}).name), JSON.stringify(s.own()));
    kept(s);
  });
  test("a record of before #3326 with only work_user_name is the user's", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: "mine", work_user_name: "mine" });
    W.putOwn(s.sid, { last_emitted: "mine" });
    s.title("mine");
    kept(s);
  });
  test("a decorated record of before #3326 is the user's, decoration included", () => {
    const s = W.session({ status: "complete" });
    W.putShared(s.sid, { last_emitted: "-wait #7600 mine", work_user_name: "mine", wait_base: "mine" });
    W.putOwn(s.sid, { last_emitted: "-wait #7600 mine" });
    s.title("-wait #7600 mine");
    assert.strictEqual(s.shown("hello").title, "mine");
    kept(s);
  });
  test("a failed own write gives no name and leaves wait_base; the next prompt restores the name", () => {
    const s = waiting(W);
    s.title(s.decorated);
    s.unwait();
    const before = s.shared();
    assert.strictEqual(before.wait_base, "mine");
    const f = W.failing(OWN, () => s.ask("hello"));
    assert.ok(f.hits() > 0);
    assert.strictEqual(f.r.title, null, "a name whose user_base was not recorded was given");
    assert.strictEqual(s.shared().wait_base, "mine");
    assert.strictEqual(s.shared().last_emitted, before.last_emitted);
    assert.strictEqual(s.ask("hello").title, "mine");
  });
}

module.exports = { order, replacement, userBase };
