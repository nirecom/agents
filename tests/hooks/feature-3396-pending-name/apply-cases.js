"use strict";
// How a pending name reaches the title (#3396). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { SHARED, OWN } = require("../feature-3326-session-title/world");
const { at } = require("../feature-3326-session-title/hosts");
const { isNote, isRecordNote } = require("../feature-3326-session-title/note-text");

const WF = "/wf-init #12";
const NEXT = "/wf-init #13";
const MINE = "My own name";
const gives = (r, name) => assert.strictEqual(r.title, name);
const silent = (r) => { assert.strictEqual(r.title, null); assert.ok(!r.context, r.context); };

// started(W, host) -> a session that shows the hook's none name, with .summary set to a summary of this session.
function started(W, host = "cli", o) {
  const h = at(W, host, o);
  h.shown("hello");
  h.summary = `Fix login${h.s.sfx}`;
  return h;
}
const resumed = (h, r) => h.record(MINE, Object.assign({ kind: "resume", asked: true }, r));

function summary(W) {
  for (const host of ["cli", "background"]) {
    test(`${host}: a recorded summary is the next prompt's title, without a note, and the issue's name replaces it later`, () => {
      const h = started(W, host);
      h.record(h.summary);
      const r = h.shown("hello");
      gives(r, h.summary);
      isRecordNote(r, "none");
      silent(h.ask("hello"));
      gives(h.ask(WF), h.s.name(12));
    });
  }
  test("a summary recorded in a terminal is given in VS Code, with the note that carries it into the tab", () => {
    const h = started(W);
    h.record(h.summary);
    h.reopen("vscode");
    const r = h.ask("hello");
    gives(r, h.summary);
    isNote(r, "same");
  });
  test("a waiting session shows the summary with the wait decoration, and without it once the wait ends", () => {
    const h = started(W, "cli", { status: "complete" });
    h.s.wait();
    h.record(h.summary);
    gives(h.shown("hello"), `-wait #7600 ${h.summary}`);
    h.s.unwait();
    gives(h.shown("hello"), h.summary);
  });
  test("the records say the name was taken in, not made by the hook", () => {
    const h = started(W);
    h.record(h.summary);
    h.shown("hello");
    const { last_emitted, adopted } = h.s.own();
    assert.deepStrictEqual({ last_emitted, adopted }, { last_emitted: h.summary, adopted: true });
  });
  test("an unattended prompt leaves the record for the next attended one", () => {
    const h = started(W);
    h.record(h.summary);
    h.unattended(() => silent(h.ask("hello")));
    gives(h.ask("hello"), h.summary);
  });
  test("the hook neither changes nor removes the record", () => {
    const h = started(W);
    h.record(h.summary);
    const before = fs.readFileSync(h.pendingFile, "utf8");
    gives(h.shown("hello"), h.summary);
    h.ask("hello");
    h.ask(WF);
    assert.strictEqual(fs.readFileSync(h.pendingFile, "utf8"), before);
  });
  test("the same name recorded again while it is the title: nothing is given, and it stays the hook's", () => {
    const h = started(W);
    h.record(h.summary);
    gives(h.shown("hello"), h.summary);
    h.record(h.summary);
    silent(h.ask("hello"));
    gives(h.ask(WF), h.s.name(12));
  });
}

function userName(W) {
  test("a session with an issue takes the user's name over, and keeps it on later prompts", () => {
    const h = at(W, "cli", { status: "complete" });
    W.F.writeIntent(h.s.sid, ["- #12"]);
    gives(h.ask(W.wrapped("resume-session", "")), h.s.name(12));
    resumed(h);
    gives(h.shown("hello"), MINE);
    silent(h.ask("hello"));
    silent(h.ask(NEXT));
  });
  test("a user's name that ends in this session's sid stays as well", () => {
    const h = started(W);
    resumed(h, { name: MINE + h.s.sfx });
    gives(h.shown("hello"), MINE + h.s.sfx);
    silent(h.ask(WF));
    silent(h.ask("hello"));
  });
  test("a PM session takes the user's name over, and keeps it on later prompts", () => {
    const h = at(W, "cli", { pm: W.pmValue() });
    h.shown("hello");
    resumed(h);
    gives(h.shown("hello"), MINE);
    silent(h.ask("hello"));
  });
  test("a waiting session shows the user's name with the decoration, and the plain name once the wait ends", () => {
    for (const recorded of [MINE, `-wait #7600 ${MINE}`]) {
      const h = started(W, "cli", { status: "complete" });
      h.s.wait();
      resumed(h, { name: recorded });
      gives(h.shown("hello"), `-wait #7600 ${MINE}`);
      silent(h.ask("hello"));
      h.s.unwait();
      gives(h.shown("hello"), MINE);
      silent(h.ask(WF));
    }
  });
  test("a recorded name equal to this prompt's own candidate is the hook's: the next issue's name replaces it", () => {
    const h = started(W);
    resumed(h, { name: h.s.name(12) });
    gives(h.shown(WF), h.s.name(12));
    gives(h.ask(NEXT), h.s.name(13));
  });
  test("a name inherited from the hook gives way to the issue's name", () => {
    const h = started(W);
    resumed(h, { name: h.summary, asked: false });
    gives(h.shown("hello"), h.summary);
    gives(h.ask(WF), h.s.name(12));
  });
  test("a typed /rename to the same words as a given summary makes the name the user's", () => {
    const h = started(W);
    h.record(h.summary);
    h.shown("hello");
    h.s.typed(h.summary);
    silent(h.ask(WF));
    silent(h.ask("hello"));
  });
}

function redelivery(W) {
  test("a name whose title never showed is given again until it does", () => {
    const h = started(W);
    h.record(h.summary);
    for (let i = 0; i < 3; i += 1) gives(h.ask("hello"), h.summary);
    h.s.title(h.summary);
    silent(h.ask("hello"));
    gives(h.ask(WF), h.s.name(12));
  });
  test("a user's name whose title never showed is given again and stays the user's", () => {
    const h = started(W);
    resumed(h);
    gives(h.ask("hello"), MINE);
    gives(h.shown("hello"), MINE);
    silent(h.ask(WF));
  });
  test("a given summary that never showed gives way when an issue comes", () => {
    const h = started(W);
    h.record(h.summary);
    gives(h.ask("hello"), h.summary);
    gives(h.shown(WF), h.s.name(12));
    silent(h.ask("hello"));
  });
  test("a finished record does not come back after another name", () => {
    const h = started(W);
    h.record(h.summary);
    h.shown("hello");
    gives(h.shown(WF), h.s.name(12));
    silent(h.ask("hello"));
    h.s.typed("Another");
    silent(h.ask("hello"));
  });
  test("a user's name recorded while the hook ran, after it had read the earlier record, is given on the next prompt", () => {
    const h = started(W);
    h.record(h.summary);
    const titles = { "#12": () => { resumed(h); return "Title12"; } };
    gives(h.shown(WF, { titles }), h.s.name(12));
    gives(h.shown("hello"), MINE);
    silent(h.ask(NEXT));
  });
  test("a user's name recorded after a finished summary is given", () => {
    const h = started(W);
    h.record(h.summary);
    h.shown("hello");
    resumed(h);
    gives(h.shown("hello"), MINE);
    silent(h.ask(WF));
  });
}

function failedWrites(W) {
  for (const file of [OWN, SHARED]) {
    test(`${file} cannot be written: no name, and the next prompt gives it with its origin`, () => {
      for (const user of [true, false]) {
        const h = started(W);
        if (user) resumed(h); else h.record(h.summary);
        const f = W.failing(file, () => h.ask("hello"));
        assert.ok(f.hits() > 0, "nothing was written");
        gives(f.r, null);
        gives(h.shown("hello"), user ? MINE : h.summary);
        gives(h.ask(WF), user ? null : h.s.name(12));
      }
    });
  }
}

function toolRun(W) {
  test("Desktop: the inherited user's name was set by the tool: nothing is given, and it stays the user's", () => {
    const h = at(W, "desktop");
    gives(h.ask(W.wrapped("resume-session", "")), null);
    const name = MINE + h.s.sfx;
    resumed(h, { name });
    h.desktopRename(name);
    silent(h.ask("hello"));
    silent(h.ask(WF));
    silent(h.ask("hello"));
  });
  test("Desktop: the inherited hook-side name was set by the tool: the issue's name replaces it", () => {
    const h = at(W, "desktop");
    h.ask(W.wrapped("resume-session", ""));
    h.record(`Fix login${h.s.sfx}`, { kind: "resume" });
    h.desktopRename(`Fix login${h.s.sfx}`);
    silent(h.ask("hello"));
    gives(h.ask(WF), h.s.name(12));
  });
  test("Desktop: the tool failed: the hook gives the user's name itself", () => {
    const h = at(W, "desktop");
    h.ask(W.wrapped("resume-session", ""));
    resumed(h);
    h.desktopRename(MINE, { error: true, title: "none" });
    gives(h.shown("hello"), MINE);
    silent(h.ask(WF));
  });
}

module.exports = { summary, userName, redelivery, failedWrites, toolRun, started, gives, silent, resumed, MINE, WF, NEXT };
