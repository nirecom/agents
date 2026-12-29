"use strict";
// Cases of tests/hooks/feature-3193-merge-incoming-freshness{,-nothing-excluded}.js where one git call of the incoming
// decision fails (#3325). A failure read as "no" would move on to another version of main and exclude a path, so
// every single call is made to fail in turn, by a timeout and by exit 128, and nothing may be excluded.
const assert = require("node:assert");
const childProcess = require("node:child_process");
const path = require("node:path");

module.exports = function cases(h) {
  const { ROOT, TMP, test, world, incomingList, INCOMING, mergeMain, commitMerge } = h;
  const { recordReviewed, fastForward } = require("./judgments")(h);
  const lib = path.join(ROOT, "hooks", "lib", path.sep);
  // merge-state.js binds spawnSync when it loads, so the modules load again with the replacement in place.
  const isDetector = (file) => file.startsWith(`${lib}merge-state.js`) || file.startsWith(`${lib}merge-incoming`);
  function withSpawnSync(replacement, run) {
    const real = childProcess.spawnSync;
    const dropCache = () => Object.keys(require.cache).filter(isDetector).forEach((k) => delete require.cache[k]);
    dropCache();
    childProcess.spawnSync = (cmd, args, opts) => replacement(real, cmd, args, opts);
    try {
      return run(require(path.join(ROOT, "hooks", "lib", "merge-incoming.js")));
    } finally {
      childProcess.spawnSync = real;
      dropCache();
    }
  }
  const timedOut = () => ({ status: null, signal: "SIGTERM", stdout: Buffer.from(""), stderr: Buffer.from(""), error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) });
  const fatal = () => ({ status: 128, signal: null, stdout: Buffer.from(""), stderr: Buffer.from("fatal: fixture\n") });

  function everyGitCall() {
    for (const [label, bring] of [
      ["during a merge", (fx) => { fx.git("commit", "-q", "-m", "reviewed"); mergeMain(fx); }],
      ["after the merge commit", (fx) => { fx.git("commit", "-q", "-m", "reviewed"); mergeMain(fx); commitMerge(fx); }],
      ["after a fast-forward", fastForward],
    ]) {
      test(`whichever git call fails, nothing is excluded: ${label}`, () => {
        const fx = world(TMP);
        const rec = recordReviewed(fx);
        bring(fx);
        const detect = (mod) => incomingList(mod.detectIncomingSince(fx.repo, INCOMING, { sinceHead: rec.head }));
        const seen = new Map();
        const all = withSpawnSync((real, cmd, args, opts) => {
          const res = real(cmd, args, opts);
          seen.set(JSON.stringify(args), res);
          return res;
        }, detect);
        assert.deepStrictEqual(all, INCOMING, "control: every call answers");
        assert.ok(seen.size >= 5, `fixture: the calls are observed: ${[...seen.keys()].join("\n")}`);
        const excluded = [];
        for (const failing of seen.keys()) {
          for (const [how, result] of [["timeout", timedOut], ["exit 128", fatal]]) {
            const got = withSpawnSync((real, cmd, args, opts) => {
              const key = JSON.stringify(args);
              if (key === failing) return result();
              return seen.get(key) || real(cmd, args, opts);
            }, detect);
            if (got.length > 0) excluded.push(`${how} of ${failing}: ${got}`);
          }
        }
        assert.deepStrictEqual(excluded, []);
      });
    }
  }

  // An entry of an unknown operation needs its own rev-list; a failure read as "no commits" would lose the own one.
  function unknownOperationRange() {
    test("a failed listing of the commits an unknown operation brought in excludes nothing", () => {
      const own = "tests/own.sh";
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fastForward(fx);
      const from = fx.head();
      fx.change(own, "# own\n");
      const tree = fx.git("write-tree").stdout.trim();
      const to = fx.git("commit-tree", "-p", from, "-m", "own", tree).stdout.trim();
      fx.git("update-ref", "-m", "fixture: unknown operation", "HEAD", to);
      fx.git("push", "-q", "origin", "HEAD:main");
      const detect = (mod) => incomingList(mod.detectIncomingSince(fx.repo, [own, ...INCOMING], { sinceHead: rec.head }));
      assert.deepStrictEqual(withSpawnSync((real, ...call) => real(...call), detect), INCOMING, "control: only the own path stays in scope");
      for (const [how, result] of [["timeout", timedOut], ["exit 128", fatal]]) {
        let failed = 0;
        const got = withSpawnSync((real, cmd, args, opts) => {
          if (!args.includes("rev-list") || !args.includes(`${from}..${to}`)) return real(cmd, args, opts);
          failed += 1;
          return result();
        }, detect);
        assert.strictEqual(failed, 1, `fixture: the listing is asked for once and fails: ${how}`);
        assert.deepStrictEqual(got, [], how);
      }
    });
  }

  // Without origin/HEAD the default ref is searched for: "no such ref" (exit 1) moves on, a failure must not.
  function defaultRefSearch() {
    test("without origin/HEAD, a default ref candidate that is absent gives way to the next one, one that cannot be read does not", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fastForward(fx);
      fx.git("remote", "set-head", "origin", "-d");
      const saved = process.env.DEFAULT_BRANCHES;
      process.env.DEFAULT_BRANCHES = "absent,main";
      try {
        const detect = (mod) => mod.detectIncomingSince(fx.repo, INCOMING, { sinceHead: rec.head });
        for (const probe of ["symbolic-ref -q refs/remotes/origin/HEAD", "rev-parse --verify -q refs/remotes/origin/absent"]) {
          const isProbe = (args) => args.join(" ").endsWith(probe);
          const statuses = [];
          const found = withSpawnSync((real, cmd, args, opts) => {
            const res = real(cmd, args, opts);
            if (isProbe(args)) statuses.push(res.status);
            return res;
          }, detect);
          assert.deepStrictEqual(statuses, [1], `fixture: git answers "no" once to ${probe}`);
          assert.strictEqual(found.defaultRef, "refs/remotes/origin/main", "control: the next candidate is used");
          assert.deepStrictEqual(incomingList(found), INCOMING, "control: it excludes the paths");
          for (const [how, result] of [["timeout", timedOut], ["exit 128", fatal]]) {
            const got = withSpawnSync((real, cmd, args, opts) => (isProbe(args) ? result() : real(cmd, args, opts)), detect);
            assert.deepStrictEqual(incomingList(got), [], `${how} of ${probe}`);
          }
        }
      } finally {
        process.env.DEFAULT_BRANCHES = saved;
      }
    });
  }

  return { everyGitCall, unknownOperationRange, defaultRefSearch };
};
