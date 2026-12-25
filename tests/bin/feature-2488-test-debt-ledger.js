"use strict";
// Tests: bin/lib/test-debt-ledger.js, tests/test-debt-ledger.tsv
// Tags: TL1, tests, test-debt-ledger, node-test, scope:issue-specific
// #2488 commit 2: the test debt ledger's only parser and writer. parse/serialize round-trip the
// v1 text, serialize orders rows by (kind,node,path,case) and writes the header, parse/validate
// reject a missing header, absolute or ".." paths and unknown kinds or states, and pinsFor and the
// `pins <ledger> <node>` CLI give only the kind=xfail state=pinned rows of that node.
const { caseBegin, caseEnd } = require("../lib/harness");
const assert = require("node:assert");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MODULE = path.resolve(__dirname, "../../bin/lib/test-debt-ledger.js");
// Loaded per call so that a missing module fails each case, not the whole file at load time.
const ledger = () => require(MODULE);

const HEADER = "# test-debt-ledger v1";
// row(kind, node, path, case, state, flaky, value) — one v1 row (range baseline, no PRs, no group).
const row = (k, n, p, c, s, flaky = "0", value = "-") =>
  [k, n, p, c, s, "baseline", "-", "-", flaky, value].join("\t");
const text = (...rows) => [HEADER, ...rows].join("\n") + "\n";

// The rows of a valid ledger, in (kind,node,path,case) order.
const SORTED = [
  row("heavy", "local", "tests/bin/slow.sh", "(file)", "pinned", "0", "170"),
  row("long", "local", "tests/bin/big.sh", "(file)", "pinned", "0", "640"),
  row("xfail", "local", "tests/bin/a.sh", "(file)", "pinned"),
  row("xfail", "local", "tests/bin/a.sh", "case-one", "pinned"),
  row("xfail", "local", "tests/bin/b.sh", "(file)", "flaky", "2"),
  row("xfail", "worker-1", "tests/bin/a.sh", "(file)", "pinned"),
];

// verdict(fn) — "reject" when fn throws (other than a missing module) or returns false/null, a
// non-empty error list or an object saying it is not ok; "accept" otherwise. The shape of
// validate's result is left to the implementation; each shape above is read the same way.
function verdict(fn) {
  let r;
  try {
    r = fn();
  } catch (e) {
    if (e && e.code === "MODULE_NOT_FOUND") throw e;
    return "reject";
  }
  if (r === false || r === null) return "reject";
  // An array is an error list when its items are messages; an array of rows is a pass-through.
  const isError = (x) => typeof x === "string" || (x && typeof x === "object" && "message" in x && !("kind" in x));
  if (Array.isArray(r)) return r.some(isError) ? "reject" : "accept";
  if (r && typeof r === "object") {
    if (r.ok === false || r.valid === false) return "reject";
    if (Array.isArray(r.errors) && r.errors.length) return "reject";
  }
  return "accept";
}
// parseAndValidate(text) — the whole read path a consumer runs before trusting a ledger.
const parseAndValidate = (t) => () => {
  const m = ledger();
  const parsed = m.parse(t);
  const v = m.validate(parsed);
  return v === undefined ? true : v;
};

function tmpLedger(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tdl-"));
  const f = path.join(dir, "test-debt-ledger.tsv");
  fs.writeFileSync(f, body);
  return { dir, f };
}

caseBegin("parse-serialize-round-trip", "bin/lib/test-debt-ledger.js");
test("serialize(parse(t)) gives back a sorted v1 ledger byte for byte", () => {
  const m = ledger();
  const t = text(...SORTED);
  assert.strictEqual(m.serialize(m.parse(t)), t);
});
caseEnd();

caseBegin("serialize-orders-rows-by-key", "bin/lib/test-debt-ledger.js");
test("serialize writes the header and orders shuffled rows by (kind,node,path,case)", () => {
  const m = ledger();
  const shuffled = [SORTED[3], SORTED[5], SORTED[0], SORTED[4], SORTED[2], SORTED[1]];
  assert.strictEqual(m.serialize(m.parse(text(...shuffled))), text(...SORTED));
});
caseEnd();

caseBegin("header-only-ledger-has-no-rows", "bin/lib/test-debt-ledger.js");
test("a header-only ledger is accepted and serializes back to the header alone", () => {
  const m = ledger();
  assert.strictEqual(verdict(parseAndValidate(HEADER + "\n")), "accept");
  assert.strictEqual(m.serialize(m.parse(HEADER + "\n")), HEADER + "\n");
});
caseEnd();

const VALIDATE_TABLE = [
  ["accept", "every kind and both states", text(...SORTED)],
  ["reject", "missing header", SORTED.slice(2, 3).join("\n") + "\n"],
  ["reject", "absolute path", text(row("xfail", "local", "/abs/tests/bin/a.sh", "(file)", "pinned"))],
  ["reject", "windows absolute path", text(row("xfail", "local", "C:/repo/tests/bin/a.sh", "(file)", "pinned"))],
  ["reject", "path with ..", text(row("xfail", "local", "tests/../bin/a.sh", "(file)", "pinned"))],
  ["reject", "unknown kind", text(row("slow", "local", "tests/bin/a.sh", "(file)", "pinned"))],
  ["reject", "unknown state", text(row("xfail", "local", "tests/bin/a.sh", "(file)", "maybe"))],
  ["accept", "CRLF line ends", text(...SORTED).replace(/\n/g, "\r\n")],
  ["reject", "too few columns", text(row("xfail", "local", "tests/bin/a.sh", "(file)", "pinned").split("\t").slice(0, 9).join("\t"))],
  ["reject", "too many columns", text(`${row("xfail", "local", "tests/bin/a.sh", "(file)", "pinned")}\textra`)],
  ["reject", "an empty column", text(row("xfail", "", "tests/bin/a.sh", "(file)", "pinned"))],
  // Today's behaviour: validate checks neither key uniqueness nor that flaky is a number.
  ["accept", "a duplicate (kind,node,path,case) key", text(SORTED[2], SORTED[2])],
  ["accept", "a non-numeric flaky", text(row("xfail", "local", "tests/bin/b.sh", "(file)", "flaky", "often"))],
];
caseBegin("validate-table", "bin/lib/test-debt-ledger.js");
test("parse+validate accept a well-formed ledger and reject each malformed one", () => {
  for (const [want, label, t] of VALIDATE_TABLE) {
    assert.strictEqual(verdict(parseAndValidate(t)), want, label);
  }
});
caseEnd();

caseBegin("pins-for-node", "bin/lib/test-debt-ledger.js");
test("pinsFor gives only the kind=xfail state=pinned rows of the named node", () => {
  const m = ledger();
  const entries = m.parse(text(...SORTED));
  const got = (node) => m.pinsFor(entries, node).map((e) => `${e.path}\t${e.case}`).sort();
  assert.deepStrictEqual(got("local"), ["tests/bin/a.sh\t(file)", "tests/bin/a.sh\tcase-one"]);
  assert.deepStrictEqual(got("worker-1"), ["tests/bin/a.sh\t(file)"]);
  assert.deepStrictEqual(got("nobody"), []);
});
caseEnd();

caseBegin("cli-pins-prints-path-and-case", "bin/lib/test-debt-ledger.js");
test("`pins <ledger> <node>` prints path<TAB>case for that node's pinned xfail rows only", () => {
  assert.ok(fs.existsSync(MODULE), "bin/lib/test-debt-ledger.js exists");
  const { dir, f } = tmpLedger(text(...SORTED));
  try {
    const run = (node) => spawnSync(process.execPath, [MODULE, "pins", f, node], { encoding: "utf8", timeout: 120000 });
    const local = run("local");
    assert.strictEqual(local.status, 0, local.stderr);
    assert.deepStrictEqual(local.stdout.split(/\r?\n/).filter(Boolean).sort(),
      ["tests/bin/a.sh\t(file)", "tests/bin/a.sh\tcase-one"]);
    const other = run("nobody");
    assert.strictEqual(other.status, 0, other.stderr);
    assert.strictEqual(other.stdout.trim(), "");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
caseEnd();

const REPO = path.resolve(__dirname, "..", "..");
const COMMITTED = path.join(REPO, "tests", "test-debt-ledger.tsv");
const { rowViolations } = require("./feature-2488-test-debt-ledger/_declared-cases");

caseBegin("committed-ledger-is-valid-and-pins-real-cases", "tests/test-debt-ledger.tsv");
test("the committed tests/test-debt-ledger.tsv parses, validates, and serializes back unchanged", () => {
  const m = ledger();
  const t = fs.readFileSync(COMMITTED, "utf8");
  const entries = m.parse(t);
  const v = m.validate(entries);
  assert.deepStrictEqual(v.errors, [], "validate errors");
  assert.strictEqual(m.serialize(entries), t, "the committed ledger is in serialize's canonical form");
});
test("every committed row names an existing test file, and each case pin a case declared for it", () => {
  const bad = rowViolations(REPO, ledger().parse(fs.readFileSync(COMMITTED, "utf8")));
  assert.strictEqual(bad.length, 0, `${bad.length} row(s) of tests/test-debt-ledger.tsv to fix:\n${bad.join("\n")}`);
});
caseEnd();

const { UNIT_FILES, ROW_TABLE } = require("./feature-2488-test-debt-ledger/_row-table");
caseBegin("ledger-rows-name-real-files-and-cases", "tests/test-debt-ledger.tsv");
test("the row check accepts each way a case is declared, and lists every other row with what to do", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tdl-rows-"));
  try {
    for (const [rel, body] of Object.entries(UNIT_FILES)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
    }
    const entryOf = ([, , p, c, kind = "xfail"]) => ({ kind, node: "local", path: p, case: c });
    for (const r of ROW_TABLE) {
      assert.strictEqual(rowViolations(dir, [entryOf(r)]).length, r[0] === "accept" ? 0 : 1, `${r[0]} ${r[1]}`);
    }
    const all = rowViolations(dir, ROW_TABLE.map(entryOf));
    assert.strictEqual(all.length, ROW_TABLE.filter((r) => r[0] === "reject").length, "every bad row is listed");
    for (const line of all) assert.match(line, /remove the row, or correct its case name$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
caseEnd();

// caseError(c): null for an acceptable case column, an error string for a control char or an absolute path
// (drive-letter X:\ / X:/, or POSIX /seg/... at the start or after whitespace, a quote, =, ( or :).
// "http://example" is left out: whether "//" after ":" counts as a POSIX path is not fixed by the contract.
const CASE_TABLE = [
  ["reject", "drive-letter forward slash", "C:/Users/x/t"],
  ["reject", "drive-letter backslash, lower case", "c:\\data\\x"],
  ["reject", "POSIX home path", "/home/u/x"],
  ["reject", "POSIX tmp path", "/tmp/x"],
  ["reject", "POSIX path after whitespace", "run /tmp/x fails"],
  ["reject", "POSIX path after =\"", "path=\"/Users/a/b\""],
  ["reject", "POSIX path after (", "(/var/x)"],
  ["reject", "drive-letter k:/ at the start", "k:/private/y"],
  ["reject", "POSIX path after :", "see:/private/y"],
  ["reject", "ESC control char", "\x1b[31m"],
  ["reject", "NUL control char", "a\x00b"],
  ["reject", "DEL control char", "a\x7fb"],
  ["accept", "plain words", "plain case"],
  ["accept", "a relative a/b", "a/b relative"],
  ["accept", "the (file) pin", "(file)"],
  ["accept", "a ratio", "ratio 1/2"],
  ["accept", "a colon followed by a space", "name with: colon"],
];
caseBegin("case-error-table", "bin/lib/test-debt-ledger.js");
test("caseError rejects a control char or an absolute path in a case name and accepts the rest", () => {
  const m = ledger();
  assert.strictEqual(typeof m.caseError, "function", "test-debt-ledger exports caseError");
  for (const [want, label, c] of CASE_TABLE) {
    const r = m.caseError(c);
    if (want === "accept") assert.strictEqual(r, null, `${label}: ${JSON.stringify(c)} -> ${r}`);
    else assert.ok(typeof r === "string" && r.length > 0, `${label}: ${JSON.stringify(c)} -> ${r}`);
  }
});
caseEnd();

caseBegin("validate-rejects-bad-case-column", "bin/lib/test-debt-ledger.js");
test("validate fails an otherwise-valid row whose case is rejected by caseError, naming the row", () => {
  const m = ledger();
  const good = m.parse(text(row("xfail", "local", "tests/bin/a.sh", "(file)", "pinned")))[0];
  for (const [want, label, c] of CASE_TABLE) {
    const v = m.validate([Object.assign({}, good, { case: c })]);
    if (want === "accept") {
      assert.deepStrictEqual(v, { ok: true, errors: [] }, label);
      continue;
    }
    assert.strictEqual(v.ok, false, `${label}: ${JSON.stringify(c)} accepted`);
    assert.ok(v.errors.some((e) => /^row 1: /.test(e)), `${label}: ${JSON.stringify(v.errors)}`);
  }
});
caseEnd();
