"use strict";
// Tests: hooks/lib/test-language-registry.js
// Tags: TL1, hooks, test-language-registry, scope:issue-specific
// #2685 S2: toShellDump writes one `unsupported<TAB><id><TAB><glob>` row per glob of
// unsupportedCodeLanguages, in table order, after every entry row; none for an empty or absent
// list. bin/lib/test-language-registry.sh reads the rows with `read -r kind a b c` and keeps b.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2685-dump-"));
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const CHECKOUT = path.resolve(__dirname, "..", "..");
const REG = require(path.join(CHECKOUT, "hooks", "lib", "test-language-registry"));
const CLI = path.join(CHECKOUT, "bin", "test-language-registry");
const REAL = JSON.parse(fs.readFileSync(REG.DEFAULT_FILE, "utf8"));

let seq = 0;
// fixture(edit) — a copy of the real table changed by edit(t), loaded through loadRegistry(file).
function fixture(edit) {
  const t = JSON.parse(JSON.stringify(REAL));
  edit(t);
  const file = path.join(ROOT, `table-${++seq}.json`);
  fs.writeFileSync(file, JSON.stringify(t, null, 2));
  return { file, reg: REG.loadRegistry(file) };
}
const rows = (dump) => dump.split("\n").filter(Boolean);
const unsupported = (dump) => rows(dump).filter((l) => l.split("\t")[0] === "unsupported");
// bashReadB(dump) — what the bash loader keeps: `read -r kind a b c` with IFS=TAB, b of each row.
const bashReadB = (dump) => unsupported(dump).map((l) => l.split("\t")[2]);
const want = (list) => list.flatMap((u) => u.sourcePatterns.map((g) => `unsupported\t${u.id}\t${g}`));

caseBegin("real-table-unsupported-rows", "hooks/lib/test-language-registry.js");
test("the real table: one unsupported row per glob, in table order, after every entry row", () => {
  const dump = REG.toShellDump();
  assert.ok(REAL.unsupportedCodeLanguages.length > 0, "the real table lists unsupported languages");
  assert.deepStrictEqual(unsupported(dump), want(REAL.unsupportedCodeLanguages));
  const all = rows(dump);
  const firstUnsup = all.findIndex((l) => l.startsWith("unsupported\t"));
  const lastOther = all.map((l) => l.startsWith("unsupported\t")).lastIndexOf(false);
  assert.ok(firstUnsup > lastOther, `unsupported rows close the dump (first ${firstUnsup}, last other ${lastOther})`);
});
caseEnd();

caseBegin("fixture-table-unsupported-rows", "hooks/lib/test-language-registry.js");
test("a fixture table: its own list, with several globs per id, is dumped exactly", () => {
  const list = [{ id: "ruby", sourcePatterns: ["*.rb", "*.rake"] }, { id: "awk", sourcePatterns: ["*.awk"] }];
  const { reg } = fixture((t) => { t.unsupportedCodeLanguages = list; });
  assert.deepStrictEqual(unsupported(REG.toShellDump(reg)), want(list));
});
caseEnd();

caseBegin("empty-or-absent-list-no-rows", "hooks/lib/test-language-registry.js");
test("an empty list and an absent key dump no unsupported row and keep the other rows", () => {
  const base = rows(REG.toShellDump()).filter((l) => !l.startsWith("unsupported\t"));
  for (const [label, edit] of [["empty", (t) => { t.unsupportedCodeLanguages = []; }], ["absent", (t) => { delete t.unsupportedCodeLanguages; }]]) {
    const { reg } = fixture(edit);
    const dump = REG.toShellDump(reg);
    assert.deepStrictEqual(unsupported(dump), [], `${label}: no unsupported row`);
    assert.deepStrictEqual(rows(dump), base, `${label}: the rest of the dump is unchanged`);
  }
});
caseEnd();

caseBegin("columns-match-bash-reader", "hooks/lib/test-language-registry.js");
test("each row is 3 TAB fields the bash loader reads; the CLI's shell format is the same dump", () => {
  const list = [{ id: "ruby", sourcePatterns: ["*.rb", "*.rake"] }, { id: "lua", sourcePatterns: ["*.lua"] }];
  const { file, reg } = fixture((t) => { t.unsupportedCodeLanguages = list; });
  const dump = REG.toShellDump(reg);
  for (const l of unsupported(dump)) assert.strictEqual(l.split("\t").length, 3, `three fields: ${JSON.stringify(l)}`);
  assert.deepStrictEqual(bashReadB(dump), ["*.rb", "*.rake", "*.lua"], "b is the glob, in table order");
  const r = spawnSync(process.execPath, [CLI, "--format", "shell", "--file", file], { encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, `cli rc=${r.status} stderr=[${r.stderr}]`);
  assert.strictEqual(r.stdout, dump, "bin/test-language-registry --format shell prints toShellDump");
});
caseEnd();
