"use strict";
// The launch name of a spawned session (#3396): AGENTS_SPAWN_SESSION_NAME tells it from a --name the user typed.
// No case markers. A --bg session shows its -n name in the transcript; the hook input may carry it as well.
const assert = require("node:assert");
const { test } = require("node:test");
const { withEnv } = require("./world");
const { at } = require("./hosts");

const NAME = "AGENTS_SPAWN_SESSION_NAME";
const WF = "/wf-init #12";

// launched(W, name, where, o) -> a background session that started under that name.
function launched(W, name, where, o = {}) {
  const h = at(W, "background", where === "input" ? Object.assign({ file: false }, o) : o);
  if (where === "transcript") h.s.title(name);
  h.first = (prompt, a = {}) => h.ask(prompt, Object.assign({}, a, { input: Object.assign(where === "input" ? { session_title: name } : {}, a.input) }));
  return h;
}

function spawnName(W) {
  for (const where of ["transcript", "input"]) {
    test(`wf #12 (${where}) gives way to the issue's name`, () => withEnv({ [NAME]: "wf #12" }, () => {
      const h = launched(W, "wf #12", where);
      assert.strictEqual(h.first(WF).title, h.s.name(12));
    }));
    test(`pm <name> #5101 (${where}) gives way to the PM's name`, () => withEnv({ [NAME]: `pm PM-spawn-${where} #5101` }, () => {
      const h = launched(W, `pm PM-spawn-${where} #5101`, where, { pm: W.pmValue({ name: `PM-spawn-${where}` }) });
      assert.strictEqual(h.first("hello").title, `[PM] PM-spawn-${where}: #5101 Title5101${h.s.sfx}`);
    }));
    test(`a launch name (${where}) in a session without issues counts as no name`, () => withEnv({ [NAME]: "wf #12" }, () => {
      const h = launched(W, "wf #12", where);
      assert.strictEqual(h.first("hello").title, h.s.none);
    }));
    for (const [label, value] of [["no variable", null], ["another name in the variable", "wf #13"], ["an empty variable", ""]]) {
      test(`${label}: a --name of the same form (${where}) stays`, () => withEnv({ [NAME]: value }, () => {
        const h = launched(W, "wf #12", where);
        assert.strictEqual(h.first(WF).title, null);
        assert.strictEqual(h.ask("hello").title, null);
      }));
    }
  }
  test("a launch name of two issues gives way to a title that still holds the first #N, the key wf-spawn tells", () => withEnv({ [NAME]: "wf #12 #13" }, () => {
    const h = launched(W, "wf #12 #13", "transcript");
    assert.match(String(h.first("/wf-init #12 #13").title), /^#12(?!\d).* sid-/);
  }));
  test("the first prompt could name nothing: the next one still replaces the launch name", () => withEnv({ [NAME]: "wf #12" }, () => {
    const h = launched(W, "wf #12", "transcript");
    assert.strictEqual(h.first("/wf-init o/r#12", { input: W.noOrigin() }).title, null);
    assert.strictEqual(h.ask("/wf-init o/r#12", { titles: { "o/r#12": "Title12" } }).title, h.s.name(12));
  }));
  const USER = {
    "a typed /rename": (h) => h.s.typed("wf #12"),
    "a rename the user asked the tool for": (h) => h.s.rename("wf #12", { asked: true }),
  };
  for (const [label, act] of Object.entries(USER)) {
    test(`${label} to the very launch name stays, before the first prompt and after the hook's own name`, () => withEnv({ [NAME]: "wf #12" }, () => {
      const early = launched(W, "wf #12", "transcript");
      act(early);
      assert.strictEqual(early.first(WF).title, null);
      const late = launched(W, "wf #12", "transcript");
      late.s.title(late.first(WF).title);
      act(late);
      for (const prompt of ["/wf-init #13", "hello"]) assert.strictEqual(late.ask(prompt).title, null);
    }));
  }
}

module.exports = { spawnName };
