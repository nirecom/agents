"use strict";
// The body of a PM name while the issue title cannot be read (#3326 decision 8, the hook's side). No case markers.
const assert = require("node:assert");
const cp = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const { BAD } = require("./secret-texts");

const NO_TITLE = { titles: { "#5101": null, "#5102": null } };
const CLI = path.join(__dirname, "..", "..", "..", "bin", "session-name");

function body(W) {
  const named = (s, name, rest) => `[PM] ${name}: ${rest}${s.sfx}`;
  const toPm = (s, o) => s.patchState((st) => { st.pm = W.pmValue(o); });
  // forget(s) — the issue titles read so far are gone, so the next prompt asks the tracker again.
  const forget = (s) => W.putShared(s.sid, Object.assign(s.shared(), { titles: {}, failures: {} }));
  // showing(title, o) -> a PM session whose title in force is title, a name the hook gave.
  const showing = (titleOf, o) => {
    const s = W.pmSession(o);
    const title = titleOf(s);
    W.putShared(s.sid, { last_emitted: title });
    W.putOwn(s.sid, { last_emitted: title, started_at: 1, emitted_at: 1 });
    s.title(title);
    return s;
  };
  test("the PM name with a title in it stays while the issue title cannot be read", () => {
    const s = W.pmSession({ name: "PM-b1" });
    assert.strictEqual(s.shown("hello").title, named(s, "PM-b1", "#5101 Title5101"));
    forget(s);
    assert.strictEqual(s.ask("hello", NO_TITLE).title, null);
  });
  test("/pm-rename keeps that title under the new PM name", () => {
    const s = W.pmSession({ name: "PM-b2" });
    s.shown("hello");
    forget(s);
    assert.strictEqual(s.shown(W.wrapped("pm-rename", "PM-b2x"), NO_TITLE).title, named(s, "PM-b2x", "#5101 Title5101"));
    assert.strictEqual(s.ask("hello", NO_TITLE).title, null, "the name moves on every prompt");
  });
  test("a readable issue title comes before the body in force", () => {
    const s = showing((x) => named(x, "PM-b3", "#5101 Old text"), { name: "PM-b3" });
    assert.strictEqual(s.ask("hello").title, named(s, "PM-b3", "#5101 Title5101"));
  });
  test("the body of a summary title is used", () => {
    const s = W.summed("Fix login");
    toPm(s, { name: "PM-b4" });
    assert.strictEqual(s.shown("hello", NO_TITLE).title, named(s, "PM-b4", "#5101 Fix login"));
    assert.strictEqual(s.ask("hello", NO_TITLE).title, null, "the name moves on every prompt");
  });
  test("the body of a work name of the same issue is used, also under a wait decoration", () => {
    for (const wait of [false, true]) {
      const s = W.session({ status: "complete" });
      s.shown("/wf-init #5101");
      if (wait) { s.wait(); assert.strictEqual(s.shown("hello").title, `-#5101 wait #7600 Title5101${s.sfx}`); }
      forget(s);
      toPm(s, { name: wait ? "PM-b5w" : "PM-b5" });
      assert.strictEqual(s.ask("hello", NO_TITLE).title, named(s, wait ? "PM-b5w" : "PM-b5", "#5101 Title5101"));
    }
  });
  test("a none name gives no body: the objective is shown", () => {
    const s = W.named();
    toPm(s, { name: "PM-b6" });
    assert.strictEqual(s.ask("hello", NO_TITLE).title, named(s, "PM-b6", "#5101 theme"));
  });
  test("a refused title gives no body", () => {
    const s = W.summed(BAD);
    toPm(s, { name: "PM-b7" });
    const { title } = s.ask("hello", NO_TITLE);
    assert.strictEqual(title, named(s, "PM-b7", "#5101 theme"));
  });
  // One word that ends in … is a cut ref only with a # or / in it.
  for (const [i, text] of ["Login…", "Check and/or…"].entries()) {
    test(`a cut summary that is no cut ref is used: ${text}`, () => {
      const s = W.summed(text);
      toPm(s, { name: `PM-b11${i}` });
      assert.strictEqual(s.ask("hello", NO_TITLE).title, named(s, `PM-b11${i}`, `#5101 ${text}`));
    });
  }
  let n = 0;
  for (const [label, titleOf, issues, want] of [
    ["a PM name of the hook's without a ref", (s, n) => named(s, n, "Other text"), [5101], "#5101 theme"],
    ["a title that starts with the second issue", (s, n) => named(s, n, "#5102 Other work"), [5101, 5102], "#5101 #5102 theme"],
    ["a title of another issue", (s, n) => named(s, n, "#5109 Other work"), [5101], "#5101 theme"],
    ["a title that is only +N after the refs", (s, n) => named(s, n, "#5101 +3"), [5101], "#5101 theme"],
    ["a title that is only a ref cut at a repo name", (s, n) => named(s, n, "#5101 some-owner/some-re…"), [5101], "#5101 theme"],
    ["a title that is only a ref cut in its number", (s, n) => named(s, n, "#5101 #51…"), [5101], "#5101 theme"],
  ]) {
    const name = `PM-b8${n++}`;
    test(`${label} gives no body`, () => {
      const s = showing((x) => titleOf(x, name), { name, issues });
      assert.strictEqual(s.ask("hello", NO_TITLE).title, named(s, name, want));
    });
  }
  test("neither a body nor an objective: the name of the state alone", () => {
    const s = W.named();
    toPm(s, { name: "PM-b9", fields: { objective: null } });
    assert.strictEqual(s.ask("hello", NO_TITLE).title, named(s, "PM-b9", "#5101"));
  });
  test("/pm-init without an issue in a summary-titled session gives the objective, as bin/session-name --kind pm does", () => {
    const s = W.summed("Fix login");
    const { title, block } = s.ask(W.wrapped("pm-init", "PM-b10 keep the queue moving"));
    assert.strictEqual(title, named(s, "PM-b10", "keep the queue moving"), String(block));
    const r = cp.spawnSync(process.execPath, [CLI, "--kind", "pm", "--session", s.sid],
      { cwd: W.tmp, env: Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ID: "" }), encoding: "utf8", timeout: 60000 });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.strictEqual(r.stdout.trim(), title);
  });
}

module.exports = { body };
