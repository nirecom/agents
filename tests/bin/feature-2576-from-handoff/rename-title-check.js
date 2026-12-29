"use strict";
// #3326: what `resume-session-detect --from` does with a refused title, the body of a PM name, the runs it may count and
// a title given back by hand (decisions 4, 8 and 13). No case markers; each export registers its tests.
const assert = require("node:assert");
const { test } = require("node:test");
const W = require("./rename-title-world");
const { KEY, BAD, ORDINARY } = require("../../hooks/feature-3326-session-title/secret-texts");

const { upstream, downstream, pmValue, from } = W;
const is = (got, name, asked) => assert.deepStrictEqual(got, { name, is_asked_for: asked });
const none = (got, msg) => assert.strictEqual(got, undefined, msg);

// NOTED: the session-upstream got the summary note, so a title the LLM gave after it is checked.
const NOTED = { started_at: 1, emitted_at: 1, summary_noted_at: 1 };
// renamedBy(name, o, own) -> a session-upstream with a none name, then one renameSession run to `<name> sid-…`.
const renamedBy = (name, o, own = NOTED) => {
  const u = upstream((sfx) => `r${sfx}`, { own });
  u.rename(name + u.sfx, o);
  return u;
};

function check() {
  for (const [label, name] of [["a shaped secret", KEY], ["a word and its value", BAD]]) {
    test(`a refused title is not returned: ${label}`, () => {
      none(from(renamedBy(name), downstream()));
    });
  }
  test("a refused title under a wait of this session is not returned either", () => {
    const u = upstream((sfx) => `r${sfx}`, { own: NOTED, wait: true });
    u.rename(BAD + u.sfx);
    none(from(u, downstream(), { waits: true, cwd: W.homeRepo() }));
  });
  for (const name of ORDINARY) {
    test(`an ordinary summary is returned: ${name}`, () => {
      const d = downstream();
      is(from(renamedBy(name), d), name + d.sfx, false);
    });
  }
  test("a title the user gave is returned as it is, however it looks", () => {
    const d = downstream();
    is(from(renamedBy(BAD, { asked: true }), d), BAD + d.sfx, true);
    const u = upstream((sfx) => `r${sfx}`, { own: NOTED });
    u.rename(BAD + u.sfx);
    u.typed(BAD + u.sfx);
    const e = downstream();
    is(from(u, e), BAD + e.sfx, true);
  });
  test("a session-upstream that never got the summary note is not checked", () => {
    const d = downstream();
    is(from(renamedBy(BAD, {}, { started_at: 1, emitted_at: 1 }), d), BAD + d.sfx, false);
  });
}

function body() {
  let n = 0;
  // pmOf(issue) -> {d, name(rest)}: a PM session with issue #5101, whose title no tracker answers here.
  const pmHere = () => {
    const pm = `PM-body${++n}`;
    const d = downstream({ pm: pmValue(pm, { issues: [{ number: 5101 }] }) });
    return { d, name: (rest) => `[PM] ${pm}: ${rest}${d.sfx}` };
  };
  for (const [label, up, want] of [
    ["a work name of the same issue: its title is used", () => upstream((sfx) => `#5101 Old text${sfx}`), "#5101 Old text"],
    ["a decorated work name of the same issue: its title is used", () => upstream((sfx) => `-#5101 wait #7600 Old text${sfx}`), "#5101 Old text"],
    ["a PM name of the same issue: its title is used", () => upstream((sfx) => `[PML2] PM-up: #5101 Old text${sfx}`, { pm: pmValue("PM-up", { issues: [{ number: 5101 }] }) }), "#5101 Old text"],
    ["a summary: its text is used", () => renamedBy("Fix login"), "#5101 Fix login"],
    ["a refused summary: the objective", () => renamedBy(BAD), "#5101 theme"],
    ["a work name of another issue: the objective", () => upstream((sfx) => `#5109 Other work${sfx}`), "#5101 theme"],
    ["a PM name of the hook's without a ref: the objective", () => upstream((sfx) => `[PM] PM-upn: Other text${sfx}`, { pm: pmValue("PM-upn") }), "#5101 theme"],
    ["a none name: the objective",() => upstream((sfx) => `r${sfx}`), "#5101 theme"],
    ["a name with +N alone: the objective", () => upstream((sfx) => `#5101 +3${sfx}`), "#5101 theme"],
    ["a name with a cut ref alone: the objective", () => upstream((sfx) => `#5101 some-owner/some-re…${sfx}`), "#5101 theme"],
  ]) {
    test(`the PM name while the issue title cannot be read, from ${label}`, () => {
      const { d, name } = pmHere();
      is(from(up(), d), name(want), false);
    });
  }
  test("an issue title that was read, in the record the inheritance hands on, comes before the session-upstream's text", () => {
    const { d, name } = pmHere();
    const u = upstream((sfx) => `#5101 Old text${sfx}`, { shared: { titles: { "#5101": { title: "Read title" } } } });
    is(from(u, d), name("#5101 Read title"), false);
  });
  test("a PM session without an issue shows its objective, not the session-upstream's text", () => {
    const d = downstream({ pm: pmValue("PM-plain") });
    is(from(renamedBy("Fix login"), d), `[PM] PM-plain: theme${d.sfx}`, false);
  });
}

function evidence() {
  test("a run of a session-upstream without records is not counted: the title is the user's", () => {
    const u = upstream(() => "x", { bare: true, untitled: true });
    u.rename("Fix login");
    is(from(u, downstream()), "Fix login", true);
  });
  test("a run older than the session-upstream's started_at is not counted", () => {
    const u = upstream((sfx) => `r${sfx}`, { own: { last_emitted: null, started_at: Date.UTC(2030, 0, 1) }, shared: { last_emitted: null } });
    u.rename("Fix login");
    is(from(u, downstream()), "Fix login", true);
  });
  // named() -> this session after the hook gave it a PM name in place of its none name d.old.
  const named = () => {
    const d = downstream();
    d.old = `r${d.sfx}`;
    assert.strictEqual(W.hook(d, "hello").title, d.old);
    d.title(d.old);
    d.patch((st) => { st.pm = pmValue("PM-turn"); });
    d.now = `[PM] PM-turn: theme${d.sfx}`;
    assert.strictEqual(W.hook(d, W.RESUME).title, d.now);
    return d;
  };
  const work = (sfx) => `#9 Old${sfx}`;
  test("C3: the replaced title set again on screen after another name is the user's -> no rename", () => {
    const d = named();
    d.title("B");
    d.title(d.old);
    none(from(upstream(work), d));
  });
  test("C3: no new row, or the same row again, after the hook's name -> the name is returned", () => {
    for (const again of [false, true]) {
      const d = named();
      if (again) d.title(d.old);
      is(from(upstream(work), d), d.now, false);
    }
  });
}

module.exports = { check, body, evidence };
