"use strict";
// Tests: bin/lib/review-groups/fallback-run.js
// Tags: TL1, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, security-code, pwsh-not-required
// #3373: the run file of a grouped fallback review, and the input and report path of each attempt.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
// The fixture isolates the state directory before the modules below are loaded.
const { TMP } = require("./feature-3373-fallback/fixture");
const { readRun, saveRun, readSentRecord, sha256, slashed, writeAttempt, printGroups } = require("../../bin/lib/review-groups/fallback-run");
const { sentPath, writeSent } = require("../../bin/lib/review-baseline/records");

const [A, B] = ["tests/a.sh", "tests/b.sh"];
const target = (file) => `- ${file} (8 lines, 80 bytes, added)`;

let seq = 0;
function newRun(format, more = {}) {
  seq += 1;
  const dir = slashed(path.join(TMP, `run${seq}`));
  fs.mkdirSync(dir, { recursive: true });
  return {
    run_id: "0123456789abcdef", session: `run-${process.pid}-${seq}`, format, round: 1, form: 1, dir, plans_dir: `${dir}/plans`,
    is_delta: false, oversize: [], concerns: [], was_dropped: [], current: [1],
    groups: [{ id: 1, files: [A], ids: [], attempts: [] }], ...more,
  };
}
const put = (run, name, text) => fs.writeFileSync(`${run.dir}/${name}`, text);
const draftOf = (run) => put(run, "draft.md", ["## Review targets", target(A), target(B), "## Deleted tests", "- tests/old.sh", ""].join("\n"));
const code = (expected, reason) => (e) => {
  assert.strictEqual(e.code, expected, e.message);
  assert.match(e.message, reason);
  return true;
};

caseBegin("only-a-run-file-is-read-as-a-run", "bin/lib/review-groups/fallback-run.js");
test("a saved run is read back", () => {
  const run = newRun("test-review");
  saveRun(run);
  assert.deepStrictEqual(readRun(`${run.dir}/run.json`), run);
});
for (const [label, text, reason] of [
  ["null", "null", /not a fallback run/],
  ["an array", "[]", /not a fallback run/],
  ["no run_id", '{"groups":[]}', /not a fallback run/],
  ["a run_id that is a number", '{"run_id":1,"groups":[]}', /not a fallback run/],
  ["groups that are no list", '{"run_id":"a","groups":{}}', /not a fallback run/],
  ["cut-off JSON", '{"run_id":"a","gro', /not a JSON file/],
]) {
  test(`${label} is refused`, () => {
    const run = newRun("test-review");
    put(run, "run.json", text);
    assert.throws(() => readRun(`${run.dir}/run.json`), code(2, reason));
  });
}
test("a run file that does not exist is refused", () => assert.throws(() => readRun(`${TMP}/none/run.json`), code(2, /cannot read/)));
caseEnd();

caseBegin("an-attempt-gets-its-own-input-and-report-path", "bin/lib/review-groups/fallback-run.js");
test("test-review: a second attempt is added beside the first, each with its own tests and concerns", () => {
  const concerns = [{ name: "C1", text: "[HIGH] tests/a.sh never fails", isOpen: true }, { name: "C2", text: "[LOW] tests/b.sh is long", isOpen: true }];
  const run = newRun("test-review", { form: 2, concerns, was_dropped: [B] });
  draftOf(run);
  const [group] = run.groups;
  writeAttempt(run, group, [A, B], ["C1", "C2"]);
  writeAttempt(run, group, [A], ["C1"]);
  assert.deepStrictEqual(group.attempts, [[1, [A, B], ["C1", "C2"]], [2, [A], ["C1"]]].map(([n, files, ids]) => ({
    input: `${run.dir}/input-g1-a${n}.md`, report: `${run.plans_dir}/${run.session}-test-review-fallback-g1-a${n}-${run.run_id}.md`, files, ids,
  })));
  const [first, second] = group.attempts.map((a) => fs.readFileSync(a.input, "utf8"));
  for (const text of [target(A), target(B), "- C1 [HIGH]", "- C2 [LOW]", `## First review in this round\n\n- ${B}`]) assert.ok(first.includes(text), text);
  for (const text of [target(A), "- C1 [HIGH]", "- tests/old.sh"]) assert.ok(second.includes(text), text);
  for (const text of [target(B), "C2", "First review in this round"]) assert.ok(!second.includes(text), text);
});
test("security-code: every file is listed and only the diff of the group is shown", () => {
  const run = newRun("security-code");
  put(run, "common.md", "the common part\n");
  put(run, "prior.txt", "");
  const files = [A, B].map((file, i) => ({ path: file, group: i + 1, chunk_file: `${run.dir}/chunk${i}` }));
  put(run, "chunk0", "+echo alpha\n");
  put(run, "chunk1", "+echo beta\n");
  put(run, "manifest.json", JSON.stringify({ files, groups: [] }));
  writeAttempt(run, run.groups[0], [A], []);
  const text = fs.readFileSync(run.groups[0].attempts[0].input, "utf8");
  for (const part of ["the common part", `- ${A} (this group)\n- ${B}\n`, "+echo alpha"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("+echo beta"));
});
test("an empty input is refused and adds no attempt", () => {
  const run = newRun("test-review");
  put(run, "draft.md", " \n\n");
  assert.throws(() => writeAttempt(run, run.groups[0], [], []), code(1, /input of group 1 is empty/));
  assert.deepStrictEqual(run.groups[0].attempts, []);
  assert.deepStrictEqual(fs.readdirSync(run.dir), ["draft.md"]);
});
caseEnd();

function printed(run) {
  const write = process.stdout.write;
  let out = "";
  process.stdout.write = (text) => { out += text; return true; };
  try {
    printGroups(run);
  } finally {
    process.stdout.write = write;
  }
  return out.split("\n");
}
caseBegin("the-groups-to-ask-are-printed", "bin/lib/review-groups/fallback-run.js");
for (const [format, reviewer] of [["test-review", "test-reviewer"], ["security-code", "security-scanner"]]) {
  test(`${format}: the last attempt of each current group, then NEXT: for ${reviewer}`, () => {
    const attempts = (id, count) => Array.from({ length: count }, (_, i) => ({ input: `in-${id}-${i + 1}`, report: `out-${id}-${i + 1}` }));
    const run = newRun(format, { form: 2, current: [1, 3], groups: [[1, 2], [2, 1], [3, 1]].map(([id, count]) => ({ id, attempts: attempts(id, count) })) });
    const lines = printed(run);
    assert.deepStrictEqual(lines.slice(0, 6), [
      "FALLBACK_GROUP=1", "FALLBACK_INPUT=in-1-2", "FALLBACK_GROUP_REPORT=out-1-2",
      "FALLBACK_GROUP=3", "FALLBACK_INPUT=in-3-1", "FALLBACK_GROUP_REPORT=out-3-1",
    ]);
    assert.strictEqual(lines.length, 8, "one NEXT: line and the final newline");
    assert.ok(lines[6].startsWith(`NEXT: have one ${reviewer} subagent`), lines[6]);
    assert.ok(lines[6].includes("FALLBACK_ROUND=2"), lines[6]);
    assert.ok(lines[6].endsWith(`bin/settle-fallback-review" --run "${run.dir}/run.json"`), lines[6]);
  });
}
caseEnd();

caseBegin("the-sent-version-must-be-the-one-of-the-brief", "bin/lib/review-groups/fallback-run.js");
function sentRun() {
  const run = newRun("test-review");
  writeSent(run.session, run.format, { entries: { [A]: "1".repeat(40) } });
  run.sent_sha256 = sha256(sentPath(run.session, run.format));
  return run;
}
test("the unchanged record is returned", () => assert.deepStrictEqual(readSentRecord(sentRun()).entries, { [A]: "1".repeat(40) }));
test("a record written again with another version is refused", () => {
  const run = sentRun();
  writeSent(run.session, run.format, { entries: { [A]: "2".repeat(40) } });
  assert.throws(() => readSentRecord(run), code(1, /changed after the brief/));
});
test("a record that is gone is refused", () => {
  const run = sentRun();
  fs.rmSync(sentPath(run.session, run.format));
  assert.throws(() => readSentRecord(run), code(1, /changed after the brief/));
});
caseEnd();
