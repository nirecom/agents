"use strict";
// Boundary, /rename record, deferral, /clear copy and cache cases added after the reviews of #3326
// (decisions 3, 4, 5, 7 and 14; C<N> is the finding's number there). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { withEnv, OWN } = require("./world");
const { isNote } = require("./note-text");
const { bytesRead } = require("./rename-cases");
const { clearedOf } = require("./start-cases");

const WF = "/wf-init #12";
const T = "Fix login";
const complete = { status: "complete" };
const kept = (s, msg) => assert.strictEqual(s.ask(WF).title, null, msg || "a user name was replaced");
const replaced = (s, msg) => assert.strictEqual(s.ask(WF).title, s.name(12), msg || "the hook's name was not replaced");

function boundary(W) {
  test("an isAskedFor false run before the hook's first run here is the user's, at /wf-init as well", () => {
    const s = W.session();
    s.rename(T);
    assert.strictEqual(s.ask("hello").title, null);
    assert.strictEqual(typeof s.own().started_at, "number", JSON.stringify(s.own()));
    kept(s);
  });
  test("a rename after a deferred prompt is the hook's: that prompt already set started_at", () => {
    const s = W.session();
    s.ask(W.wrapped("resume-session", ""));
    assert.strictEqual(typeof s.own().started_at, "number", JSON.stringify(s.own()));
    s.rename(T);
    assert.strictEqual(s.ask("hello").title, null);
    replaced(s);
  });
  test("started_at does not move on later prompts", () => {
    const s = W.named();
    const { started_at } = s.own();
    s.ask(WF);
    assert.strictEqual(typeof started_at, "number");
    assert.strictEqual(s.own().started_at, started_at);
  });
  test("an own record with started_at only speaks for no name: the shared last_emitted is the hook's", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: "A" });
    W.putOwn(s.sid, { started_at: 1 });
    s.title("A");
    replaced(s);
  });
  test("an own record without started_at and emitted_at counts no run: the title is the user's", () => {
    const s = W.session();
    W.putShared(s.sid, { last_emitted: s.none });
    W.putOwn(s.sid, { last_emitted: s.none });
    s.title(s.none);
    s.rename(T);
    assert.strictEqual(s.ask("hello").title, null);
    kept(s);
  });
}

function renameRecord(W) {
  const NAME = "<command-name>/rename</command-name>";
  const MSG = "<command-message>rename</command-message>";
  const user = (s, content) => s.append([{ type: "user", isSidechain: false, sessionId: s.sid, timestamp: new Date(W.tick()).toISOString(), message: { role: "user", content } }]);
  for (const [label, content, judge] of [
    ["a typed /rename without arguments", `${NAME}\n${MSG}\n<command-args></command-args>`, kept],
    ["a typed /rename with its tags in another order", `${MSG}\n${NAME}\n            <command-args></command-args>`, kept],
    ["a prompt with the tags in its middle", `why did ${NAME} ${MSG} <command-args></command-args> do nothing?`, replaced],
    ["a prompt that starts with the tags and goes on", `${NAME}\n${MSG}\n<command-args></command-args>\nwhat is this?`, replaced],
    ["a prompt of content blocks", [{ type: "text", text: `${NAME}\n${MSG}\n<command-args></command-args>` }], replaced],
    ["another command's record", `<command-name>/rename-x</command-name>\n${MSG}\n<command-args></command-args>`, replaced],
  ]) {
    test(`${label}: the summary ${judge === kept ? "is the user's" : "is still the hook's"}`, () => {
      const s = W.summed();
      user(s, content);
      judge(s);
    });
  }
  test("the changes of the name are counted alike row by row and at once", () => {
    const turns = [false, true].map((each) => {
      const s = W.named();
      for (const step of [() => s.title("B"), () => s.title("B"), () => s.title("C"), () => s.rename(T), () => s.title(T)]) { step(); if (each) s.ask("hello"); }
      replaced(s);
      assert.strictEqual(typeof s.own().replaced_turns, "number", JSON.stringify(s.own()));
      return s.own().replaced_turns;
    });
    // The none name, B, C and T: the same name again is no change.
    assert.deepStrictEqual(turns, [4, 4]);
  });
  test("the cache built row by row equals the one of a full read", () => {
    const s = W.named();
    for (const step of [() => s.title("B"), () => s.rename(T), () => s.typed(T), () => s.rename("C", { pending: true })]) { step(); s.ask("hello"); }
    const rec = s.shared();
    const grown = rec.manual;
    delete rec.manual;
    W.putShared(s.sid, rec);
    s.ask("hello");
    assert.deepStrictEqual(s.shared().manual, grown);
    assert.ok(JSON.stringify(grown).includes('"turns"'), JSON.stringify(grown));
  });
}

function deferral(W) {
  const RESUME = W.wrapped("resume-session", "");
  for (const [label, env, o] of [
    ["SESSION_ATTENDED 0", { CLAUDE_CODE_SESSION_ATTENDED: "0" }, {}],
    ["ENTRYPOINT cli", { CLAUDE_CODE_ENTRYPOINT: "cli" }, {}],
    ["no sessions entry", {}, { entry: false }],
  ]) {
    test(`a session that cannot rename (${label}) is named on its /resume-session prompt, with a wait decoration if it waits`, () => withEnv(env, () => {
      const s = W.session(o);
      const r = s.ask(RESUME);
      assert.strictEqual(r.title, s.none);
      isNote(r, "none");
      const w = W.session(Object.assign({}, o, complete));
      w.wait();
      assert.strictEqual(w.ask(RESUME).title, `-wait #7600 ${w.none}`);
    }));
  }
}

function clearCopy(W) {
  const RESUME = W.wrapped("resume-session", "");
  const cleared = clearedOf(W);
  test("a name other than the clear origin's, given before the first prompt, stays", () => {
    const { s } = cleared({ sid: true });
    s.title("fresh name");
    const r = s.ask("hello");
    assert.strictEqual(r.title, null);
    isNote(r, "none");
    kept(s);
  });
  for (const how of ["typed", "rename"]) {
    test(`the clear origin's title given again before the first prompt by ${how === "typed" ? "/rename" : "a rename the user asked for"} stays`, () => {
      const { s, old } = cleared({ sid: true });
      s.title(old);
      s[how](old, { asked: true });
      // Both runs are older than the hook's first run, so the title is the user's in either case.
      assert.strictEqual(s.ask("hello").title, null);
      kept(s);
    });
  }
  for (const o of [{ row: false }, { read: false }]) {
    const label = o.row === false ? "no clear origin" : "an origin without a readable title";
    test(`${label}, seen on the first prompt: another session's sid makes a copy, no sid the user's`, () => {
      const copy = cleared(o).s;
      copy.title("Old work sid-0badc0de");
      assert.strictEqual(copy.ask("hello").title, copy.none);
      const user = cleared(o).s;
      user.title("old work");
      assert.strictEqual(user.ask("hello").title, null);
      kept(user);
    });
  }
  // C5: the first prompt takes the /clear mark, so a lost own record must bring the mark back.
  for (const seen of [true, false]) {
    test(`C5: a failed own write on the first prompt is redone: a copy ${seen ? "seen there" : "seen only later (copy_pending)"} is replaced`, () => {
      const { s, old } = cleared({ sid: false });
      if (seen) s.title(old);
      const f = W.failing(OWN, () => s.ask(RESUME));
      assert.ok(f.hits() > 0, "nothing was written");
      assert.strictEqual(f.r.title, null);
      if (!seen) s.title(old);
      assert.strictEqual(s.ask("hello").title, s.none);
    });
  }
}

function cache(W) {
  test("C6: a PM session without a cache keeps one after a prompt that gives no name, and the next reads the new rows only", () => {
    const s = W.pmSession();
    s.shown("hello");
    s.append(Array.from({ length: 400 }, () => ({ type: "assistant", pad: "x".repeat(1000), message: { content: [] } })));
    s.ask("hello");
    const rec = s.shared();
    delete rec.manual;
    W.putShared(s.sid, rec);
    assert.strictEqual(s.ask("hello").title, null);
    assert.ok(s.shared().manual && "renames" in s.shared().manual, `no cache: ${JSON.stringify(s.shared())}`);
    assert.ok(bytesRead(s.tp, () => s.ask("hello")) < fs.statSync(s.tp).size / 8, "the transcript was read in full again");
  });
}

module.exports = { boundary, renameRecord, deferral, clearCopy, cache };
