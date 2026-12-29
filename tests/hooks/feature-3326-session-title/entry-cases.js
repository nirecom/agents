"use strict";
// Reading the sessions entries (#3326 decision 1, and C7 of decision 14). No case markers.
// Every case has its own Claude config dir: one broken entry stops the note for every session of a dir.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { withEnv } = require("./world");
const { isNote } = require("./note-text");
const CS = require("../../../hooks/lib/claude-sessions");

let dirs = 0;

function entries(W) {
  // inDir(fn) -> fn(put): put(file, value) writes one entry file, a string as it is.
  const inDir = (fn) => {
    const dir = path.join(W.tmp, `config-entries-${++dirs}`);
    fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
    const file = (name) => path.join(dir, "sessions", name);
    return withEnv({ CLAUDE_CONFIG_DIR: dir }, () => fn((name, v) => { fs.writeFileSync(file(name), typeof v === "string" ? v : JSON.stringify(v)); return file(name); }));
  };
  // readingAs(hook, fn) — fn with every fs.readFileSync going through hook(path, read) first.
  const readingAs = (hook, fn) => {
    const real = fs.readFileSync;
    fs.readFileSync = (p, ...a) => hook(path.resolve(String(p)), () => real(p, ...a));
    try { return fn(); } finally { fs.readFileSync = real; }
  };
  const failing = (file, code, fn) => readingAs((p, read) => { if (p === path.resolve(file)) throw Object.assign(new Error("injected"), { code }); return read(); }, fn);
  const good = (sid, fields) => Object.assign({ pid: 1, sessionId: sid, name: "x", updatedAt: 1000, entrypoint: "claude-vscode" }, fields);
  const session = () => W.session({ entry: false });
  const asks = (s, kind) => { const r = s.ask("hello"); assert.strictEqual(r.title, s.none); isNote(r, kind); };

  test("C7, C18: the entry is read exactly once, and updatedAt moving on after it does not stop the note", () => inDir((put) => {
    const s = session();
    const file = put("1.json", good(s.sid));
    let n = 1000;
    let reads = 0;
    readingAs((p, read) => {
      const text = read();
      if (p === path.resolve(file)) { reads += 1; put("1.json", good(s.sid, { updatedAt: (n += 1) })); }
      return text;
    }, () => asks(s, "summary"));
    assert.strictEqual(reads, 1, "reads of the entry on one prompt");
  }));
  // The good entry has a name before and after the broken one, so neither order hides it.
  for (const [label, kind, broken] of [
    ["broken JSON", "none", () => '{"sessionId":'],
    ["an empty file", "none", () => ""],
    ["JSON that is no object", "none", () => "[]"],
    ["no sessionId", "none", (sid) => good(sid, { sessionId: undefined })],
    ["this session's sid without updatedAt", "none", (sid) => good(sid, { updatedAt: undefined })],
    ["this session's sid with a text updatedAt", "none", (sid) => good(sid, { updatedAt: "9000" })],
    ["a newer entry of this session with a wrong-type entrypoint", "none", (sid) => good(sid, { updatedAt: 9000, entrypoint: 5 })],
    ["another session's sid without updatedAt and entrypoint", "summary", () => good("other", { updatedAt: undefined, entrypoint: undefined })],
  ]) {
    test(`a good entry beside ${label}: ${kind === "none" ? "no note" : "the note is given"}`, () => {
      for (const name of ["0.json", "9.json"]) {
        inDir((put) => {
          const s = session();
          put("5.json", good(s.sid));
          put(name, broken(s.sid));
          asks(s, kind);
        });
      }
    });
  }
  for (const [code, kind, label] of [["EACCES", "none", "C7: an entry that cannot be read stops the note"], ["ENOENT", "summary", "an entry gone after the listing is left out"]]) {
    test(`${label} (${code})`, () => inDir((put) => {
      const s = session();
      put("1.json", good(s.sid));
      failing(put("2.json", good(s.sid, { updatedAt: 9000 })), code, () => asks(s, kind));
    }));
  }

  const FIELDS = ["sessionId", "updatedAt", "entrypoint"];
  const read = (opts) => CS.readSessionsEntries(FIELDS, opts);
  const ok = { sessionId: "a", updatedAt: 1, entrypoint: "cli" };
  test("readSessionsEntries without options drops a bad entry and keeps the rest", () => inDir((put) => {
    put("1.json", ok);
    put("2.json", "{");
    put("3.json", good("b", { entrypoint: 5 }));
    failing(put("4.json", good("c")), "EACCES", () => assert.deepStrictEqual(read(), [ok]));
  }));
  test("readSessionsEntries optional leaves the bad field out and keeps the entry; another bad field still drops it", () => inDir((put) => {
    put("1.json", ok);
    put("2.json", good("b", { entrypoint: 5, updatedAt: null }));
    put("3.json", good(undefined));
    assert.deepStrictEqual(read({ optional: ["updatedAt", "entrypoint"] }), [ok, { sessionId: "b" }]);
  }));
  test("readSessionsEntries strict is UNAVAILABLE for one bad entry, and not for a missing optional field or a vanished file", () => {
    const strict = { strict: true, optional: ["updatedAt", "entrypoint"] };
    for (const bad of ["{", "null", good(undefined)]) {
      inDir((put) => { put("1.json", ok); put("2.json", bad); assert.strictEqual(read(strict), CS.UNAVAILABLE); });
    }
    inDir((put) => {
      put("1.json", ok);
      const gone = put("2.json", good("b"));
      failing(gone, "EACCES", () => assert.strictEqual(read(strict), CS.UNAVAILABLE));
      failing(gone, "ENOENT", () => assert.deepStrictEqual(read(strict), [ok]));
      put("2.json", { sessionId: "b" });
      assert.deepStrictEqual(read(strict), [ok, { sessionId: "b" }]);
    });
  });
}

module.exports = { entries };
