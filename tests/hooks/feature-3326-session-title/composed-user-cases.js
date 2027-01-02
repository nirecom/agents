"use strict";
// Names that must not be taken for the hook's composed ones (#3326 reopen): a typed /rename, the user's own name and a
// summary, each through the wait, resume and inheritance paths of the real hook. No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { at } = require("./hosts");
const { after21 } = require("./composed-cases");

const WF = "/wf-init #12";
const NEXT = "/wf-init #13";
const gives = (r, name, msg) => {
  assert.strictEqual(r.block, null, `the prompt was blocked: ${r.block}`);
  assert.strictEqual(r.title, name, msg);
};
const again = (s, name) => s.rename(name, { asked: true });
// kept(s, prompt) — the user's name stays, now and one prompt later.
const kept = (s, prompt = WF) => { for (const p of [prompt, "hello"]) gives(s.ask(p), null, "the user's name was replaced"); };

function userNames(W) {
  test("an earlier hook name typed by /rename stays", () => {
    const s = W.session();
    gives(s.shown(WF), s.name(12));
    gives(s.shown(NEXT), s.name(13));
    s.typed(s.name(12));
    kept(s, "/wf-init #14");
  });
  // waited(W) -> a session whose user name "mine" was decorated by a wait; freed(s) ends the wait.
  const waited = () => {
    const s = W.named({ status: "complete" });
    s.title("mine");
    s.wait();
    gives(s.shown("hello"), "-wait #7600 mine");
    return s;
  };
  const freed = (s) => { s.unwait(); gives(s.shown("hello"), "mine"); return s; };
  test("a user's name with the wait decoration set again stays", () => {
    const s = waited();
    again(s, "-wait #7600 mine");
    kept(s);
  });
  test("a user's name given back after the wait and set again stays", () => {
    const s = freed(waited());
    again(s, "mine");
    kept(s);
  });
  const inherits = (s, up) => s.patchState((st) => { st.first_session_id = up.sid; st.previous_session_ids = [up.sid]; });
  test("a user's name the session-upstream's hook gave back after a wait stays in the session-downstream", () => {
    const up = freed(waited());
    const s = W.session();
    inherits(s, up);
    gives(s.ask(W.wrapped("resume-session", "--from x")), null);
    again(s, "mine");
    kept(s);
  });
  test("the same user's name handed over by a pending record stays", () => {
    const up = freed(waited());
    const h = at(W, "cli");
    inherits(h.s, up);
    gives(h.ask(W.wrapped("resume-session", "--from x")), null);
    h.record("mine", { kind: "resume", asked: true });
    gives(h.shown("hello"), "mine");
    kept(h);
  });
  test("a record of before the history, whose last_emitted is the user's name: the name set again stays", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: "mine" });
    W.putOwn(s.sid, { last_emitted: "mine", emitted_at: 1 });
    s.title("mine");
    again(s, "mine");
    kept(s);
  });
  const SN = require(path.join(W.F.ROOT, "hooks", "lib", "session-name.js"));
  for (const [label, giveBack] of [
    ["after a wait", (s) => {
      s.wait();
      gives(s.shown("hello"), `-wait #7600 ${s.summary}`);
      s.unwait();
      gives(s.shown("hello"), s.summary);
    }],
    ["right after a resume", (s) => {
      assert.ok(SN.armResumeMark(s.sid, "resume"));
      gives(s.shown("hello"), s.summary);
    }],
  ]) {
    test(`a summary the hook gave again ${label}, then asked for by the user: it stays and is in no history`, () => {
      const s = W.summed("Fix login", { status: "complete" });
      gives(s.ask("hello"), null);
      giveBack(s);
      again(s, s.summary);
      kept(s);
      const composed = s.own().composed || [];
      assert.ok(!composed.some((n) => n.includes("Fix login")), JSON.stringify(composed));
    });
  }
  test("the oldest of 21 hook names set again is the user's", () => {
    const s = after21(W);
    again(s, s.name(101));
    kept(s);
  });
}

function cliRecord(W) {
  const fileOf = (s) => path.join(process.env.WORKFLOW_STATE_DIR, `${s.sid}.control`, "issue-title-composed.json");
  const text = (t) => (s) => fs.writeFileSync(fileOf(s), t);
  for (const [label, put] of [
    ["is absent", () => {}],
    ["is no JSON", text("{")],
    ["has names that are no array", text(JSON.stringify({ names: "mine" }))],
    ["has names that are no strings", text(JSON.stringify({ names: [7, null, {}] }))],
    ["cannot be read", (s) => fs.mkdirSync(fileOf(s))],
  ]) {
    test(`the CLI's record ${label}: the prompt still gives a name, and the user's name stays`, () => {
      const s = W.summed();
      put(s);
      gives(s.shown(NEXT), s.name(13));
      again(s, "mine");
      kept(s);
    });
  }
}

module.exports = { userNames, cliRecord };
