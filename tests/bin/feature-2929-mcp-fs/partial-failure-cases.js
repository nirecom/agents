"use strict";
// Private part of tests/bin/feature-2929-mcp-fs-search.js (Pattern A): #2929 Step 20-2, a file or directory
// that fails in the middle of a search. The entry owns the case markers and the fixture helpers.
const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");
const { startServer, textOf } = require("./client");
const { parts, hasNumber } = require("./search-text");

const names = (count) => Array.from({ length: count }, (_, i) => `blocked-${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}.txt`);
const fault = (root, rel, op = "open", code = "EACCES") => ({ op, path: path.join(root, rel), code });

// faulted(root, faults) — the parts of a search for "hit" plus the server's stderr, which holds the FAULT lines.
async function faulted(root, faults) {
  const server = startServer(root, { faults });
  const reply = await server.call("search_text", { query: "hit" });
  const stderr = await server.close();
  return { got: parts(textOf(reply)), stderr };
}

module.exports = ({ repoWith, search }) => ({
  reportsUnreadable() {
    for (const op of ["realpath", "stat", "open", "read"]) {
      test(`one file whose ${op} fails: the other matches, a count of 1 and its path`, async () => {
        const root = repoWith({ "docs/locked.txt": "hit\n", "ok.txt": "hit\n" });
        const { got, stderr } = await faulted(root, [fault(root, "docs/locked.txt", op)]);
        assert.ok(stderr.includes(`FAULT ${op} `), `${op} was reached: ${stderr}`);
        assert.deepStrictEqual(got.matches, ["ok.txt:1: hit"]);
        const notes = got.notes.join("\n");
        assert.ok(notes.includes("docs/locked.txt"), notes);
        assert.ok(hasNumber(notes, 1), notes);
      });
    }
    test("no match: the unreadable file is still reported", async () => {
      const root = repoWith({ "locked.txt": "hit\n", "ok.txt": "other\n" });
      const got = parts(await search(root, { query: "hit" }, { faults: [fault(root, "locked.txt")] }));
      assert.deepStrictEqual(got.matches, []);
      assert.ok(got.notes.join("\n").includes("locked.txt"));
    });
    test("an unreadable directory is reported by its own path", async () => {
      const root = repoWith({ "shut/in/a.txt": "hit\n", "ok.txt": "hit\n" });
      const got = parts(await search(root, { query: "hit" }, { faults: [fault(root, "shut/in", "readdir")] }));
      assert.deepStrictEqual(got.matches, ["ok.txt:1: hit"]);
      assert.ok(got.notes.join("\n").includes("shut/in"));
    });
    for (const matches of [0, 250]) {
      test(`25 unreadable files with ${matches} matches: 20 paths and the full count`, async () => {
        const locked = names(25);
        const root = repoWith({ ...Object.fromEntries(locked.map((rel) => [rel, "hit\n"])), "zz.txt": "hit\n".repeat(matches) });
        const got = parts(await search(root, { query: "hit" }, { faults: locked.map((rel) => fault(root, rel)) }));
        const notes = got.notes.join("\n");
        assert.strictEqual(got.matches.length, Math.min(matches, 200));
        assert.strictEqual(locked.filter((rel) => notes.includes(rel)).length, 20);
        assert.ok(hasNumber(notes, 25), notes);
        // The cut-off has its own line: one that holds neither the count nor an unreadable path.
        const others = got.notes.filter((l) => !hasNumber(l, 25) && !locked.some((rel) => l.includes(rel)));
        assert.strictEqual(others.length, matches > 200 ? 1 : 0, notes);
      });
    }
    for (const op of ["realpath", "open"]) {
      test(`a file that vanished before its ${op}: a count of 1 and its path`, async () => {
        const root = repoWith({ "gone.txt": "hit\n", "ok.txt": "hit\n" });
        const { got, stderr } = await faulted(root, [fault(root, "gone.txt", op, "ENOENT")]);
        const notes = got.notes.join("\n");
        assert.ok(stderr.includes(`FAULT ${op} `), `${op} was reached: ${stderr}`);
        assert.deepStrictEqual(got.matches, ["ok.txt:1: hit"]);
        assert.ok(notes.includes("gone.txt") && hasNumber(notes, 1), notes);
      });
    }
  },

  skipsDenied() {
    test("unreadable denied names stay out of the count and the paths", async () => {
      const root = repoWith({ "prod.env": "hit\n", "sub/.ssh/id_x": "hit\n", "locked.txt": "hit\n", "ok.txt": "hit\n" });
      const denied = ["realpath", "stat", "open"].map((op) => fault(root, "prod.env", op));
      const got = parts(await search(root, { query: "hit" }, {
        faults: [...denied, fault(root, "sub/.ssh", "readdir"), fault(root, "locked.txt")],
      }));
      const notes = got.notes.join("\n");
      assert.deepStrictEqual(got.matches, ["ok.txt:1: hit"]);
      assert.ok(notes.includes("locked.txt") && hasNumber(notes, 1), notes);
      assert.ok(!notes.includes("prod.env") && !notes.includes(".ssh"), notes);
    });
    test("a denied name over 5 MB stays out of the count and the paths", async () => {
      const root = repoWith({ "prod.env": Buffer.alloc(5 * 1024 * 1024 + 1, 0x61), "ok.txt": "hit\n" });
      const got = parts(await search(root, { query: "hit" }));
      assert.deepStrictEqual(got.matches, ["ok.txt:1: hit"]);
      assert.deepStrictEqual(got.notes, []);
    });
  },
});
