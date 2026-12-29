"use strict";
// Cases of tests/hooks/feature-3193-merge-incoming-freshness-nothing-excluded.js where the origin of a path cannot
// be told, so nothing is excluded (#3325). Each asserts first that the same history excludes paths while it can be told.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function cases(h) {
  const { TMP, test, world, body, assertStale, mergeIncoming, incomingList, INCOMING, mergeMain, commitMerge } = h;
  const { assertOnlyDue, incoming, recordReviewed, fastForward } = require("./judgments")(h);
  const OWN = "tests/own.sh";
  const LATER = "tests/later.sh";
  const gitFile = (fx, rel) => path.join(fx.repo, ".git", rel);
  const reflogFile = (fx) => gitFile(fx, "logs/HEAD");
  const mergeAndCommit = (fx) => { fx.git("commit", "-q", "-m", "reviewed"); mergeMain(fx); commitMerge(fx); };
  const bases = (fx, a, b) => fx.git("merge-base", "--all", a, b).stdout.trim().split("\n").length;

  function noReflog() {
    test("without a HEAD reflog nothing is excluded, and the change is not missed", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      mergeAndCommit(fx);
      assert.deepStrictEqual(incoming(fx, rec), INCOMING, "control: the reflog is complete");
      fs.rmSync(reflogFile(fx));
      assert.deepStrictEqual(incoming(fx, rec), []);
      assertOnlyDue(fx, rec, { review: INCOMING }, "no reflog");
    });
  }

  function reflogGap() {
    test("a pushed own commit whose reflog entry expired stays in scope with every other path", () => {
      const fx = world(TMP);
      fx.git("checkout", "-q", "main");
      fastForward(fx);
      const rec = recordReviewed(fx);
      fx.change(OWN, body("own"));
      fx.git("commit", "-q", "-m", "own");
      fx.git("push", "-q", "origin", "main");
      fx.advanceMain(({ write }) => write("tests/incoming.sh", body("incoming again")));
      fastForward(fx);
      assert.deepStrictEqual(incoming(fx, rec, [OWN]), ["tests/incoming.sh"], "control: the reflog is complete");
      fx.git("reflog", "delete", "HEAD@{1}");
      const log = fs.readFileSync(reflogFile(fx), "utf8");
      assert.ok(!/\tcommit: own/.test(log) && /: Fast-forward\n$/.test(log), `fixture: only the entry of the own commit is gone\n${log}`);
      assert.ok(log.includes(` ${rec.head} `), "fixture: the entry of the recorded head is kept");
      assert.deepStrictEqual(incoming(fx, rec, [OWN]), []);
      assertOnlyDue(fx, rec, { review: [OWN, "tests/incoming.sh"] }, "reflog gap");
    });
  }

  function reflogWithoutRecordedHead() {
    test("a reflog expired after the record, so with no entry of the recorded head, excludes nothing", () => {
      for (const expired of [false, true]) {
        const fx = world(TMP);
        const rec = recordReviewed(fx);
        if (expired) fx.git("reflog", "expire", "--expire=all", "HEAD");
        fastForward(fx);
        const entries = fs.readFileSync(reflogFile(fx), "utf8").trim().split("\n");
        assert.strictEqual(entries.some((l) => l.split(" ")[1] === rec.head), !expired, `fixture: ${entries.join("\n")}`);
        assert.deepStrictEqual(incoming(fx, rec), expired ? [] : INCOMING, expired ? "expired" : "control: not expired");
      }
    });
  }

  // The last entry must name the current HEAD, and every line must be readable.
  function reflogNotUpToDate() {
    test("a reflog whose last entry is not HEAD, or with a line that cannot be read, excludes nothing", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      mergeAndCommit(fx);
      const log = fs.readFileSync(reflogFile(fx), "utf8");
      const cut = log.trimEnd().split("\n").slice(0, -1).join("\n") + "\n";
      assert.ok(cut.includes(` ${rec.head} `), "fixture: the entry of the recorded head is kept");
      for (const [label, text] of [["the last entry is missing", cut], ["a line is damaged", `${log}damaged\n`]]) {
        fs.writeFileSync(reflogFile(fx), log);
        assert.deepStrictEqual(incoming(fx, rec), INCOMING, `control before: ${label}`);
        fs.writeFileSync(reflogFile(fx), text);
        assert.deepStrictEqual(incoming(fx, rec), [], label);
      }
    });
  }

  function localDefaultRef() {
    for (const [label, bring] of [
      ["during a merge", (fx) => { fx.git("commit", "-q", "-m", "reviewed"); mergeMain(fx); }],
      ["after the merge commit", mergeAndCommit],
      ["after a fast-forward", fastForward],
    ]) {
      test(`a change known only to the local default branch is not excluded: ${label}`, () => {
        const fx = world(TMP);
        const rec = recordReviewed(fx);
        bring(fx);
        const since = () => mergeIncoming.detectIncomingSince(fx.repo, INCOMING, { sinceHead: rec.head });
        assert.deepStrictEqual(incomingList(since()), INCOMING, "control: origin/main holds the change");
        fx.git("branch", "-f", "main", "origin/main");
        fx.git("remote", "set-head", "origin", "-d");
        fx.git("update-ref", "-d", "refs/remotes/origin/main");
        assert.strictEqual(since().defaultRef, "refs/heads/main", "fixture: the default ref falls back to the local branch");
        assert.deepStrictEqual(incomingList(since()), []);
        assertStale(fx, rec, label);
      });
    }
  }

  function brokenMergeHead() {
    test("a MERGE_HEAD that names no commit of this repo, or cannot be read, excludes nothing", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      mergeAndCommit(fx);
      const file = gitFile(fx, "MERGE_HEAD");
      const missing = "d".repeat(40);
      assert.notStrictEqual(fx.tryGit("cat-file", "-e", missing).status, 0, "fixture: the object is missing");
      for (const [label, write] of [
        ["no oid", () => fs.writeFileSync(file, "not-an-oid\n")],
        ["empty", () => fs.writeFileSync(file, "")],
        ["the oid of a tree", () => fs.writeFileSync(file, fx.git("rev-parse", "HEAD^{tree}").stdout)],
        ["a directory", () => fs.mkdirSync(file)],
        ["the oid of a missing object", () => fs.writeFileSync(file, `${missing}\n`)],
      ]) {
        assert.deepStrictEqual(incoming(fx, rec), INCOMING, `control before: ${label}`);
        write();
        assert.deepStrictEqual(incoming(fx, rec), [], label);
        if (label === "no oid" || label === "the oid of a missing object") assertStale(fx, rec, label);
        fs.rmSync(file, { recursive: true });
      }
    });
  }

  // An octopus in progress is a readable state, not a failure: what HEAD already holds of main stays excluded.
  function octopusInProgress() {
    test("during an octopus merge the paths a fast-forward brought in stay excluded, the ones the merge brings do not", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fastForward(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      assert.deepStrictEqual(incoming(fx, rec), INCOMING, "control: before the merge");
      fx.git("checkout", "-q", "-b", "o1");
      fx.change("tests/o1.sh", body("o1"));
      fx.git("commit", "-q", "-m", "o1");
      fx.git("checkout", "-q", "feature");
      fx.advanceMain(({ write }) => write(LATER, body("later")));
      fx.git("merge", "-q", "--no-commit", "--no-ff", "o1", "origin/main");
      assert.strictEqual(fs.readFileSync(gitFile(fx, "MERGE_HEAD"), "utf8").trim().split("\n").length, 2, "fixture: two merge heads");
      assert.deepStrictEqual(incoming(fx, rec, ["tests/o1.sh", LATER]), INCOMING);
      assertOnlyDue(fx, rec, { review: ["tests/o1.sh", LATER] }, "during the octopus merge");
    });
  }

  // MERGE_HEAD outside main is an answer ("no", exit 1), not a failure, and it is not main's version either.
  function sideMergeAfterFastForward() {
    test("during a merge of a side branch the paths a fast-forward brought in stay excluded, the side branch's do not", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fastForward(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      fx.git("checkout", "-q", "-b", "side");
      fx.change("tests/side.sh", body("side"));
      fx.git("commit", "-q", "-m", "side");
      fx.git("checkout", "-q", "feature");
      assert.deepStrictEqual(incoming(fx, rec, ["tests/side.sh"]), INCOMING, "control: before the merge");
      fx.git("merge", "-q", "--no-commit", "--no-ff", "side");
      assert.strictEqual(fx.tryGit("merge-base", "--is-ancestor", "MERGE_HEAD", "origin/main").status, 1, "fixture: main does not hold MERGE_HEAD");
      assert.deepStrictEqual(incoming(fx, rec, ["tests/side.sh"]), INCOMING, "during the merge");
      assertOnlyDue(fx, rec, { review: ["tests/side.sh"] }, "during the merge");
    });
  }

  // Criss-cross: main merges the branch commit X while the branch merges main's Y, so X and Y are both merge bases.
  function severalMergeBases() {
    test("several merge bases, of HEAD and main or of the recorded head and main, exclude nothing", () => {
      const fx = world(TMP);
      const first = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      fx.git("push", "-q", "origin", "HEAD:refs/heads/side");
      mergeMain(fx);
      commitMerge(fx);
      assert.deepStrictEqual(incoming(fx, first), INCOMING, "control: one merge base");
      fx.advanceMain(({ git, write }) => {
        git("fetch", "-q", "origin", "side");
        git("merge", "-q", "--no-ff", "--no-edit", "FETCH_HEAD");
        write(LATER, body("later"));
      });
      assert.strictEqual(bases(fx, "HEAD", "origin/main"), 2, "fixture: HEAD and main have two merge bases");
      assert.strictEqual(bases(fx, first.head, "origin/main"), 1, "fixture: the recorded head and main have one");
      assert.deepStrictEqual(incoming(fx, first, [LATER]), [], "HEAD and main");
      assertOnlyDue(fx, first, { review: INCOMING }, "HEAD and main");

      fx.change("tests/b.sh", body("reviewed again"));
      const second = fx.record().rec;
      fx.git("commit", "-q", "-m", "reviewed again");
      assert.strictEqual(bases(fx, second.head, "origin/main"), 2, "fixture: the recorded head and main have two");
      mergeMain(fx);
      assert.deepStrictEqual(incoming(fx, first, [LATER]), [...INCOMING, LATER].sort(), "control: the older recorded head has one base");
      assert.deepStrictEqual(incoming(fx, second, [LATER]), [], "the recorded head and MERGE_HEAD");
      commitMerge(fx);
      assert.strictEqual(bases(fx, "HEAD", "origin/main"), 1, "fixture: HEAD and main are back to one");
      assert.deepStrictEqual(incoming(fx, second, [LATER]), [], "the recorded head and main");
      assertOnlyDue(fx, second, { review: [LATER] }, "the recorded head and main");
    });
  }

  function noRecordedHead() {
    test("a null or empty sinceHead (a record on an unborn branch) excludes nothing", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      mergeAndCommit(fx);
      assert.deepStrictEqual(incoming(fx, rec), INCOMING, "control: a recorded head");
      for (const head of [null, ""]) assert.deepStrictEqual(incoming(fx, { head }), [], JSON.stringify(head));
    });
  }

  return { noReflog, reflogGap, reflogWithoutRecordedHead, reflogNotUpToDate, localDefaultRef, brokenMergeHead, octopusInProgress, sideMergeAfterFastForward, severalMergeBases, noRecordedHead };
};
