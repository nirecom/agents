"use strict";
// Index, usage-error and entrypoint cases of tests/bin/feature-1452-md-contracts.js (#1452).
// Holds no case markers.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const { ROOT_REF } = require("./fixtures");

const GOOD = `run \`${ROOT_REF}/bin/tool\`\n`;
const BAD = `run \`${ROOT_REF}/bin/no-such-tool\`\n`;
const TABLE = "bin/check-md-contracts/required-literals.json";
const table = (rows) => JSON.stringify({ textSentinels: [], rows });
const ONLY = ["--only", "referenced-paths"];

function requiredLiterals(F) {
  const rows = [
    { id: "keeps", md: "rules/a.md", has: "KEEP-ME", src: "bin/src.js" },
    { id: "drops", md: ["rules/a.md"], lacks: "FORBIDDEN" },
  ];
  const files = { [TABLE]: table(rows), "rules/a.md": "KEEP-ME\n", "bin/src.js": "KEEP-ME\n" };
  const judge = (mutation) => {
    const d = F.repo({ ...files, ...mutation });
    return F.run(["--staged", "--only", "required-literals"], { cwd: d });
  };
  test("required-literals: rows come from the judged index and a satisfied table is clean", () => {
    const r = judge({});
    assert.deepStrictEqual([r.rc, r.out], [0, ""], r.err);
  });
  test("required-literals: each broken side of a row is reported", () => {
    const table_ = [
      [{ "rules/a.md": "gone\n" }, '[keeps] lacks "KEEP-ME"'],
      [{ "rules/a.md": "KEEP-ME FORBIDDEN\n" }, '[drops] contains "FORBIDDEN"'],
      [{ "bin/src.js": "renamed\n" }, '[keeps] source no longer has "KEEP-ME"'],
    ];
    for (const [mutation, expected] of table_) {
      const r = judge(mutation);
      assert.strictEqual(r.rc, 1, r.out + r.err);
      assert.ok(r.out.includes(expected), r.out);
    }
  });
  test("required-literals: a listed file or source that is missing is a violation, not a pass", () => {
    const d = F.repo({ [TABLE]: table(rows) });
    const r = F.run(["--staged", "--only", "required-literals"], { cwd: d });
    assert.strictEqual(r.rc, 1, r.out + r.err);
    assert.match(r.out, /file of .* is missing/);
    assert.match(r.out, /source of .* is missing/);
  });
  test("required-literals: a srcHas anchor is looked for in src instead of has", () => {
    const anchored = [{ id: "anchor", md: "rules/a.md", lacks: "FORBIDDEN", src: "bin/src.js", srcHas: "ANCHOR" }];
    const at = (src) => F.run(["--staged", "--only", "required-literals"], { cwd: F.repo({ [TABLE]: table(anchored), "rules/a.md": "x\n", "bin/src.js": src }) });
    const ok = at("ANCHOR\n");
    assert.deepStrictEqual([ok.rc, ok.out], [0, ""], ok.err);
    const r = at("renamed\n");
    assert.strictEqual(r.rc, 1, r.out + r.err);
    assert.ok(r.out.includes('bin/src.js: [anchor] source no longer has "ANCHOR"'), r.out);
  });
  test("required-literals: a row that breaks the table schema exits 2", () => {
    const md = "rules/a.md";
    const cases = [
      [{ rows: [], extra: 1 }, /unknown key extra/],
      [{ rows: [{ id: "a", md, has: "x", hsa: "y" }] }, /\(a\) has the unknown key hsa/],
      [{ rows: [{ md, has: "x" }] }, /rows\[0\] needs a string id/],
      [{ rows: [{ id: "a", has: "x" }] }, /needs md: a path or a non-empty list/],
      [{ rows: [{ id: "a", md: [], has: "x" }] }, /needs md: a path or a non-empty list/],
      [{ rows: [{ id: "a", md }] }, /has neither has nor lacks/],
      [{ rows: [{ id: "a", md, has: "" }] }, /has an empty has or lacks/],
      [{ rows: [{ id: "a", md, lacks: "q", srcHas: "z" }] }, /has srcHas without src/],
      [{ rows: [{ id: "a", md, lacks: "q", src: "bin/s.js" }] }, /has src but neither has nor srcHas/],
      [{ rows: [{ id: "a", md, has: 3 }] }, /has is not a string/],
      [{ rows: {} }, /rows is not an array/],
    ];
    for (const [t, expected] of cases) {
      const d = F.repo({ [TABLE]: JSON.stringify(t), [md]: "x\n" });
      const r = F.run(["--staged", "--only", "required-literals"], { cwd: d });
      assert.deepStrictEqual([r.rc, r.out], [2, ""], `${JSON.stringify(t)}: ${r.err}`);
      assert.match(r.err, expected);
    }
  });
}

function stagedIndex(F) {
  const files = { "rules/a.md": GOOD, "bin/tool": "x\n" };
  test("--staged: a violation only in the working tree passes, --root over the same tree fails", () => {
    const d = F.repo(files);
    F.write(d, { "rules/a.md": BAD });
    const staged = F.run(["--staged", ...ONLY], { cwd: d });
    assert.deepStrictEqual([staged.rc, staged.out], [0, ""], staged.err);
    assert.strictEqual(F.run(["--root", d, ...ONLY]).rc, 1);
  });
  test("--staged: a staged violation fails although the working tree is already fixed", () => {
    const d = F.repo({ ...files, "rules/a.md": BAD });
    F.write(d, { "rules/a.md": GOOD });
    const r = F.run(["--staged", ...ONLY], { cwd: d });
    assert.strictEqual(r.rc, 1, r.out + r.err);
    assert.match(r.out, /^referenced-paths: rules\/a\.md: /);
  });
  test("--staged: readStaged supplies the staged text the gate already holds", () => {
    const d = F.repo(files);
    const r = F.run(["--staged", ...ONLY], { cwd: d, readStaged: (rel) => (rel === "rules/a.md" ? Buffer.from(BAD) : null) });
    assert.strictEqual(r.rc, 1, r.out + r.err);
  });
  test("stagedPaths keeps only the violations of the listed files", () => {
    const d = F.repo({ ...files, "rules/a.md": BAD, "rules/b.md": BAD });
    const some = F.run(["--staged", ...ONLY], { cwd: d, stagedPaths: ["rules/b.md"] });
    assert.strictEqual(some.rc, 1, some.out + some.err);
    assert.ok(some.out.includes("rules/b.md") && !some.out.includes("rules/a.md"), some.out);
    assert.strictEqual(F.run(["--staged", ...ONLY], { cwd: d, stagedPaths: [] }).rc, 0);
  });
}

function exitTwo(F) {
  test("a usage error exits 2 and prints no verdict", () => {
    const root = F.tree({ "rules/a.md": GOOD, "bin/tool": "x\n" });
    const rows = [
      [["--only", "no-such-check"], /--only names no known check/],
      [["--only"], /--only needs a value/],
      [["--root", ""], /--root needs a value/],
      [["--bogus"], /unknown argument/],
      [["--staged", "--root", root], /exclude each other/],
      [["--root", path.join(root, "absent")], /not a directory/],
      [["--root", path.join(root, "bin", "tool")], /not a directory/],
    ];
    for (const [argv, expected] of rows) {
      const r = F.run(argv);
      assert.deepStrictEqual([r.rc, r.out], [2, ""], argv.join(" "));
      assert.match(r.err, expected);
    }
  });
  test("an empty tree or a missing or unreadable source is never clean", () => {
    const rows = [
      [{}, "referenced-paths", /no file to check/],
      [{ "rules/docs/glossary.md": "## Category\n" }, "glossary-categories", /cannot read hooks\/lib\/intent-glossary\.js/],
      [{ "agents/x.md": "x\n" }, "agent-tools", /cannot read agents\/plan-skip-judge\.md/],
      [{ "docs/architecture/claude-code/marker-bypass-contract.md": "## Honoring hooks\n", "settings.json": "{" }, "marker-table", /settings\.json is not valid JSON/],
      [{ "hooks/lib/intent-glossary.js": "syntax error(\n", "rules/docs/glossary.md": "x\n" }, "glossary-categories", /cannot load/],
    ];
    for (const [files, id, expected] of rows) {
      const r = F.run(["--root", F.tree(files), "--only", id]);
      assert.deepStrictEqual([r.rc, r.out], [2, ""], `${id}: ${r.err}`);
      assert.match(r.err, expected);
    }
  });
  test("--staged outside a git repository exits 2", () => {
    const r = F.run(["--staged"], { cwd: F.dir() });
    assert.strictEqual(r.rc, 2);
    assert.match(r.err, /needs a git repository/);
  });
}

function entrypoint(F) {
  test("the shell entrypoint carries exit codes 0, 1 and 2 and the report", () => {
    const root = F.tree({ "rules/a.md": GOOD, "bin/tool": "x\n" });
    const sh = (args) => spawnSync("bash", [path.join(F.REPO, "bin", "check-md-contracts.sh").replace(/\\/g, "/"), ...args], { encoding: "utf8", timeout: 60000 });
    const args = ["--root", root.replace(/\\/g, "/"), ...ONLY];
    const clean = sh(args);
    assert.deepStrictEqual([clean.status, clean.stdout], [0, ""], clean.stderr);
    F.write(root, { "rules/a.md": BAD });
    const bad = sh(args);
    assert.strictEqual(bad.status, 1, bad.stderr);
    assert.match(bad.stdout, /^referenced-paths: rules\/a\.md: /);
    assert.match(bad.stderr, /1 violation\(s\)/);
    assert.strictEqual(sh(["--only", "no-such-check"]).status, 2);
  });
}

module.exports = { requiredLiterals, stagedIndex, exitTwo, entrypoint };
