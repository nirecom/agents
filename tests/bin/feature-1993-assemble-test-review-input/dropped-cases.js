"use strict";
// Private part of tests/bin/feature-1993-assemble-test-review-input-delta.js (Pattern A): #2929 Step 19-3 / 19-5 /
// 19-6, a pending test-review Dropped. The manifest records the current index, so without the Dropped record
// every session here selects SCOPE=unchanged; the baseline ref holds the version the reviewer last saw.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const F = require("./fixture");

const DROPPED = "test-review-review-dropped.json";
const RECORDS = path.join(F.ROOT, "bin", "lib", "review-baseline", "records.js");
const droppedFile = (sid) => F.control(sid, DROPPED);
const readDropped = (sid) => JSON.parse(fs.readFileSync(droppedFile(sid), "utf8"));
const basesOf = (sid) => JSON.parse(fs.readFileSync(F.control(sid, "test-review-review-sent.json"), "utf8")).bases;
const blobOf = (body) => spawnSync("git", ["hash-object", "--stdin"], { input: body, encoding: "utf8" }).stdout.trim();
const V1 = (n) => `echo DROP-${n}-V1\n`;
const V2 = (n) => `echo DROP-${n}-V2\n`;

// scene(sid, seen, dropped) — tests/a.sh, b.sh and c.sh are staged at V2 and in the manifest; seen maps a name
// to the body the reviewer last saw; dropped lists the names a round could not send.
function scene(sid, seen, dropped) {
  const dir = F.repo();
  for (const n of ["a", "b", "c"]) F.write(dir, `tests/${n}.sh`, V2(n));
  F.git(dir, "add", "tests");
  F.recordReview(dir, sid);
  F.recordRef(dir, sid, Object.fromEntries(["a", "b", "c"].map((n) => [`tests/${n}.sh`, seen[n] || V2(n)])));
  if (dropped) require(RECORDS).writeDropped(sid, "test-review", { paths: dropped.map((n) => `tests/${n}.sh`), round: 1, scope: "delta" });
  return dir;
}

exports.droppedPathsAreSent = () => {
  test("an unchanged manifest with a Dropped path -> delta, dropped-pending, and the unsent diff is a target", () => {
    const sid = "f1993-drop-send";
    const r = F.run(scene(sid, { b: V1("b") }, ["b"]), {}, sid);
    F.assertWritten(r);
    assert.match(r.res.stdout, /^SCOPE=delta$/m);
    assert.match(r.res.stdout, /^REASON=dropped-pending$/m);
    assert.ok(r.text, "the input is written");
    const targets = F.section(r.text, F.H_TARGETS);
    assert.ok(targets.includes("tests/b.sh"), "the Dropped path is a target");
    assert.deepStrictEqual(basesOf(sid), { "tests/b.sh": blobOf(V1("b")) }, "its diff starts at the version the reviewer saw");
    assert.ok(!/tests\/[ac]\.sh/.test(targets), "only the Dropped path is a target");
  });
  test("the same session with no Dropped record stays unchanged: exit 0 and no input", () => {
    const sid = "f1993-drop-none";
    const r = F.run(scene(sid, {}, null), {}, sid);
    F.assertStopped(r, 0);
    assert.match(r.res.stdout, /^SCOPE=unchanged$/m);
  });
};

exports.unreadableRecord = () => {
  test("a torn Dropped record -> exit 11, no input, and the record is left for the recovery", () => {
    const sid = "f1993-drop-torn";
    const dir = scene(sid, { b: V1("b") }, ["b"]);
    fs.writeFileSync(droppedFile(sid), "{torn");
    F.assertStopped(F.run(dir, {}, sid), 11);
    assert.strictEqual(fs.readFileSync(droppedFile(sid), "utf8"), "{torn");
  });
};

exports.revertedIsCleared = () => {
  test("every Dropped path is back at the reviewed version -> the record is gone and the scope is unchanged", () => {
    const sid = "f1993-drop-back";
    const r = F.run(scene(sid, {}, ["a", "b"]), {}, sid);
    F.assertStopped(r, 0);
    assert.match(r.res.stdout, /^SCOPE=unchanged$/m);
    assert.ok(!fs.existsSync(droppedFile(sid)), "nothing is left to send, so the record is removed");
  });
  test("the only Dropped path is in neither index, ref nor manifest -> unchanged, exit 0, record removed", () => {
    const sid = "f1993-drop-gone";
    const r = F.run(scene(sid, {}, ["gone"]), {}, sid);
    F.assertStopped(r, 0);
    assert.match(r.res.stdout, /^SCOPE=unchanged$/m);
    assert.ok(!fs.existsSync(droppedFile(sid)), "nothing can be sent for it, so the record is removed");
  });
  test("one of two Dropped paths is still unsent -> a delta that sends it, and the record stays until it is sent", () => {
    const sid = "f1993-drop-half";
    const r = F.run(scene(sid, { b: V1("b") }, ["a", "b"]), {}, sid);
    F.assertWritten(r);
    assert.match(r.res.stdout, /^SCOPE=delta$/m);
    assert.ok(F.section(r.text, F.H_TARGETS).includes("tests/b.sh"));
    assert.ok(readDropped(sid).paths.includes("tests/b.sh"), "tests/b.sh is still Dropped");
  });
};

exports.overLimitFlag = () => {
  test("exit 21 flags the record over_limit; the next round that sends the input removes it", () => {
    const sid = "f1993-drop-over";
    const dir = F.repo();
    F.seedState(sid);
    F.writeMany(dir);
    F.assertStopped(F.runLimited(dir, 300, sid), 21);
    assert.strictEqual(readDropped(sid).over_limit, true);
    F.assertWritten(F.run(dir, {}, sid));
    // What the loop runs after a verdict.
    const rec = spawnSync(process.execPath, [path.join(F.ROOT, "bin", "review-baseline"), "record", "--from-sent",
      "--session", sid, "--format", "test-review", "--repo", dir, "--round", "1", "--scope", "full"], { cwd: dir, encoding: "utf8" });
    assert.strictEqual(rec.status, 0, `fixture: record ${rec.stderr}`);
    assert.strictEqual(require(RECORDS).readDropped(sid, "test-review").state, "none", "everything was sent");
  });
  test("a send that leaves other paths Dropped rewrites the record without over_limit", () => {
    const sid = "f1993-drop-over2";
    const dir = scene(sid, { b: V1("b") }, null);
    const R = require(RECORDS);
    R.writeDropped(sid, "test-review", { paths: ["tests/b.sh", "tests/gone.sh"], round: 1, scope: "delta", over_limit: true });
    assert.strictEqual(readDropped(sid).over_limit, true, "writeDropped keeps the flag");
    const oid = F.git(dir, "rev-parse", ":tests/b.sh").trim();
    R.settleDropped(sid, "test-review", { entries: { "tests/b.sh": oid }, dropped: [] }, { round: 2, scope: "delta" });
    const left = readDropped(sid);
    assert.deepStrictEqual(left.paths, ["tests/gone.sh"]);
    assert.ok(!left.over_limit, `the flag is gone: ${JSON.stringify(left)}`);
  });
};

// overLimitDeleted(sid, many, limit) — no baseline ref: tests/old.sh is deleted, the input stops over the limit,
// the user accepts (the manifest is recorded), and the next round must still send the deletion.
function overLimitDeleted(sid, many, limit) {
  const dir = F.repo({ "tests/old.sh": "echo OLD\n", "tests/keep.sh": "echo KEEP\n" });
  F.seedState(sid);
  const changed = many ? F.writeMany(dir) : [];
  F.git(dir, "rm", "-q", "tests/old.sh");
  F.assertStopped(F.runLimited(dir, limit, sid), 21);
  const d = require(RECORDS).readDropped(sid, "test-review");
  const paths = d.record ? d.record.paths : [];
  for (const p of changed) assert.ok(paths.includes(p), `changed ${p} is not in Dropped: ${JSON.stringify(paths)}`);
  assert.ok(paths.includes("tests/old.sh"), `deleted tests/old.sh is not in Dropped (state ${d.state}): ${JSON.stringify(paths)}`);
  assert.strictEqual(d.state, "pending");
  F.recordReview(dir, sid);
  const next = F.run(dir, {}, sid);
  F.assertWritten(next);
  assert.match(next.res.stdout, /^SCOPE=delta$/m);
  assert.ok(next.text, "the input is written");
  assert.match(F.section(next.text, F.H_DELETED), /tests\/old\.sh/, "the deletion reaches the next review");
}

exports.overLimitKeepsDeleted = () => {
  test("exit 21 with changed and deleted tests -> Dropped holds both, and the next round sends the deletion", () => {
    overLimitDeleted("f1993-drop-over-del", true, 300);
  });
  test("exit 21 with only a deleted test -> Dropped is pending, and the next round is a delta, not unchanged", () => {
    overLimitDeleted("f1993-drop-over-delonly", false, 20);
  });
};
