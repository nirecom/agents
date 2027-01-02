"use strict";
// Notes and origins outside VS Code (#3396). No case markers.
// Desktop's rename tool cannot say who asked for the name, so only a run that follows a record is the hook's own.
const assert = require("node:assert");
const { test } = require("node:test");
const { at } = require("./hosts");
const { isRecordNote } = require("./note-text");
const { BAD } = require("./secret-texts");

const WF = "/wf-init #12";
const NEXT = "/wf-init #13";
const BY_RECORD = ["desktop", "cli", "background"];

function notes(W) {
  for (const host of BY_RECORD) {
    const o = { tool: host === "desktop" };
    test(`${host}: the first prompt asks for a summary through the command, once`, () => {
      const h = at(W, host);
      const r = h.shown("please rotate marker-3396-body today");
      assert.strictEqual(r.title, h.s.none);
      isRecordNote(r, "summary", o);
      assert.ok(!r.context.includes("marker-3396-body"), r.context);
      isRecordNote(h.ask("hello again"), "none");
    });
    test(`${host}: an issue title, a PM name and a wait name ask for the command with the noted name`, () => {
      const work = at(W, host, { status: "complete" });
      isRecordNote(work.shown(WF), "same", o);
      work.s.wait();
      const waiting = work.ask("hello");
      assert.strictEqual(waiting.title, `-#12 wait #7600 Title12${work.s.sfx}`);
      isRecordNote(waiting, "same", o);
      const pm = at(W, host, { pm: W.pmValue() });
      const r = pm.ask("hello");
      assert.match(String(r.title), /^\[PM\] /);
      isRecordNote(r, "same", o);
    });
    test(`${host}: an issue title of shell characters stays off the command line`, () => {
      const title = "$(touch pwned) `id` \"; rm -rf x";
      const h = at(W, host);
      const r = h.ask(WF, { titles: { "#12": title } });
      assert.strictEqual(r.title, h.s.name(12, title));
      isRecordNote(r, "same", o);
    });
    test(`${host}: a name that is already the title asks for nothing`, () => {
      const h = at(W, host);
      h.shown(WF);
      const r = h.ask("hello");
      assert.strictEqual(r.title, null);
      isRecordNote(r, "none");
    });
  }
  test("claude -p: the name is given, and nothing is asked for", () => {
    const h = at(W, "print");
    const r = h.ask("hello");
    assert.strictEqual(r.title, h.s.none);
    isRecordNote(r, "none");
  });
  for (const host of BY_RECORD) {
    test(`${host}: a VS Code summary that looks like a secret is answered here, once, with the noted name`, () => {
      const h = at(W, "vscode");
      h.shown("hello");
      h.s.rename(BAD + h.s.sfx);
      h.reopen(host);
      const r = h.ask("hello");
      assert.strictEqual(r.title, h.s.none);
      isRecordNote(r, "same", { tool: host === "desktop" });
      assert.ok(!r.context.includes(BAD), "the refused title is in the note");
      const again = h.ask("hello");
      assert.strictEqual(again.title, h.s.none);
      isRecordNote(again, "none");
    });
  }
}

function deferral(W) {
  for (const host of BY_RECORD) {
    test(`${host}: a first /resume-session gives no name, and the next prompt gives the usual one`, () => {
      const h = at(W, host);
      const r = h.ask(W.wrapped("resume-session", ""));
      assert.strictEqual(r.title, null);
      isRecordNote(r, "none");
      assert.strictEqual(h.ask("hello").title, h.s.none);
    });
  }
  test("claude -p: a first /resume-session gives the usual name at once", () => {
    const h = at(W, "print");
    assert.strictEqual(h.ask(W.wrapped("resume-session", "")).title, h.s.none);
  });
}

function origins(W) {
  const summed = () => { const h = at(W, "desktop"); h.shown("hello"); h.summary = `Fix login${h.s.sfx}`; return h; };
  const worked = () => { const h = at(W, "desktop"); assert.strictEqual(h.shown(WF).title, h.s.name(12)); return h; };
  const replaced = (h, prompt, n) => assert.strictEqual(h.ask(prompt).title, h.s.name(n), "the hook's own name was taken for the user's");
  // kept(h, prompt) — the user's name stays, now and one prompt later.
  const kept = (h, prompt) => { for (const p of [prompt, "hello"]) assert.strictEqual(h.ask(p).title, null, "the user's name was replaced"); };

  test("a recorded summary that was run gives way to the issue's name, at once or a prompt later", () => {
    for (const between of [false, true]) {
      const h = summed();
      h.record(h.summary);
      h.desktopRename(h.summary);
      if (between) assert.strictEqual(h.ask("hello").title, null);
      replaced(h, WF, 12);
    }
  });
  test("a recorded noted name that was run gives way to the next issue's name", () => {
    const h = worked();
    h.record(h.s.name(12), { kind: "noted" });
    h.desktopRename(h.s.name(12));
    replaced(h, NEXT, 13);
  });
  test("the very name of the note set without a record is the hook's: it gives way when the issue changes", () => {
    for (const between of [false, true]) {
      const h = worked();
      h.desktopRename(h.s.name(12));
      if (between) assert.strictEqual(h.ask("hello").title, null);
      replaced(h, NEXT, 13);
    }
  });
  test("an unrecorded run is the user's, though its name ends in this session's sid", () => {
    const h = summed();
    h.desktopRename(h.summary);
    kept(h, WF);
  });
  test("a recorded run of the hook's name, then another run of it in that turn: it is the hook's", () => {
    const h = worked();
    h.record(h.s.name(12), { kind: "noted" });
    h.desktopRename(h.s.name(12));
    h.desktopRename(h.s.name(12), { title: "none" });
    replaced(h, NEXT, 13);
  });
  test("a recorded run of the hook's name, then another run of it in a later turn: it is the hook's", () => {
    for (const unattended of [false, true]) {
      const h = worked();
      h.record(h.s.name(12), { kind: "noted" });
      h.desktopRename(h.s.name(12));
      if (unattended) h.unattended(() => h.ask("hello")); else h.ask("hello");
      h.desktopRename(h.s.name(12), { title: "none" });
      replaced(h, NEXT, 13);
    }
  });
  test("a recorded run first seen by an unattended prompt is still the hook's", () => {
    const h = summed();
    h.record(h.summary);
    h.desktopRename(h.summary);
    h.unattended(() => h.ask("hello"));
    replaced(h, WF, 12);
  });
  for (const [label, failed] of [["failed", { error: true, title: "none" }], ["never ended", { pending: true, title: "none" }]]) {
    test(`a record whose tool run ${label}, then the user asks for the same name in a later turn: it is the user's`, () => {
      const h = summed();
      h.record(h.summary);
      h.desktopRename(h.summary, failed);
      assert.strictEqual(h.shown("hello").title, h.summary, "the hook did not give the recorded name itself");
      h.desktopRename(h.summary, { title: "none" });
      kept(h, WF);
    });
  }
  test("a run before the record is not the recorded one", () => {
    const h = summed();
    h.desktopRename(h.summary);
    h.record(h.summary);
    kept(h, WF);
  });
  test("a run of another name than the recorded one is the user's", () => {
    const h = summed();
    h.record(h.summary);
    h.desktopRename(`Another name${h.s.sfx}`);
    kept(h, WF);
  });
}

module.exports = { notes, deferral, origins };
