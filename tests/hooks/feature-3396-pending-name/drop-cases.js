"use strict";
// Pending records the hook must not use (#3396). No case markers.
// Silence alone proves nothing here, so most cases end by showing that the hook does give a good record.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const { BAD, KEY } = require("../feature-3326-session-title/secret-texts");
const { at } = require("../feature-3326-session-title/hosts");
const { started, gives, silent, resumed, MINE, WF, NEXT } = require("./apply-cases");

// usable(h) — the session still gives a good record, so the silence before it was a decision about the bad one.
function usable(h) {
  h.record(h.summary, { name: `Good name${h.s.sfx}` });
  gives(h.ask("hello"), `Good name${h.s.sfx}`);
}

function dropped(W) {
  test("a summary is dropped once the session has an issue, and does not come back", () => {
    const h = started(W);
    h.record(h.summary);
    gives(h.shown(WF), h.s.name(12));
    silent(h.ask("hello"));
    h.record(h.summary);
    silent(h.ask("hello"));
    resumed(h);
    gives(h.ask("hello"), MINE);
  });
  test("a summary is dropped once the session is a PM", () => {
    const h = started(W);
    h.record(h.summary);
    h.s.patchState((st) => { st.pm = W.pmValue({ name: "PM-pend" }); });
    gives(h.shown("hello"), `[PM] PM-pend: #5101 Title5101${h.s.sfx}`);
    silent(h.ask("hello"));
  });
  for (const user of [false, true]) {
    const what = user ? "an inherited user's name" : "a summary";
    const put = (h) => (user ? resumed(h) : h.record(h.summary));
    test(`${what} recorded after a typed /rename is dropped`, () => {
      const h = started(W);
      h.s.typed("Typed name");
      put(h);
      silent(h.ask("hello"));
      silent(h.ask(WF));
      const other = started(W);
      put(other);
      gives(other.ask("hello"), user ? MINE : other.summary);
    });
    test(`${what} recorded before a typed /rename is dropped`, () => {
      const h = started(W);
      put(h);
      h.s.typed("Typed name");
      silent(h.ask("hello"));
      silent(h.ask(WF));
    });
    test(`${what} is dropped by a /rename in this very prompt`, () => {
      const h = started(W);
      put(h);
      silent(h.ask(W.wrapped("rename", "Typed name")));
      h.s.typed("Typed name");
      silent(h.ask("hello"));
      const typedOnly = started(W);
      put(typedOnly);
      silent(typedOnly.ask(W.wrapped("rename", "")));
      silent(typedOnly.ask("hello"));
      usable(typedOnly);
    });
  }
  for (const body of [BAD, KEY]) {
    test(`a summary that looks like a secret is dropped, though the command would not have recorded it (${body === KEY ? "shaped" : "word and value"})`, () => {
      const h = started(W);
      h.record(body + h.s.sfx);
      silent(h.ask("hello"));
      silent(h.ask("hello"));
      usable(h);
    });
  }
  test("an inherited name that is not the user's and looks like a secret is dropped", () => {
    const h = started(W);
    h.record(BAD + h.s.sfx, { kind: "resume", asked: false });
    silent(h.ask("hello"));
    usable(h);
  });
  test("the user's own name is not checked for a secret", () => {
    const h = started(W);
    resumed(h, { name: BAD });
    gives(h.ask("hello"), BAD);
  });
}

function noted(W) {
  test("a noted name whose title never showed is given again, then ends", () => {
    const h = at(W, "cli");
    gives(h.ask(WF), h.s.name(12));
    h.record(h.s.name(12), { kind: "noted" });
    gives(h.shown("hello"), h.s.name(12));
    silent(h.ask("hello"));
    gives(h.ask(NEXT), h.s.name(13));
  });
  test("a noted name older than the hook's last one is dropped", () => {
    const h = at(W, "cli");
    h.shown(WF);
    h.shown(NEXT);
    h.record(h.s.name(12), { kind: "noted" });
    silent(h.ask("hello"));
    usable2(h);
  });
  test("a noted name is not checked for a secret, since the hook made it", () => {
    const h = at(W, "cli");
    const { title } = h.ask(WF, { titles: { "#12": BAD } });
    gives({ title }, h.s.name(12, BAD));
    h.record(title, { kind: "noted" });
    gives(h.ask("hello"), title);
  });
}
// usable2(h) — usable() for a session with an issue, where a summary would be dropped.
function usable2(h) { resumed(h); gives(h.ask("hello"), MINE); }

function broken(W) {
  const whole = (h, fields) => JSON.stringify(Object.assign({ id: "bad-1", name: h.summary, asked: false, at: W.tick(), kind: "summary" }, fields));
  const BROKEN = {
    "an empty file": () => "",
    "cut JSON": (h) => whole(h).slice(0, -5),
    "null": () => "null",
    "an array": (h) => `[${whole(h)}]`,
    "no id": (h) => whole(h, { id: undefined }),
    "an id of a number": (h) => whole(h, { id: 5 }),
    "no name": (h) => whole(h, { name: undefined }),
    "an empty name": (h) => whole(h, { name: "" }),
    "a name of an object": (h) => whole(h, { name: { a: 1 } }),
    "asked as a string": (h) => whole(h, { asked: "false" }),
    "no asked": (h) => whole(h, { asked: undefined }),
    "a time as a string": (h) => whole(h, { at: "soon" }),
    "an unknown kind": (h) => whole(h, { kind: "other" }),
    "no kind": (h) => whole(h, { kind: undefined }),
  };
  for (const [label, text] of Object.entries(BROKEN)) {
    test(`${label}: as if there were no record, and a good one after it is given`, () => {
      const h = started(W);
      h.putRaw(text(h));
      silent(h.ask("hello"));
      usable(h);
    });
  }
  test("a record that cannot be read stops no name", () => {
    const h = started(W);
    fs.mkdirSync(h.pendingFile);
    silent(h.ask("hello"));
    gives(h.ask(WF), h.s.name(12));
  });
  test("an own record from before the new fields works with a pending name", () => {
    const h = started(W);
    W.putOwn(h.s.sid, { last_emitted: h.s.none });
    h.record(h.summary);
    gives(h.shown("hello"), h.summary);
    silent(h.ask("hello"));
    gives(h.ask(WF), h.s.name(12));
  });
  test("new fields of the wrong type in the own record do not break the prompt", () => {
    for (const bad of [5, [], "x", null, { name: 5 }]) {
      const h = started(W);
      W.putOwn(h.s.sid, { last_emitted: h.s.none, given: bad, pending_seen: 5, pending_out: {}, pending_done: [], spawn_name: 7 });
      gives(h.ask(WF), h.s.name(12));
      assert.strictEqual(h.s.own().last_emitted, h.s.name(12), "the own record was not written again");
    }
  });
}

module.exports = { dropped, noted, broken };
