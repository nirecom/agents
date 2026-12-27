"use strict";
// Tests: bin/lib/review-groups/plan.js, bin/lib/review-groups/chunks.sh, bin/lib/review-groups/chunk-list.js, bin/lib/review-groups/cli.js
// Tags: TL1, TL2, scope:common,issue-3337, codex, review, review-groups, real-git, test-lang-exception:e2e
// #3337 Step 11: the diff of each changed file is fixed as one chunk file, and the files are put into groups under
// a line limit and a file limit. The e2e tag stands for the case that hands the chunks of chunks.sh to plan.js.
// lang-check: ignore -- the non-ASCII path is the fixture under test.
// TL3 gap (what this test does NOT catch):
// - a wrong assignment ending in exit 3 and a working fallback; the review loop tests hold that case
// Closest-to-action mitigation: bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const { ROOT, SECRET, SECRET_BODY, FULL, makeWorld, sha, countLines } = require("./review-groups-plan/chunk-world");

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "review-groups-plan-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const PLAN = path.join(ROOT, "bin", "lib", "review-groups", "plan.js");
// Loaded inside each case, so a missing module fails every case by name.
const lib = () => require(PLAN);
const world = makeWorld(TMP);

let seq = 0;
// chunk(path, lines, mention) — an input row whose chunk has <lines> lines, the first one naming <mention>.
function chunk(rel, lines, mention = "nothing") {
  seq += 1;
  const file = path.join(TMP, `chunk-${seq}`);
  const body = `+see ${mention}\n${"+x\n".repeat(lines - 1)}`;
  fs.writeFileSync(file, body);
  return { path: rel, lines, chunk_file: file, sha256: sha(body), withheld: false, change: "modified" };
}
const hidden = (rel) => ({ path: rel, lines: 0, chunk_file: null, sha256: null, withheld: true, change: "modified" });
const plan = (files, maxLines) => lib().planGroups({ files, maxLines });
const shape = (got) => got.groups.map((g) => g.files.slice().sort());
const groupOf = (got, rel) => got.files.find((f) => f.path === rel).group;
const cli = (...args) => spawnSync(process.execPath, [PLAN, ...args], { encoding: "utf8", timeout: 30000 });
function cliPlan(chunks, maxLines) {
  seq += 1;
  const out = path.join(TMP, `plan-${seq}.json`);
  const r = cli("--chunks", chunks, "--max-lines", String(maxLines), "--out", out);
  return { rc: r.status, stderr: r.stderr, plan: r.status === 0 ? JSON.parse(fs.readFileSync(out, "utf8")) : null };
}
function listFile(files) {
  seq += 1;
  const file = path.join(TMP, `chunks-${seq}.json`);
  fs.writeFileSync(file, JSON.stringify({ files }));
  return file;
}

caseBegin("files-that-name-each-other-share-a-group", "bin/lib/review-groups/plan.js");
test("a file named in a chunk follows it, before the next file in path order", () => {
  const got = plan([chunk("docs/a.md", 10, "docs/z.md"), chunk("docs/m.md", 10), chunk("docs/z.md", 10)], 20);
  assert.deepStrictEqual(shape(got), [["docs/a.md", "docs/z.md"], ["docs/m.md"]]);
});
test("the files named by a file that was named itself do not follow", () => {
  const files = [chunk("docs/a.md", 10, "docs/z.md"), chunk("docs/m.md", 10), chunk("docs/y.md", 10), chunk("docs/z.md", 10, "docs/y.md")];
  assert.deepStrictEqual(shape(plan(files, 30)), [["docs/a.md", "docs/m.md", "docs/z.md"], ["docs/y.md"]]);
});
test("the same files in another order give the same groups", () => {
  const files = [chunk("d.md", 10, "b.md"), chunk("a.md", 10, "c.md"), chunk("c.md", 10), chunk("b.md", 10)];
  const first = plan(files, 20);
  assert.deepStrictEqual(shape(first), [["a.md", "c.md"], ["b.md", "d.md"]]);
  for (const other of [files, files.slice().reverse()]) assert.deepStrictEqual(plan(other, 20).groups, first.groups);
});
caseEnd();

caseBegin("limits-of-one-group", "bin/lib/review-groups/plan.js");
test("a group may be exactly full, one more line opens the next", () => {
  assert.deepStrictEqual(shape(plan([chunk("a.md", 10), chunk("b.md", 10)], 20)), [["a.md", "b.md"]]);
  assert.deepStrictEqual(shape(plan([chunk("a.md", 10), chunk("b.md", 11)], 20)), [["a.md"], ["b.md"]]);
});
test("90 files make one group, 91 make two", () => {
  assert.strictEqual(lib().MAX_FILES_PER_GROUP, 90);
  const many = Array.from({ length: 91 }, (_, i) => chunk(`f${String(i).padStart(2, "0")}.md`, 1));
  assert.deepStrictEqual(shape(plan(many.slice(0, 90), 1000)).map((g) => g.length), [90]);
  assert.deepStrictEqual(shape(plan(many, 1000)).map((g) => g.length), [90, 1]);
});
test("groups are numbered from 1 and carry the sum of their lines, and each file its group", () => {
  const got = plan([chunk("a.md", 7), chunk("b.md", 5), chunk("c.md", 12)], 12);
  assert.deepStrictEqual(got.groups.map((g) => [g.id, g.lines]), [[1, 12], [2, 12]]);
  assert.deepStrictEqual(got.files.map((f) => [f.path, f.group]).sort(), [["a.md", 1], ["b.md", 1], ["c.md", 2]]);
});
caseEnd();

caseBegin("a-file-over-the-limit-is-left-out", "bin/lib/review-groups/plan.js");
test("one file of exactly the limit is sent, one line more is oversize", () => {
  assert.deepStrictEqual(plan([chunk("a.md", 20)], 20).oversize, []);
  const got = plan([chunk("a.md", 21)], 20);
  assert.deepStrictEqual([got.oversize, groupOf(got, "a.md")], [["a.md"], null]);
});
test("the other files stay in the groups, the ones naming it too", () => {
  const got = plan([chunk("a.md", 10, "big.md"), chunk("big.md", 21), chunk("c.md", 10)], 20);
  assert.deepStrictEqual([got.oversize, shape(got)], [["big.md"], [["a.md", "c.md"]]]);
});
test("a withheld file is in no group and is not oversize", () => {
  const got = plan([chunk("a.md", 10), hidden(SECRET)], 20);
  assert.deepStrictEqual([got.oversize, shape(got), groupOf(got, SECRET)], [[], [["a.md"]], null]);
  const row = got.files.find((f) => f.path === SECRET);
  assert.deepStrictEqual([row.withheld, row.chunk_file, row.sha256, row.change], [true, null, null, "modified"]);
});
test("no changed file gives no assigned file", () => {
  const got = plan([], 20);
  assert.deepStrictEqual([got.files, got.oversize, shape(got).flat()], [[], [], []]);
});
caseEnd();

caseBegin("a-broken-assignment-is-refused", "bin/lib/review-groups/plan.js");
const INPUT = () => [chunk("a.md", 10), chunk("b.md", 11), chunk("big.md", 21), hidden(SECRET)];
test("the plan of the planner passes", () => {
  const files = INPUT();
  assert.doesNotThrow(() => lib().checkPlan(plan(files, 20), files));
});
for (const { name, spoil } of [
  { name: "a file in no group", spoil: (p) => { p.groups[0].files = []; p.files = p.files.filter((f) => f.path !== "a.md"); } },
  { name: "a file in two groups", spoil: (p) => { p.groups[1].files.push("a.md"); p.files.push({ ...p.files.find((f) => f.path === "a.md"), group: 2 }); } },
  { name: "a file twice in one group", spoil: (p) => { p.groups[0].files.push("a.md"); p.files.push({ ...p.files.find((f) => f.path === "a.md") }); } },
  { name: "a file in a group and in oversize", spoil: (p) => p.oversize.push("a.md") },
  { name: "an oversize file listed nowhere", spoil: (p) => { p.oversize = []; p.files = p.files.filter((f) => f.path !== "big.md"); } },
  { name: "a withheld file listed nowhere", spoil: (p) => { p.files = p.files.filter((f) => f.path !== SECRET); } },
]) {
  test(`${name}: checkPlan throws`, () => {
    const { checkPlan } = lib();
    const files = INPUT();
    const broken = structuredClone(plan(files, 20));
    spoil(broken);
    assert.throws(() => checkPlan(broken, files));
  });
}
caseEnd();

caseBegin("plan-command-line", "bin/lib/review-groups/plan.js");
test("the plan is written, and stderr names each path and the lines of groups and oversize files", () => {
  const got = cliPlan(listFile([chunk("a.md", 137), chunk("b.md", 141), chunk("big.md", 263)]), 200);
  assert.strictEqual(got.rc, 0, got.stderr);
  assert.deepStrictEqual([shape(got.plan), got.plan.oversize], [[["a.md"], ["b.md"]], ["big.md"]]);
  for (const word of ["a.md", "137", "b.md", "141", "big.md", "263"]) assert.ok(got.stderr.includes(word), `${word}: ${got.stderr}`);
});
test("a wrong argument or input exits 2", () => {
  const good = listFile([chunk("a.md", 1)]);
  const torn = path.join(TMP, "torn.json");
  fs.writeFileSync(torn, '{"files": [');
  const out = path.join(TMP, "unused.json");
  for (const [name, args] of [
    ["no argument", []],
    ["no --out", ["--chunks", good, "--max-lines", "10"]],
    ["a limit that is no number", ["--chunks", good, "--max-lines", "ten", "--out", out]],
    ["no such chunks file", ["--chunks", path.join(TMP, "none.json"), "--max-lines", "10", "--out", out]],
    ["chunks that are no JSON", ["--chunks", torn, "--max-lines", "10", "--out", out]],
  ]) assert.strictEqual(cli(...args).status, 2, name);
});
caseEnd();

caseBegin("chunks-of-a-code-review", "bin/lib/review-groups/chunks.sh");
test("each kind of change has one row and a chunk holding its diff, a rename as two paths", () => {
  const got = world.full();
  assert.deepStrictEqual(got.files.map((f) => f.path).sort(), [...Object.keys(FULL), SECRET].sort());
  for (const [rel, want] of Object.entries(FULL)) assert.ok(world.bodyOf(got, rel).includes(want), `${rel}: ${want}`);
});
test("path, line count and hash of each row belong to the chunk file", () => {
  for (const row of world.full().files.filter((f) => !f.withheld)) {
    assert.ok(path.isAbsolute(row.chunk_file), row.chunk_file);
    const bytes = fs.readFileSync(row.chunk_file);
    assert.deepStrictEqual([row.sha256, row.lines], [sha(bytes), countLines(bytes.toString("utf8"))], row.path);
  }
});
test("a credential-shaped path is withheld and its content is written nowhere", () => {
  const got = world.full();
  assert.deepStrictEqual(got.files.filter((f) => f.withheld).map((f) => f.path), [SECRET]);
  for (const entry of fs.readdirSync(got.work, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) assert.ok(!fs.readFileSync(path.join(entry.parentPath, entry.name)).includes(SECRET_BODY), entry.name);
  }
});
test("a delta holds only what changed since the recorded version", () => {
  const got = world.delta();
  assert.deepStrictEqual(got.files.map((f) => f.path), ["a.md"]);
  const body = world.bodyOf(got, "a.md");
  assert.match(body, /^\+round two$/m);
  assert.doesNotMatch(body, /^\+read docs\/new\.md$/m);
});
test("no change gives an empty list", () => {
  world.delta();
  world.git("add", "-A");
  const got = world.run("code", "main", world.git("write-tree"), world.git("rev-parse", "HEAD"));
  assert.deepStrictEqual([got.rc, got.files], [0, []], got.stderr);
});
test("a base that does not exist fails with a reason", () => {
  const got = world.run("code", "no-such-branch");
  assert.strictEqual(got.rc, 1);
  assert.match(got.stderr, /RG_ERR=\S/);
});
caseEnd();

caseBegin("chunks-of-a-test-review", "bin/lib/review-groups/chunks.sh");
test("the chunk shows the named blob against its base, not the worktree", () => {
  const got = world.index();
  assert.deepStrictEqual(got.files.map((f) => f.path).sort(), ["tests/new one.sh", "tests/old.sh"]);
  const old = world.bodyOf(got, "tests/old.sh");
  assert.match(old, /^-old v1$/m);
  assert.match(old, /^\+old v2$/m);
  const added = world.bodyOf(got, "tests/new one.sh");
  assert.match(added, /^\+new v2$/m);
  for (const body of [old, added]) assert.ok(!body.includes("worktree v3"), body);
});
test("a target with a new file mode only has a chunk that shows the mode", () => {
  world.index();
  world.git("update-index", "--chmod=+x", "same.md");
  const blob = world.git("rev-parse", ":same.md");
  const file = path.join(TMP, "mode-only.json");
  fs.writeFileSync(file, JSON.stringify([{ path: "same.md", base: blob, blob }]));
  const got = world.run("test", file.replace(/\\/g, "/"));
  assert.strictEqual(got.rc, 0, got.stderr);
  const body = world.bodyOf(got, "same.md");
  assert.ok(body.includes("same.md") && body.includes("100755"), body);
  assert.strictEqual(got.files[0].lines, countLines(body));
});
test("a blob that cannot be read fails with a reason", () => {
  const file = path.join(TMP, "missing-blob.json");
  fs.writeFileSync(file, JSON.stringify([{ path: "tests/a.sh", base: "-", blob: "1".repeat(40) }]));
  const got = world.run("test", file.replace(/\\/g, "/"));
  assert.strictEqual(got.rc, 1);
  assert.match(got.stderr, /RG_ERR=\S/);
});
caseEnd();

caseBegin("chunks-go-straight-into-a-plan", "bin/lib/review-groups/plan.js");
test("every changed file of the repo is in one group, the withheld one in none", () => {
  const got = cliPlan(world.full().list, 15000);
  assert.strictEqual(got.rc, 0, got.stderr);
  assert.deepStrictEqual([shape(got.plan), got.plan.oversize], [[Object.keys(FULL).sort()], []]);
  assert.strictEqual(groupOf(got.plan, SECRET), null);
});
caseEnd();
