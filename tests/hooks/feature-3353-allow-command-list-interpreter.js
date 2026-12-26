"use strict";
// tests/hooks/feature-3353-allow-command-list-interpreter.js
// Tests: hooks/lib/allow-command-list.js
// Tags: scope:issue-specific, TL2, hooks, bash-guard, allow-command-list, shebang, fail-closed, pwsh-not-required
// #3353: interpreterOfText judges a script's content (detect-restart-installer.js reads both sides
// of a PR through it); interpreterOf reads a list entry's file and applies the same judgement.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TARGET = "hooks/lib/allow-command-list.js";
const { interpreterOf, interpreterOfText } = require(path.resolve(__dirname, "..", "..", TARGET));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3353-interp-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const ROOT = path.join(TMP, "root");
fs.mkdirSync(path.join(ROOT, "bin", "dir-entry"), { recursive: true });
const write = (rel, body) => fs.writeFileSync(path.join(ROOT, rel), body);
write("bin/sh-tool", "#!/usr/bin/env bash\necho x\n");
write("bin/node-tool", "#!/usr/bin/env node\r\nconsole.log(1)\r\n");
write("bin/py-tool", "#!/usr/bin/env python3\nprint(1)\n");
write("bin/no-shebang", "echo x\n");
write("bin/empty", "");

// Rows: <name> <text> <expected>.
const TEXTS = [
  ["bash by path", "#!/bin/bash\necho x\n", "bash"],
  ["node by path", "#!/usr/local/bin/node\n", "node"],
  ["env bash", "#!/usr/bin/env bash\n", "bash"],
  ["env node", "#!/usr/bin/env node\n", "node"],
  ["CRLF line ending", "#!/usr/bin/env node\r\nconsole.log(1)\r\n", "node"],
  ["space after #! and an argument", "#! /bin/bash -e\n", "bash"],
  ["shebang alone, no newline", "#!/bin/bash", "bash"],
  ["no shebang", "echo x\n", null],
  ["empty text", "", null],
  ["shebang not on the first line", "\n#!/bin/bash\n", null],
  ["unsupported sh", "#!/bin/sh\n", null],
  ["unsupported through env", "#!/usr/bin/env python3\n", null],
  ["bare env", "#!/usr/bin/env\nbash\n", null],
  ["nothing after #!", "#!\n/bin/bash\n", null],
  ["only blanks after #!", "#!   \r\n", null],
];

caseBegin("interpreter-of-text", TARGET);
for (const [name, text, want] of TEXTS) {
  test(`interpreterOfText: ${name}`, () => assert.strictEqual(interpreterOfText(text), want));
}
test("interpreterOfText: a non-string input is null, not a throw", () => {
  for (const input of [null, undefined, 0, {}, ["#!/bin/bash"], Buffer.from("#!/bin/bash\n")]) {
    assert.strictEqual(interpreterOfText(input), null, `input: ${String(input)}`);
  }
});
caseEnd();

caseBegin("interpreter-of-entry", TARGET);
test("interpreterOf: reads the entry's shebang under the given root", () => {
  assert.strictEqual(interpreterOf(ROOT, "bin/sh-tool"), "bash");
  assert.strictEqual(interpreterOf(ROOT, "bin/node-tool"), "node");
});
test("interpreterOf: an unsupported, absent or empty shebang is null", () => {
  for (const entry of ["bin/py-tool", "bin/no-shebang", "bin/empty"]) {
    assert.strictEqual(interpreterOf(ROOT, entry), null, entry);
  }
});
test("interpreterOf: a missing file, a directory or an unusable root is null", () => {
  assert.strictEqual(interpreterOf(ROOT, "bin/absent"), null);
  assert.strictEqual(interpreterOf(ROOT, "bin/dir-entry"), null);
  assert.strictEqual(interpreterOf(path.join(TMP, "no-such-root"), "bin/sh-tool"), null);
});
// Each spelling would reach bin/sh-tool if it were joined to the root unchecked.
test("interpreterOf: an invalid entry is null even when it would reach a script", () => {
  for (const entry of ["/bin/sh-tool", "./bin/sh-tool", "bin/dir-entry/../sh-tool", "bin//sh-tool", "bin\\sh-tool"]) {
    assert.strictEqual(interpreterOf(ROOT, entry), null, entry);
  }
  for (const entry of ["", null, undefined, 1]) {
    assert.strictEqual(interpreterOf(ROOT, entry), null, `entry: ${String(entry)}`);
  }
});
caseEnd();
