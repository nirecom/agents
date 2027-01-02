"use strict";
// A name the hook composed stays the hook's when the LLM sets it again with isAskedFor true (#3326 reopen). No case markers.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const { noteOf, PS } = require("./world");
const { at } = require("./hosts");

const WF = "/wf-init #12";
const NEXT = "/wf-init #13";
const gives = (r, name, msg) => {
  assert.strictEqual(r.block, null, `the prompt was blocked: ${r.block}`);
  assert.strictEqual(r.title, name, msg);
};

// The PMs of every case stay live in the one world and the writer refuses a used name: give each /pm-rename its own.
function hookNames(W) {
  const pmName = (s, name, body = ": #5101 Title5101") => `[PM] ${name}${body}${s.sfx}`;
  const pmRename = (name) => W.wrapped("pm-rename", name);
  const again = (s, name) => s.rename(name, { asked: true });
  // sessionName(sid) -> what the real bin/session-name prints for a PM session.
  const sessionName = (sid) => {
    const env = Object.assign({}, process.env);
    delete env.CLAUDE_CODE_SESSION_ID;
    const r = spawnSync(process.execPath, [path.join(W.F.ROOT, "bin", "session-name"), "--kind", "pm", "--session", sid], { cwd: W.F.neutral, env, encoding: "utf8", timeout: 30000 });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };

  for (const [between, old, renamed] of [[false, "PM-cmp1", "PM-cmp1x"], [true, "PM-cmp2", "PM-cmp2x"]]) {
    test(`the PM name set again follows a later /pm-rename${between ? ", also after one more prompt" : ""}`, () => {
      const s = W.pmSession({ name: old });
      gives(s.shown("hello"), pmName(s, old));
      again(s, pmName(s, old));
      if (between) gives(s.ask("hello"), null);
      gives(s.ask(pmRename(renamed)), pmName(s, renamed));
    });
  }
  test("the PM name set again follows a change of the PM's issue", () => {
    const s = W.pmSession({ name: "PM-issue" });
    gives(s.shown("hello"), pmName(s, "PM-issue"));
    again(s, pmName(s, "PM-issue"));
    s.patchPm({ issues: [{ number: 5102 }] });
    gives(s.ask("hello"), pmName(s, "PM-issue", ": #5102 Title5102"));
  });
  test("the issue name set again follows a /wf-init of another issue", () => {
    const s = W.session();
    gives(s.shown(WF), s.name(12));
    again(s, s.name(12));
    gives(s.ask(NEXT), s.name(13));
  });
  test("a name that only bin/session-name has printed is the hook's: the PM name of after it is given", () => {
    const s = W.pmSession({ name: "PM-a" });
    gives(s.shown("hello"), pmName(s, "PM-a"));
    s.patchPm({ name: "PM-b" });
    const printed = sessionName(s.sid);
    assert.strictEqual(printed, pmName(s, "PM-b"));
    again(s, printed);
    s.patchPm({ name: "PM-c" });
    gives(s.ask("hello"), pmName(s, "PM-c"));
  });
  for (const [label, old, renamed, fields, titles, body] of [
    ["without a title body", "PM-cmp3", "PM-cmp3x", { objective: null }, { "#5101": null }, ": #5101"],
    ["with a title body", "PM-cmp4", "PM-cmp4x", {}, undefined, ": #5101 Title5101"],
  ]) {
    test(`an earlier PM name set again, ${label}: the current name and its note come back, once`, () => {
      const s = W.pmSession({ name: old, fields });
      gives(s.shown("hello", { titles }), pmName(s, old, body));
      gives(s.shown(pmRename(renamed), { titles }), pmName(s, renamed, body));
      again(s, pmName(s, old, body));
      const r = s.shown("hello", { titles });
      gives(r, pmName(s, renamed, body));
      assert.strictEqual(noteOf(r), "same", r.context);
      const next = s.ask("hello", { titles });
      gives(next, null);
      assert.strictEqual(noteOf(next), "none", next.context);
    });
  }
  test("Desktop: an earlier PM name set again by set_session_title gives way to the current name", () => {
    const h = at(W, "desktop", { pm: W.pmValue({ name: "PM-cmp5" }) });
    gives(h.shown("hello"), pmName(h.s, "PM-cmp5"));
    gives(h.shown(pmRename("PM-cmp5x")), pmName(h.s, "PM-cmp5x"));
    h.desktopRename(pmName(h.s, "PM-cmp5"));
    gives(h.shown("hello"), pmName(h.s, "PM-cmp5x"));
    gives(h.ask("hello"), null);
  });

  const waiting = (s, n, ref) => `-#${n} wait #${ref} Title${n}${s.sfx}`;
  test("an issue name with the wait decoration set again follows a /wf-init of another issue", () => {
    const s = W.session({ status: "complete" });
    gives(s.shown(WF), s.name(12));
    s.wait();
    gives(s.shown("hello"), waiting(s, 12, 7600));
    again(s, waiting(s, 12, 7600));
    gives(s.ask(NEXT), waiting(s, 13, 7600));
  });
  // firstWaits() -> a session whose first prompt is /session-wait, so its first name carries the decoration.
  const firstWaits = () => {
    const s = W.session({ status: "complete" });
    gives(s.shown(W.wrapped("session-wait", "o/r#7600")), `-wait #7600 ${s.none}`);
    return s;
  };
  test("a session first named while it waits: the name without the decoration set again gives way to an issue", () => {
    const s = firstWaits();
    s.unwait();
    gives(s.shown("hello"), s.none);
    again(s, s.none);
    gives(s.ask(WF), s.name(12));
  });
  test("a session first named while it waits: the name with another wait set again gives way to an issue", () => {
    const s = firstWaits();
    const r = PS.load("hooks/lib/session-wait/write.js").setWait(s.sid, [{ repo: "o/r", number: 7601 }], "pm-cli");
    assert.ok(r.ok, JSON.stringify(r));
    gives(s.shown("hello"), `-wait #7601 ${s.none}`);
    again(s, `-wait #7601 ${s.none}`);
    gives(s.ask(WF), waiting(s, 12, 7601));
  });
  test("the oldest hook name still kept of 21 set again gives way to an issue", () => {
    const s = after21(W);
    again(s, s.name(102));
    gives(s.ask(WF), s.name(12));
  });
}

// after21(W) -> a session the hook gave 21 names, #101 to #121: one more than the history keeps.
function after21(W) {
  const s = W.session();
  for (let n = 101; n <= 121; n += 1) gives(s.shown(`/wf-init #${n}`), s.name(n));
  return s;
}

module.exports = { hookNames, after21 };
