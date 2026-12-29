"use strict";
// Wait decoration, length and one-line cases (#3326 decision 7). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { withEnv, noteOf, oneLine } = require("./world");

const OTHER = " sid-0badc0de";
const complete = { status: "complete" };
const TERMINAL = { CLAUDE_CODE_ENTRYPOINT: "cli" };

function waitCases(W) {
  // cycle(s, base, lead) — the wait decorates base, and its clear gives base back.
  const cycle = (s, base, decorated) => {
    s.wait();
    assert.strictEqual(s.shown("hello").title, decorated);
    s.unwait();
    assert.strictEqual(s.shown("hello").title, base);
  };
  test("a summary title is decorated and restored", () => {
    const s = W.summed("Fix login", complete);
    s.ask("hello");
    cycle(s, s.summary, `-wait #7600 ${s.summary}`);
  });
  test("a user name is decorated and restored", () => {
    const s = W.named(complete);
    s.title("mine");
    cycle(s, "mine", "-wait #7600 mine");
  });
  test("a work name is decorated and restored", () => {
    const s = W.session(complete);
    s.shown("/wf-init #12");
    cycle(s, s.name(12), `-#12 wait #7600 Title12${s.sfx}`);
  });
  test("a terminal none name without a summary is decorated and restored", () => withEnv(TERMINAL, () => {
    const s = W.named(complete);
    cycle(s, s.none, `-wait #7600 ${s.none}`);
  }));
  test("an unreadable transcript decorates last_emitted", () => {
    const s = W.summed("Fix login", complete);
    s.ask("hello");
    fs.rmSync(s.tp);
    fs.mkdirSync(s.tp);
    s.wait();
    assert.strictEqual(s.ask("hello").title, `-wait #7600 ${s.summary}`);
  });
  test("an unreadable transcript decorates this session's own last_emitted, not a different shared one", () => {
    const s = W.session(complete);
    W.putShared(s.sid, { last_emitted: `#9 Other work${s.sfx}` });
    W.putOwn(s.sid, { last_emitted: `Fix login${s.sfx}` });
    fs.rmSync(s.tp);
    fs.mkdirSync(s.tp);
    s.wait();
    assert.strictEqual(s.ask("hello").title, `-wait #7600 Fix login${s.sfx}`);
  });
  test("a hook-side title in the transcript is decorated before a different last_emitted", () => {
    const s = W.named(complete);
    s.rename(`Fix login${s.sfx}`);
    s.wait();
    assert.strictEqual(s.ask("hello").title, `-wait #7600 Fix login${s.sfx}`);
  });
  for (const [label, sfxOf, wantOf] of [
    ["the session-upstream's own sid moves to this session", (up) => up.sfx, (s) => s.sfx],
    ["another session's sid stays", () => OTHER, () => OTHER],
    ["a name without a sid gets none", () => "", () => ""],
  ]) {
    test(`an inherited wait_base: ${label}`, () => {
      const up = W.session();
      const s = W.session(complete);
      s.patchState((st) => { st.first_session_id = up.sid; st.previous_session_ids = [up.sid]; });
      W.putShared(up.sid, { last_emitted: `-#9 wait #7600 Old${sfxOf(up)}`, wait_base: `#9 Old${sfxOf(up)}` });
      assert.strictEqual(s.ask("hello").title, `#9 Old${wantOf(s)}`);
    });
  }
}

const fits = (name, head, sfx) => {
  assert.strictEqual(typeof name, "string", String(name));
  // The lower bound: these names are all too long, so one that came out short was cut more than needed.
  assert.ok(name.length > 190 && name.length <= 200, `${name.length} characters: ${name}`);
  assert.ok(name.startsWith(head), name);
  assert.ok(name.endsWith(sfx), name);
};

function lengthCases(W) {
  // long(head, sfx, n) -> a name of n characters with that head and suffix.
  const long = (head, sfx, n = 200) => head + "m".repeat(n - head.length - sfx.length) + sfx;
  for (const [label, sfxOf, n] of [["own sid", (s) => s.sfx, 200], ["another sid", () => OTHER, 200], ["own sid, over 200", (s) => s.sfx, 260]]) {
    test(`[PM] to [PM-retired] fits NAME_MAX and keeps the sid: ${label}`, () => {
      const s = W.pmSession();
      s.title(long("[PM] ", sfxOf(s), n));
      s.patchPm({ archived_at: "2026-11-05T00:00:00.000Z" });
      fits(s.ask("hello").title, "[PM-retired] m", sfxOf(s));
    });
    test(`the wait decoration fits NAME_MAX and keeps the sid: ${label}`, () => {
      const s = W.session(complete);
      s.title(long("", sfxOf(s), n));
      s.wait();
      fits(s.ask("hello").title, "-wait #7600 m", sfxOf(s));
    });
  }
  test("a stale [PM] head on a session without a PM fits NAME_MAX after the swap", () => {
    const s = W.session();
    const name = long("[PM] ", s.sfx);
    W.putShared(s.sid, { last_emitted: name });
    W.putOwn(s.sid, { last_emitted: name });
    s.title(name);
    fits(s.ask("hello").title, "[PM-retired] m", s.sfx);
  });
  test("[PM] to [PML2] fits NAME_MAX", () => {
    const s = W.pmSession({ issues: [5101] });
    const titles = { "#5101": "t".repeat(400) };
    fits(s.shown("hello", { titles }).title, "[PM] ", s.sfx);
    s.patchPm({ pml2: { repos: [{ repo: "o/len-3326", at: "2026-11-01T00:00:00.000Z" }], all: null } });
    fits(s.ask("hello", { titles }).title, "[PML2] ", s.sfx);
  });
  test("many refs under a wait decoration fit NAME_MAX", () => {
    const s = W.session(complete);
    const refs = Array.from({ length: 60 }, (_, i) => `#${1000 + i}`).join(" ");
    fits(s.shown(`/wf-init ${refs}`).title, "#1000 ", s.sfx);
    s.wait();
    fits(s.ask("hello").title, "-#1000 ", s.sfx);
  });
}

function oneLineCases(W) {
  // sameValue(s, r) — sessionTitle, both records and the note carry one value, on one line.
  const sameValue = (s, r, want) => {
    assert.strictEqual(r.title, want);
    assert.ok(oneLine(r.title));
    assert.strictEqual(s.own().last_emitted, want);
    assert.strictEqual(s.shared().last_emitted, want);
    assert.strictEqual(noteOf(r), "same", String(r.context));
  };
  test("an issue title with a newline, a tab and a control character", () => {
    const s = W.session();
    const titles = { "#12": "Fix\nlogin\tpage\u0007now" };
    sameValue(s, s.ask("/wf-init #12", { titles }), s.name(12, "Fix login page now"));
  });
  test("a user name with them: the decorated name is one line, and is still the user's after the reflection", () => {
    const s = W.named(complete);
    s.title("my\nown\tname\u0007here");
    s.wait();
    const r = s.ask("hello");
    sameValue(s, r, "-wait #7600 my own name here");
    s.rename(r.title);
    s.ask("hello");
    s.unwait();
    assert.strictEqual(s.shown("hello").title, "my own name here");
    assert.strictEqual(s.ask("/wf-init #12").title, null, "the normalised user name was taken for the hook's");
  });
}

module.exports = { waitCases, lengthCases, oneLineCases };
