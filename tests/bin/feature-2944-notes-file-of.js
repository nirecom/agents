"use strict";
// Tests: bin/worktree-notes-triage/resolve.js
// Tags: TL1, scope:issue-specific, pm-session, worktree-notes, issue-2944
// #2944: notesFileOf(raw) names the notes file of a NOTES_BACKUP_PATH value, or refuses the value with null.
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { isolate } = require("../lib/harness");

const restore = isolate();
after(() => { restore(); });
const { notesFileOf } = require("../../bin/worktree-notes-triage/resolve.js");

const NOTES = "WORKTREE_NOTES.md";
const DIR = path.join(os.tmpdir(), "notes-file-of", "backup");
const FILE = path.join(DIR, NOTES);
// raw(...parts) keeps the "." segments that path.join would collapse.
const raw = (...parts) => parts.join(path.sep);

const ACCEPTED = [
  ["the notes file itself", FILE, FILE],
  ["the notes file with a '.' segment -> normalized", raw(DIR, ".", NOTES), FILE],
  ["a directory", DIR, FILE],
  ["a directory with a trailing separator", DIR + path.sep, FILE],
  ["a directory with a '.' segment -> normalized", raw(path.dirname(DIR), ".", "backup"), FILE],
  ["a file name that only ends with the notes name", raw(DIR, `old-${NOTES}`), path.join(DIR, `old-${NOTES}`, NOTES)],
  ["a directory name that holds '..' but is no '..' segment", raw(DIR, "a..b"), path.join(DIR, "a..b", NOTES)],
];
for (const [name, value, expected] of ACCEPTED) {
  test(`notesFileOf: ${name}`, () => { assert.strictEqual(notesFileOf(value), expected); });
}

const REFUSED = [
  ["empty string", ""],
  ["undefined", undefined],
  ["null", null],
  ["number", 42],
  ["object", { path: FILE }],
  ["NUL character", `${DIR}\0`],
  ["LF", `${DIR}\n`],
  ["CR", `${DIR}\r`],
  ["'..' segment before the notes file", raw(DIR, "..", NOTES)],
  ["'..' segment at the end", raw(DIR, "..")],
  ["'..' segment between slashes", `${DIR}/../x`],
  ["'..' segment between backslashes", `${DIR}\\..\\x`],
];
for (const [name, value] of REFUSED) {
  test(`notesFileOf: ${name} -> null`, () => { assert.strictEqual(notesFileOf(value), null); });
}
