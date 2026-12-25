"use strict";
// Private part of tests/bin/feature-1993-assemble-test-review-input-delta.js (Pattern A): #2929, the delta input
// (diff blocks against the reviewed version), exit 11, the over-limit records, the sent record, exit 23.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { H_TARGETS, H_DELETED, H_INVENTORY, git, write, repo, run, section, assertStopped, stateIo, appendEvents,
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
    const at = targets.indexOf("tests/a.sh");
    const bodyAt = targets.indexOf("echo BODY-A-V2");
    assert.ok(bodyAt > at, `the changed test's index body follows its path in Review targets (${at}, ${bodyAt})`);
    // #2929 Step 10: a delta target is the diff from the recorded blob to the index blob.
    assert.match(targets, /^-echo BODY-A-V1$/m, "the recorded line appears as a removed diff line");
    assert.match(targets, /^\+echo BODY-A-V2$/m, "the index line appears as an added diff line");
    for (const n of ["b", "c"]) {
      assert.ok(!targets.includes(`tests/${n}.sh`), `tests/${n}.sh is not a review target`);
      assert.ok(inventory.includes(`tests/${n}.sh`), `tests/${n}.sh is listed under Test inventory`);
    }
    assert.ok(!inventory.includes("tests/a.sh"), "the review target is not repeated in the inventory");
    assert.ok(!/BODY-/.test(inventory), "the inventory holds paths only, no body");
    assert.ok(!deleted.includes("tests/"), "nothing is listed under Deleted");
    assert.ok(!/BODY-[BC]/.test(r.text), "no inventory body anywhere in the file");
  });
};

exports.targetIsADiffBlock = () => {
  test("#2929: a one-line change deep in a long test carries the changed hunk, not the whole body", () => {
    const dir = repo();
    const sid = "f1993-atri-hunk";
    const lines = Array.from({ length: 80 }, (_, i) => `echo LINE-${String(i + 1).padStart(2, "0")}`);
    write(dir, "tests/long.sh", `${lines.join("\n")}\n`);
    git(dir, "add", "tests");
    recordReview(dir, sid);
    lines[79] = "echo LINE-80-CHANGED";
    write(dir, "tests/long.sh", `${lines.join("\n")}\n`);
    git(dir, "add", "tests/long.sh");
    const r = run(dir, {}, sid);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    const targets = section(r.text, H_TARGETS);
    const block = targets.match(/^(`{3,}|~{3,})diff\n([\s\S]*?)\n\1$/m);
    assert.ok(block, `the target is a fence labeled diff: ${targets}`);
    assert.match(block[2], /^\+echo LINE-80-CHANGED$/m, "the changed line is an added line inside it");
    assert.match(targets, /^-echo LINE-80$/m, "the recorded line is a removed diff line");
    assert.ok(!targets.includes("echo LINE-01"), "a line far from the hunk is not carried");
  });
};

exports.refWinsOverManifest = () => {
  test("#2929 Step 10: when the ref and the manifest disagree, the diff base is the ref's blob", () => {
    const dir = repo();
    const sid = "f1993-atri-refwins";
    const lines = Array.from({ length: 80 }, (_, i) => `echo LINE-${String(i + 1).padStart(2, "0")}`);
    const body = () => `${lines.join("\n")}\n`;
    write(dir, "tests/long.sh", body());
    git(dir, "add", "tests");
    recordReview(dir, sid); // the manifest holds version A
    lines[39] = "echo LINE-40-B";
    recordRef(dir, sid, "tests/long.sh", body()); // the ref holds version B
    lines[79] = "echo LINE-80-C";
    write(dir, "tests/long.sh", body());
    git(dir, "add", "tests/long.sh"); // the index holds version C
    const r = run(dir, {}, sid);
    assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
    const targets = section(r.text, H_TARGETS);
    assert.match(targets, /^\+echo LINE-80-C$/m, "the change since the ref's version is carried");
    assert.ok(!/^[-+]echo LINE-40/m.test(targets), `the A -> B change is not re-sent (the manifest is not the base): ${targets}`);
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
    const r = run(dir, { CODEX_REVIEW_MAX_PLAN_LINES: "5" }, sid);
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
    const blocked = run(dir, { CODEX_REVIEW_MAX_PLAN_LINES: "5" }, sid);
    assertStopped(blocked, 11);
    assert.match(blocked.res.stderr, /Dropped record not written/, `the failed write is named: ${blocked.res.stderr}`);
    fs.rmSync(dropped, { recursive: true, force: true });
    const writable = run(dir, { CODEX_REVIEW_MAX_PLAN_LINES: "5" }, sid);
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
