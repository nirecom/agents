"use strict";
// Tests: bin/lib/review-groups/reconcile.js, bin/lib/review-groups/merge.js, bin/lib/review-groups/merge-concerns.js
// Tags: TL2, scope:common,issue-3337, codex, review, review-groups, concern-ledger
// #3337 Step 14: reconcile.js tells which files of a group were read to the end, merge.js makes one report of the
// answers of all groups.
// lang-check: ignore -- the em dash is part of the scope line under test.
// TL3 gap (what this test does NOT catch):
// - the exits a FAILED or incomplete group leads to; the review loop tests hold those
// Closest-to-action mitigation: bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const verdictCases = require("./review-groups-merge/verdict-cases");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const LIB = path.join(__dirname, "..", "..", "bin", "lib", "review-groups");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "review-groups-merge-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
let seq = 0;
const newDir = () => { seq += 1; const dir = path.join(TMP, `case-${seq}`); fs.mkdirSync(dir); return dir; };
function put(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  return file;
}
// node exits 1 for a missing script too, which is also the code of a refused input.
function cli(script, args) {
  const r = spawnSync(process.execPath, [path.join(LIB, script), ...args], { encoding: "utf8", timeout: 30000 });
  assert.doesNotMatch(r.stderr, /Cannot find module/, `${script} is not there`);
  return r;
}
// manifestOf(dir, groups) — 10 lines per file, none in EMPTY; big.md is oversize and keys/id_rsa.txt withheld.
const EMPTY = "docs/empty.md";
const chunkOf = (rel) => (rel === EMPTY ? "" : `+${rel}\n`.repeat(10));
function manifestOf(dir, groups, format = "security-code") {
  const files = groups.flatMap((paths, i) => paths.map((rel) => ({
    path: rel, group: i + 1, lines: rel === EMPTY ? 0 : 10, chunk_file: put(dir, `chunk-${sha(rel).slice(0, 8)}`, chunkOf(rel)),
    sha256: sha(chunkOf(rel)), withheld: false,
  })));
  files.push({ path: "big.md", group: null, lines: 99, chunk_file: put(dir, "big", "+b\n".repeat(99)), sha256: sha("+b\n".repeat(99)), withheld: false });
  files.push({ path: "keys/id_rsa.txt", group: null, lines: 0, chunk_file: null, sha256: null, withheld: true, change: "modified" });
  return put(dir, "manifest.json", JSON.stringify({
    format, files, plan_files: [], groups: groups.map((paths, i) => ({ id: i + 1, files: paths, lines: paths.length * 10 })),
  }));
}

const [A, B, C] = ["docs/a.md", "docs/b.md", "docs/c.md"];
const part = (rel, from, to, hash = sha(`+${rel}\n`.repeat(10))) => ({ kind: "served-diff", path: rel, sha256: hash, from, to, total: 10 });
function reconcile(records, { answer = "## Concern Delta\n\n(none)\n", group = 1, rawLog, groups = [[A, B], [C]] } = {}) {
  const dir = newDir();
  const log = put(dir, "read.log", rawLog || records.map((r) => `${JSON.stringify(r)}\n`).join(""));
  const out = path.join(dir, "out.json");
  const r = cli("reconcile.js", ["--manifest", manifestOf(dir, groups), "--group", String(group),
    "--read-log", log, "--answer", put(dir, "answer.txt", answer), "--out", out]);
  return { rc: r.status, stderr: r.stderr, got: r.status === 0 ? JSON.parse(fs.readFileSync(out, "utf8")) : null };
}
const B_READ = part(B, 1, 10);

caseBegin("a-file-read-to-the-end-is-returned", "bin/lib/review-groups/reconcile.js");
for (const { name, records } of [
  { name: "one reply with all lines", records: [part(A, 1, 10)] },
  { name: "two parts", records: [part(A, 1, 5), part(A, 6, 10)] },
  { name: "parts in another order", records: [part(A, 6, 10), part(A, 1, 5)] },
  { name: "parts that overlap", records: [part(A, 1, 7), part(A, 4, 10)] },
  { name: "beside records of other kinds", records: [
    { kind: "served-plan", name: "outline", from: 1, to: 2, total: 2 }, { kind: "kind-of-tomorrow" }, { kind: "withheld-diff", path: "keys/id_rsa.txt" },
    { kind: "served", path: A, sha256: sha("x") }, part(A, 1, 10)] },
]) {
  test(`${name}: nothing is unserved`, () => {
    const { rc, got, stderr } = reconcile([...records, B_READ]);
    assert.strictEqual(rc, 0, stderr);
    assert.deepStrictEqual([got.returned.slice().sort(), got.unserved], [[A, B], []]);
  });
}
caseEnd();

caseBegin("a-file-not-read-to-the-end-is-unserved", "bin/lib/review-groups/reconcile.js");
for (const { name, records, answer } of [
  { name: "never asked for", records: [] },
  { name: "the end is missing", records: [part(A, 1, 9)] },
  { name: "the start is missing", records: [part(A, 2, 10)] },
  { name: "a line in the middle is missing", records: [part(A, 1, 4), part(A, 6, 10)] },
  { name: "another version was returned", records: [part(A, 1, 10, sha("other"))] },
  { name: "one part is of another version", records: [part(A, 1, 5), part(A, 6, 10, sha("other"))] },
  { name: "only read_file returned it", records: [{ kind: "served", path: A, sha256: sha("x") }] },
  { name: "declared UNREVIEWED", records: [part(A, 1, 10)], answer: `## Concern Delta\n\n(none)\n\nUNREVIEWED: ${A}\n` },
  { name: "declared UNREVIEWED with CRLF", records: [part(A, 1, 10)], answer: `UNREVIEWED: ${A}\r\n` },
]) {
  test(`${name}: that file is unserved, the other returned`, () => {
    const { rc, got, stderr } = reconcile([...records, B_READ], { answer });
    assert.strictEqual(rc, 0, stderr);
    assert.deepStrictEqual(got, { returned: [B], unserved: [A] });
  });
}
test("a group answers for its own files only", () => {
  assert.deepStrictEqual(reconcile([part(C, 1, 10)], { group: 2 }).got, { returned: [C], unserved: [] });
});
test("a diff without a line is returned once it was asked for, unserved otherwise", () => {
  const groups = [[A, EMPTY]];
  const asked = { kind: "served-diff", path: EMPTY, sha256: sha(""), from: 1, to: 0, total: 0 };
  assert.deepStrictEqual(reconcile([part(A, 1, 10), asked], { groups }).got, { returned: [A, EMPTY], unserved: [] });
  assert.deepStrictEqual(reconcile([part(A, 1, 10)], { groups }).got, { returned: [A], unserved: [EMPTY] });
});
test("a torn record cannot be reconciled, a missing argument is a usage error", () => {
  assert.strictEqual(reconcile([], { rawLog: `${JSON.stringify(part(A, 1, 10))}\n{"kind":"ser` }).rc, 1);
  assert.strictEqual(cli("reconcile.js", ["--group", "1"]).status, 2);
});
caseEnd();

// answersDir — per group <i>: <i>.txt holds the answer, <i>.json the output of reconcile.js.
function answersDir(dir, answers, reconciled) {
  const at = path.join(dir, "answers");
  fs.mkdirSync(at);
  answers.forEach((text, i) => { if (text !== null) put(at, `${i + 1}.txt`, text); });
  reconciled.forEach((r, i) => put(at, `${i + 1}.json`, JSON.stringify(r)));
  return at;
}
function merge(answers, { groups = [[A], [B], [C]].slice(0, answers.length), format = "security-code", unserved = [] } = {}) {
  const dir = newDir();
  const out = path.join(dir, "merged.md");
  const reconciled = groups.map((own) => ({ returned: own.filter((p) => !unserved.includes(p)), unserved: own.filter((p) => unserved.includes(p)) }));
  const r = cli("merge.js", ["--manifest", manifestOf(dir, groups, format), "--answers", answersDir(dir, answers, reconciled), "--format", format, "--out", out]);
  return { rc: r.status, stderr: r.stderr, text: r.status === 0 ? fs.readFileSync(out, "utf8") : "" };
}
function merged(answers, opts) {
  const got = merge(answers, opts);
  assert.strictEqual(got.rc, 0, got.stderr);
  return got.text;
}
const delta = (...rows) => `Findings.\n\n## Concern Delta\n\n${rows.join("\n") || "(none)"}\n`;
const rowsOf = (text) => text.split("\n").filter((l) => /^\[(HIGH|MEDIUM|LOW)\] /.test(l)).map((l) => {
  const [head, at, category, ...rest] = l.split("|").map((s) => s.trim());
  const [, severity, id] = /^\[(\w+)\]\s+(\S+)$/.exec(head);
  return { severity, id, at, category, text: rest.join("|") };
});
const keys = (text) => rowsOf(text).map((r) => `${r.severity} ${r.id} ${r.at} ${r.category}`).sort();
const count = (text, re) => (text.match(re) || []).length;

caseBegin("one-report-of-all-groups", "bin/lib/review-groups/merge.js");
test("there is one heading, whether the answers bring their own or not", () => {
  const own = (text) => `## Codex Review: PERFORMED\n\n${text}`;
  const row = (rel) => `[LOW] - | ${rel}#x | docs | text`;
  for (const wrap of [(t) => t, own]) {
    const text = merged([wrap(delta(row(A))), wrap(delta(row(B))), wrap(delta())]);
    assert.strictEqual(count(text, /^## Codex Review: /gm), 1, text);
    assert.deepStrictEqual(keys(text), [`LOW - ${A}#x docs`, `LOW - ${B}#x docs`]);
  }
});
test("two groups or more give the GROUPED line with the returned files, one group none", () => {
  const line = (text) => text.split("\n").filter((l) => l.includes("Scope: GROUPED"));
  assert.deepStrictEqual(line(merged([delta(), delta()], { groups: [[A, B], [C]], unserved: [B] })).length, 1);
  assert.match(merged([delta(), delta()], { groups: [[A, B], [C]] }), /^## Codex Review Scope: GROUPED — 2 groups, 3\/\d+ files$/m);
  assert.match(merged([delta(), delta()], { groups: [[A, B], [C]], unserved: [B] }), /^## Codex Review Scope: GROUPED — 2 groups, 2\/\d+ files$/m);
  assert.deepStrictEqual(line(merged([delta()])), []);
});
test("groups without a finding give (none)", () => {
  const text = merged([delta(), delta()]);
  assert.strictEqual(count(text, /^## Concern Delta$/gm), 1, text);
  assert.match(text, /^\(none\)$/m);
  assert.deepStrictEqual(rowsOf(text), []);
});
test("a HIGH line with fields missing is kept as written and (none) is not added", () => {
  const broken = `[HIGH] - | ${A} without an anchor`;
  for (const answers of [[delta(broken), delta()], [delta(), delta(broken)]]) {
    const lines = merged(answers).split("\n");
    assert.strictEqual(lines.filter((l) => l === broken).length, 1, lines.join("\n"));
    assert.ok(!lines.includes("(none)"), lines.join("\n"));
  }
});
test("a NOT-CONCERN line alone is kept beside (none)", () => {
  const note = "[NOT-CONCERN] the retry is intended";
  const lines = merged([delta(note), delta()]).split("\n");
  assert.deepStrictEqual(lines.filter((l) => l === note || l === "(none)"), [note, "(none)"], lines.join("\n"));
});
caseEnd();

caseBegin("the-same-concern-is-listed-once", "bin/lib/review-groups/merge.js");
for (const { name, first, second, id } of [
  { name: "the same ID", first: `[LOW] C1 | ${A}#x | docs | first text`, second: `[HIGH] C1 | ${A}#other | contract | second text`, id: "C1" },
  { name: "the same place and category", first: `[LOW] - | ${A}#x | docs | first text`, second: `[HIGH] - | ${A}#x | docs | second text`, id: "-" },
]) {
  test(`${name}: one row, the higher severity, the text of the first group and a note of the other`, () => {
    for (const [one, two, body] of [[first, second, "first text"], [second, first, "second text"]]) {
      const rows = rowsOf(merged([delta(one), delta(two)]));
      assert.deepStrictEqual(rows.map((r) => [r.severity, r.id]), [["HIGH", id]]);
      assert.ok(rows[0].text.includes(body) && rows[0].text.length > body.length, rows[0].text);
    }
  });
}
test("another anchor, category or path keeps both", () => {
  const base = `[LOW] - | ${A}#x | docs | text`;
  for (const other of [`[LOW] - | ${A}#y | docs | text`, `[LOW] - | ${A}#x | contract | text`, `[LOW] - | ${B}#x | docs | text`]) {
    assert.strictEqual(rowsOf(merged([delta(base), delta(other)])).length, 2, other);
  }
});
test("where one group lists two concerns at a place, another group's joins only the one with its text", () => {
  const row = (severity, text) => `[${severity}] - | ${A}#x | docs | ${text}`;
  const two = delta(row("LOW", "first defect"), row("LOW", "second defect"));
  const listed = (...answers) => rowsOf(merged(answers)).map((r) => `${r.severity} ${r.text.replace(/ \(also.*/, "")}`).sort();
  for (const { third, want } of [
    { third: "third defect", want: ["HIGH third defect", "LOW first defect", "LOW second defect"] },
    { third: "Second  defect", want: ["HIGH second defect", "LOW first defect"] },
  ]) {
    assert.deepStrictEqual(listed(two, delta(row("HIGH", third))), want);
  }
  assert.strictEqual(listed(delta(row("HIGH", "third defect")), two).length, 3, "the order of the groups does not matter");
});
caseEnd();

caseBegin("ids-of-earlier-rounds", "bin/lib/review-groups/merge.js");
test("an ID restated by a group that does not hold the file stays open", () => {
  assert.deepStrictEqual(keys(merged([delta(), delta(`[MEDIUM] C3 | ${A}#x | docs | still there`)])), [`MEDIUM C3 ${A}#x docs`]);
});
test("an ID on a file no group holds stays when the first group restates it", () => {
  const text = merged([delta("[MEDIUM] C4 | docs/unchanged.md#x | docs | still there"), delta()]);
  assert.deepStrictEqual(keys(text), ["MEDIUM C4 docs/unchanged.md#x docs"]);
});
test("a new concern gets no ID", () => {
  const text = merged([delta(`[LOW] C1 | ${A}#x | docs | old`), delta(`[LOW] - | ${B}#x | docs | new`)]);
  assert.deepStrictEqual(rowsOf(text).map((r) => r.id).sort(), ["-", "C1"]);
});
caseEnd();

caseBegin("the-verdict-of-a-test-review", "bin/lib/review-groups/merge.js");
verdictCases({ merge, merged, count });
caseEnd();

caseBegin("answers-that-cannot-be-merged", "bin/lib/review-groups/merge.js");
test("a group without an answer exits 1, a missing argument 2", () => {
  assert.strictEqual(merge([delta(), null], { groups: [[A], [B]] }).rc, 1);
  assert.strictEqual(cli("merge.js", ["--format", "security-code"]).status, 2);
});
test("a code review answer without a concern list exits 1 and names its group", () => {
  for (const answer of ["APPROVED\n", "The change could not be read.\n", "## Concern Delta\n\n"]) {
    const { rc, stderr } = merge([delta(), answer]);
    assert.deepStrictEqual([rc, /group 2 gave no concern list/.test(stderr)], [1, true], `${answer}: ${stderr}`);
  }
  assert.strictEqual(merge(["APPROVED\n"]).rc, 1, "one group is no exception");
});
test("a list without the heading is taken", () => {
  const row = `- [LOW] - | ${A}#x | docs | text`;
  assert.deepStrictEqual(keys(merged([`Findings.\n${row}\n`, "(none)\n"])), [`LOW - ${A}#x docs`]);
});
caseEnd();
