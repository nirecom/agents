"use strict";
// First-prompt cases: --name, the /resume-session deferral and the title a /clear copies over (#3326 decisions 2 and 5).
// No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { R } = require("./world");
const { isNote } = require("./note-text");
const SN = require("../../../hooks/lib/session-name");

const WF = "/wf-init #12";

function launchName(W) {
  const LAUNCH = "nightly triage";
  const fresh = (o) => W.session(Object.assign({ file: false }, o));
  const given = (name = LAUNCH) => ({ input: { session_title: name } });
  for (const [label, session, prompt] of [
    ["a greeting", () => fresh(), () => "hello"],
    ["/wf-init", () => fresh(), () => WF],
    ["a PM command", () => fresh({ pm: W.pmValue() }), () => W.wrapped("pm-rename", "PM-launch")],
  ]) {
    test(`a --name stays when the first prompt is ${label}, and on the prompts after it`, () => {
      const s = session();
      const r = s.ask(prompt(), given());
      assert.strictEqual(r.title, null);
      isNote(r, "none", { other: label === "a PM command" });
      assert.strictEqual(s.own().launch_name, LAUNCH);
      fs.writeFileSync(s.tp, "");
      assert.strictEqual(s.ask(WF, given("ignored")).title, null);
    });
  }
  test("a --name equal to the candidate is the hook's: the next issue replaces it", () => {
    const s = fresh();
    assert.strictEqual(s.ask(WF, given(s.name(12))).title, null);
    assert.ok(!("launch_name" in s.own()), JSON.stringify(s.own()));
    fs.writeFileSync(s.tp, "");
    s.title(s.name(12));
    assert.strictEqual(s.ask("/wf-init #13").title, s.name(13));
  });
  test("a --name with a level head gets no retired head", () => {
    const s = fresh();
    assert.strictEqual(s.ask("hello", given("[PM] mine")).title, null);
    fs.writeFileSync(s.tp, "");
    assert.strictEqual(s.ask("hello").title, null);
  });
  test("session_title on the second prompt is ignored", () => {
    const s = fresh();
    assert.strictEqual(s.ask("hello").title, s.none);
    assert.strictEqual(s.ask(WF, given()).title, s.name(12));
  });
  for (const source of ["clear", "resume"]) {
    test(`session_title after a ${source} is ignored`, () => {
      const s = fresh();
      assert.ok(SN.armResumeMark(s.sid, source));
      assert.strictEqual(s.ask("hello", given()).title, s.none);
      assert.ok(!("launch_name" in s.own()));
    });
  }
  test("session_title is ignored when the transcript exists", () => {
    const s = W.session();
    assert.strictEqual(s.ask("hello", given()).title, s.none);
  });
  test("session_title is ignored when the transcript cannot be read for another reason than ENOENT", () => {
    const s = fresh();
    fs.mkdirSync(s.tp);
    assert.strictEqual(s.ask("hello", given()).title, s.none);
  });
}

function deferral(W) {
  const RESUME = W.wrapped("resume-session", "");
  const quiet = (r) => { assert.strictEqual(r.title, null); isNote(r, "none"); };
  test("an unwrapped /resume-session --from is deferred too; the next prompt gives the name and the note", () => {
    const prompt = `/resume-session --from ${W.session().sid}`;
    const { classifyTypedSlashCommand } = require("../../../hooks/lib/typed-slash-command");
    assert.strictEqual(classifyTypedSlashCommand(prompt, ["resume-session"]).status, "hit");
    const s = W.session();
    quiet(s.ask(prompt));
    const r = s.ask("hello");
    assert.strictEqual(r.title, s.none);
    isNote(r, "summary");
  });
  test("a /resume-session prompt gives no none name and no note; the next prompt gives both", () => {
    const s = W.session();
    quiet(s.ask(RESUME));
    const r = s.ask("hello");
    assert.strictEqual(r.title, s.none);
    isNote(r, "summary");
  });
  test("a /resume-session prompt gives no wait decoration; the next prompt does", () => {
    const s = W.named({ status: "complete" });
    s.wait();
    quiet(s.ask(RESUME));
    const r = s.ask("hello");
    assert.strictEqual(r.title, `-wait #7600 ${s.none}`);
    isNote(r, "same");
  });
  test("a user name given in between stays", () => {
    const s = W.session();
    quiet(s.ask(RESUME));
    s.title("mine");
    quiet(s.ask("hello"));
    quiet(s.ask(WF));
  });
  test("a work and a PM session are named on a /resume-session prompt", () => {
    const work = W.session({ status: "complete" });
    W.F.writeIntent(work.sid, ["- #12"]);
    assert.strictEqual(work.ask(RESUME).title, work.name(12));
    const pm = W.pmSession({ name: "PM-res" });
    assert.strictEqual(pm.ask(RESUME).title, `[PM] PM-res: #5101 Title5101${pm.sfx}`);
  });
  test("an undecidable prompt is an ordinary one", () => {
    // An unknown leading tag: an unclosed known wrapper is refused by /session-wait before the title is reached.
    const prompt = "<unknown-3326>\n/resume-session";
    const { classifyTypedSlashCommand } = require("../../../hooks/lib/typed-slash-command");
    assert.strictEqual(classifyTypedSlashCommand(prompt, ["resume-session"]).status, "undecidable");
    const s = W.session();
    assert.strictEqual(s.ask(prompt).title, s.none);
  });
}

// clearedOf(W) -> cleared(o) -> {s, old}: a session right after /clear of a session whose title is `old`. o: sid (old
// ends in the clear origin's sid), row (false: no derived-from row), read (false: the origin's title cannot be read).
const clearedOf = (W) => (o) => {
  const up = W.session();
  const old = o.sid ? `Old work${up.sfx}` : "old work";
  if (o.read !== false) up.title(old);
  const s = W.session();
  if (o.row !== false) s.append([R.clearOriginRow(s.sid, up.sid)]);
  assert.ok(SN.armResumeMark(s.sid, "clear"));
  return { s, old };
};

function clearCopy(W) {
  const RESUME = W.wrapped("resume-session", "");
  const cleared = clearedOf(W);
  for (const sid of [true, false]) {
    const with_ = sid ? "with a sid" : "without a sid";
    test(`a copy ${with_} seen on the first prompt is replaced by the none name`, () => {
      const { s, old } = cleared({ sid });
      s.title(old);
      const r = s.ask("hello");
      assert.strictEqual(r.title, s.none);
      isNote(r, "summary");
    });
    test(`a copy ${with_} seen on a first prompt that gives no name is replaced on the next`, () => {
      const { s, old } = cleared({ sid });
      s.title(old);
      assert.strictEqual(s.ask(RESUME).title, null);
      assert.strictEqual(s.own().copied, old);
      assert.strictEqual(s.ask("hello").title, s.none);
    });
    test(`a copy ${with_} that shows up only on the next prompt is replaced`, () => {
      const { s, old } = cleared({ sid });
      assert.strictEqual(s.ask(RESUME).title, null);
      assert.strictEqual(s.own().copy_pending, true, JSON.stringify(s.own()));
      s.title(old);
      assert.strictEqual(s.ask("hello").title, s.none);
      assert.ok(!("copy_pending" in s.own()));
    });
    test(`the clear origin's title ${with_} given again by /rename, or by a rename the user asked for, stays`, () => {
      for (const how of ["typed", "rename"]) {
        const { s, old } = cleared({ sid });
        s.ask(RESUME);
        s[how](old, { asked: true });
        assert.strictEqual(s.ask("hello").title, null, how);
        assert.strictEqual(s.ask(WF).title, null, how);
      }
    });
  }
  test("a name other than the clear origin's stays", () => {
    const { s } = cleared({ sid: false });
    s.ask(RESUME);
    s.title("fresh name");
    assert.strictEqual(s.ask("hello").title, null);
    assert.strictEqual(s.ask(WF).title, null);
  });
  test("the clear origin's sid under another title is a copy; another session's sid is not while the origin is readable", () => {
    const copy = cleared({ sid: true });
    copy.s.ask(RESUME);
    copy.s.title(`Older work${copy.old.slice(-13)}`);
    assert.strictEqual(copy.s.ask("hello").title, copy.s.none);
    const { s } = cleared({ sid: true });
    s.ask(RESUME);
    s.title("Old work sid-0badc0de");
    assert.strictEqual(s.ask("hello").title, null);
    assert.strictEqual(s.ask(WF).title, null);
  });
  test("the clear origin's title given again by isAskedFor false is the hook's; by a failed run it is still a copy", () => {
    const llm = cleared({ sid: false });
    llm.s.ask(RESUME);
    llm.s.rename(llm.old);
    assert.strictEqual(llm.s.ask("hello").title, null);
    assert.strictEqual(llm.s.ask(WF).title, llm.s.name(12));
    const failed = cleared({ sid: false });
    failed.s.ask(RESUME);
    failed.s.rename(failed.old, { asked: true, error: true });
    assert.strictEqual(failed.s.ask("hello").title, failed.s.none);
  });
  for (const o of [{ row: false }, { read: false }]) {
    const label = o.row === false ? "no clear origin" : "an origin without a readable title";
    test(`${label}: a title ending in another session's sid is a copy, one without a sid is the user's`, () => {
      const copy = cleared(o).s;
      copy.ask(RESUME);
      copy.title("Old work sid-0badc0de");
      assert.strictEqual(copy.ask("hello").title, copy.none);
      for (const own of [false, true]) {
        const user = cleared(o).s;
        user.ask(RESUME);
        user.title(own ? `Old work${user.sfx}` : "old work");
        assert.strictEqual(user.ask("hello").title, null, `with this session's own sid: ${own}`);
        assert.strictEqual(user.ask(WF).title, null, `with this session's own sid: ${own}`);
      }
    });
  }
  test("a copy seen on a first prompt whose home could not be read is still a copy on the next", () => {
    const { s, old } = cleared({ sid: false });
    s.title(old);
    const cmd = "/wf-init o/r#12";
    const titles = { "o/r#12": "Title12" };
    assert.strictEqual(s.ask(cmd, { titles, input: W.noOrigin() }).title, null);
    assert.strictEqual(s.own().copied, old);
    assert.strictEqual(s.ask(cmd, { titles }).title, s.name(12));
  });
}

module.exports = { launchName, deferral, clearCopy, clearedOf };
