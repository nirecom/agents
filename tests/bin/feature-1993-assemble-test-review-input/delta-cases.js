"use strict";
// Private part of tests/bin/feature-1993-assemble-test-review-input-delta.js (Pattern A): #2929, the delta input
// (the paths, and the reviewed version of each in the sent record), exit 11, the over-limit records, the sent record, exit 23.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { H_TARGETS, H_DELETED, H_INVENTORY, git, write, repo, run, runLimited, section, assertStopped, stateIo, appendEvents,
  seedState, recordReview, control, recordRef, writeMany } = require("./fixture");

exports.sectionsPlacePathsAndBodies = () => {
  test("a re-review with one changed test -> its path and body under Review targets, the others paths-only under Test inventory", () => {
    const dir = repo();
    const sid = "f1993-atri-delta";
    for (const n of ["a", "b", "c"]) write(dir, `tests/${n}.sh`, `echo BODY-${n.toUpperCase()}-V1\n`);
    git(dir, "add", "tests");
    recordReview(dir, sid);
    write(dir, "tests/a.sh", "echo BODY-A-V2\n");
    git(dir, "add", "tests/a.sh");
    const r = run(dir, {}, sid);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    assert.ok(/^SCOPE=delta$/m.test(r.res.stdout), `fixture: a delta re-review: ${r.res.stdout}`);
    const targets = section(r.text, H_TARGETS);
    const inventory = section(r.text, H_INVENTORY);
    const deleted = section(r.text, H_DELETED);
    assert.ok(targets.includes("tests/a.sh"), "the changed test is a review target");
    for (const n of ["b", "c"]) {
      assert.ok(!targets.includes(`tests/${n}.sh`), `tests/${n}.sh is not a review target`);
      assert.ok(inventory.includes(`tests/${n}.sh`), `tests/${n}.sh is listed under Test inventory`);
    }
    assert.ok(!inventory.includes("tests/a.sh"), "the review target is not repeated in the inventory");
    assert.ok(!deleted.includes("tests/"), "nothing is listed under Deleted");
    assert.ok(!/BODY-/.test(r.text), "no body and no diff anywhere in the file");
  });
};

const sentOf = (sid) => JSON.parse(fs.readFileSync(control(sid, "test-review-review-sent.json"), "utf8"));

// #3337: the diff of a target reaches the reviewer through read_review_diff; the input only lists the path, and
// the sent record holds the version the diff starts from.
exports.targetHasItsBase = () => {
  test("#3337: each delta target has its base in the sent record: the reviewed blob, or '-' for a new test", () => {
    const dir = repo();
    const sid = "f1993-atri-bases";
    write(dir, "tests/a.sh", "echo BASE-V1\n");
    git(dir, "add", "tests");
    const reviewed = git(dir, "rev-parse", ":tests/a.sh").trim();
    recordReview(dir, sid);
    write(dir, "tests/a.sh", "echo BASE-V2\n");
    write(dir, "tests/new.sh", "echo BASE-NEW\n");
    git(dir, "add", "tests");
    const r = run(dir, {}, sid);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    assert.match(r.res.stdout, /^SCOPE=delta$/m);
    assert.deepStrictEqual(sentOf(sid).bases, { "tests/a.sh": reviewed, "tests/new.sh": "-" });
    assert.deepStrictEqual(sentOf(sid).must_read.slice().sort(), ["tests/a.sh", "tests/new.sh"], "every readable target is to be read");
    assert.ok(!r.text.includes("BASE-"), "no body and no diff in the input");
  });
};

exports.refWinsOverManifest = () => {
  test("#2929 Step 10: when the ref and the manifest disagree, the base is the ref's blob", () => {
    const dir = repo();
    const sid = "f1993-atri-refwins";
    write(dir, "tests/a.sh", "echo A\n");
    git(dir, "add", "tests");
    recordReview(dir, sid); // the manifest holds version A
    recordRef(dir, sid, { "tests/a.sh": "echo B\n" }); // the ref holds version B
    write(dir, "tests/a.sh", "echo C\n");
    git(dir, "add", "tests/a.sh"); // the index holds version C
    const r = run(dir, {}, sid);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    const refBlob = git(dir, "rev-parse", `refs/agents-review/${sid}/test-review:tests/a.sh`).trim();
    assert.deepStrictEqual(sentOf(sid).bases, { "tests/a.sh": refBlob });
  });
};

exports.unreadableBaseBlob = () => {
  test("#2929: the recorded base blob is missing -> exit 11, no output, never a full fallback", () => {
    const dir = repo();
    const sid = "f1993-atri-ghost";
    for (const n of ["a", "b"]) write(dir, `tests/${n}.sh`, `echo GHOST-${n}\n`);
    git(dir, "add", "tests");
    const ghost = "0123456789abcdef0123456789abcdef01234567";
    recordReview(dir, sid, (files) => {
      for (const k of Object.keys(files)) if (k.replace(/\\/g, "/").endsWith("tests/a.sh")) files[k] = ghost;
      return files;
    });
    write(dir, "tests/a.sh", "echo GHOST-a changed\n");
    git(dir, "add", "tests/a.sh");
    const r = run(dir, {}, sid);
    assertStopped(r, 11);
  });
};

exports.overLimitRecords = () => {
  test("#2929: exit 21 records the over-limit:<scope> unreviewed marker and every target as Dropped", () => {
    const dir = repo();
    const sid = "f1993-atri-overlimit";
    seedState(sid);
    const paths = writeMany(dir);
    const r = runLimited(dir, 300, sid);
    assertStopped(r, 21);
    const marker = control(sid, "test-review-unreviewed.txt");
    assert.ok(fs.existsSync(marker), "the unreviewed marker is written");
    assert.strictEqual(fs.readFileSync(marker, "utf8").split(/\r?\n/)[0], "over-limit:full", "line 1 is over-limit:<scope>");
    const dropped = control(sid, "test-review-review-dropped.json");
    assert.ok(fs.existsSync(dropped), "the Dropped record is written");
    const rec = JSON.parse(fs.readFileSync(dropped, "utf8"));
    assert.deepStrictEqual(rec.paths, paths, "every target is Dropped");
    assert.ok(!rec.accepted_at, "not accepted yet");
  });
};

exports.unwritableDropped = () => {
  test("#2929: an over-limit input whose Dropped record cannot be written is exit 11, once writable exit 21", () => {
    const dir = repo();
    const sid = "f1993-atri-olwrite";
    seedState(sid);
    writeMany(dir);
    const dropped = control(sid, "test-review-review-dropped.json");
    fs.mkdirSync(path.join(dropped, "blocker"), { recursive: true }); // a directory where the record file goes
    const blocked = runLimited(dir, 300, sid);
    assertStopped(blocked, 11);
    assert.match(blocked.res.stderr, /Dropped record not written/, `the failed write is named: ${blocked.res.stderr}`);
    fs.rmSync(dropped, { recursive: true, force: true });
    const writable = runLimited(dir, 300, sid);
    assertStopped(writable, 21);
    assert.ok(fs.statSync(dropped).isFile(), "the Dropped record is written once the path is writable");
  });
};

exports.sentRecord = () => {
  test("#2929: the sent record lists each target at its index blob and a deleted test as '-'", () => {
    const dir = repo({ "tests/old.sh": "echo SENT-OLD\n" });
    const sid = "f1993-atri-sent";
    write(dir, "tests/a.sh", "echo SENT-STAGED\n");
    git(dir, "add", "tests/a.sh");
    git(dir, "rm", "-q", "tests/old.sh");
    const r = run(dir, {}, sid);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    const sent = JSON.parse(fs.readFileSync(control(sid, "test-review-review-sent.json"), "utf8"));
    assert.strictEqual(sent.entries["tests/a.sh"], git(dir, "rev-parse", ":tests/a.sh").trim(), `the index blob is sent: ${JSON.stringify(sent)}`);
    assert.strictEqual(sent.entries["tests/old.sh"], "-", `the deleted test is '-': ${JSON.stringify(sent)}`);
    assert.strictEqual(sent.base_tree, git(dir, "write-tree").trim(), "base_tree is the whole index");
    assert.deepStrictEqual(sent.must_read, ["tests/a.sh"], "a full: its target is to be read, the deleted test is not");
    assert.deepStrictEqual(sent.dropped, [], "the deleted test is not Dropped");
  });
};

exports.forwardsSelectFailure = () => {
  test("select-review-scope exit 4 (detail complete, plan file missing) -> exit 23 with its stderr", () => {
    const sid = "f1993-atri-select4";
    seedState(sid);
    const o = { origin: "session-inherit", provenance: "backfilled" };
    appendEvents(sid, [
      { kind: "plan_approval", step: "detail", source: "session-inherit", reason: "fixture", artifact_sha256: null,
        artifact_session_id: null, artifact_hash_status: "not-applicable", ...o },
      { kind: "step_status", step: "detail", status: "complete", ...o },
    ], o);
    assert.strictEqual(stateIo().readState(sid).steps.detail.status, "complete", "fixture: detail complete");
    const dir = repo();
    write(dir, "tests/a.sh", "echo a\n");
    git(dir, "add", "tests/a.sh");
    const r = run(dir, {}, sid);
    assertStopped(r, 23);
    assert.ok(r.res.stderr.includes("select-review-scope"), `select's stderr is forwarded: ${r.res.stderr}`);
  });
};
