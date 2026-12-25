"use strict";
// Fixture of tests/bin/feature-2708-evidence-recheck.js (#2708): one real git repo, and per case a
// world() whose io.run / io.graphql answer gh, `git ls-remote`, `git worktree` and the bash helpers.
// Reads of the repo go to the real git; anything that would write is refused and logged in w.writes.
// Limit: the gh stub cannot evaluate --jq; such a call is answered with status 95.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const REPO = "octo/demo";
const NOW = Date.parse("2026-12-20T00:00:00Z");
const DONE_AT = "2026-11-02T00:00:00Z"; // merge, close and commit time of every piece of evidence
const MISSING = 404;
const LOST = "a".repeat(40); // a merge oid that names no object of the repo

function load(rel) {
  try {
    return require(path.join(ROOT, rel));
  } catch (e) {
    return assert.fail(`${rel} cannot be loaded: ${String(e.message).split("\n")[0]}`);
  }
}
function api(rel, name) {
  const mod = load(rel);
  assert.strictEqual(typeof mod[name], "function", `${rel} exports ${name}`);
  return mod[name];
}
const verifyResult = (...a) => api("bin/sweep-issues/verify-evidence.js", "verifyResult")(...a);
const loadHistory = (...a) => api("bin/sweep-issues/moved-paths.js", "loadHistory")(...a);

const answer = (status, stdout = "", stderr = "") => ({ status, stdout, stderr, error: undefined, signal: null });
const timedOut = () => ({
  status: null, stdout: "", stderr: "", signal: "SIGTERM", error: Object.assign(new Error("ETIMEDOUT"), { code: "ETIMEDOUT" }),
});
const badGateway = () => answer(1, "", "HTTP 502: Bad gateway");

const issue = (number, over = {}) => ({
  number, title: `issue ${number}`, body: `body ${number}`, state: "OPEN", labels: [], comments: [],
  createdAt: "2026-06-01T00:00:00Z", closedAt: null, parent: null, ...over,
});
const closed = (number) => issue(number, { state: "CLOSED", closedAt: DONE_AT });
const comment = (body, createdAt) => ({ author: "owner", body, createdAt });

// Commits of merged PRs whose sha GitHub no longer shares with main: [message, committer time in seconds].
const DONE = Date.parse(DONE_AT) / 1000;
const PR_COMMITS = [
  ["fix: one match (#61)", DONE], ["revert (#62) again", DONE], ["fix: number in the body\n\nsee (#63)", DONE],
  ["fix: twice (#64)", DONE], ["fix: twice, again (#64)", DONE], ["fix: earlier (#65)", DONE - 86400], ["fix: later (#65)", DONE],
  ["fix: at the epoch (#66)", 0], ["fix: a longer number (#1781)", DONE],
];
const prCommitStream = () => PR_COMMITS.map(([message, time]) => [
  "commit refs/heads/main", `author t <t@example.com> ${time + 3600} +0000`, `committer t <t@example.com> ${time} +0000`,
  `data ${Buffer.byteLength(message)}`, message, "",
].join("\n")).join("");

function makeRepo(tmp, gitInit) {
  const dir = path.join(tmp, "repo");
  const outside = path.join(tmp, "outside");
  for (const d of [dir, outside]) fs.mkdirSync(d);
  const gitWith = (input, ...args) => {
    const r = spawnSync("git", ["-C", dir, ...args], {
      encoding: "utf8", input,
      env: { ...process.env, GIT_AUTHOR_DATE: DONE_AT, GIT_COMMITTER_DATE: DONE_AT },
    });
    assert.strictEqual(r.status, 0, `fixture git ${args[0]}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const git = (...args) => gitWith("", ...args);
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const unique = (word) => Array.from({ length: 10 }, (_, i) => `# ${word} ${i}`).join("\n") + "\n";
  const TESTS = {
    "tests/bin/reported.sh": 'touch "$(dirname "$0")/../../ran.txt"\necho "PASS: a"\necho "  PASS: b"\n',
    "tests/bin/some-fail.sh": 'echo "PASS: a"\necho "FAIL: b"\n',
    "tests/bin/not-ok.sh": 'echo "PASS: a"\necho "not ok 2 - b"\n',
    "tests/bin/skips.sh": 'echo "PASS: a"\necho "SKIP: b"\n',
    "tests/bin/silent.sh": "exit 0\n",
    "tests/bin/mid-line.sh": 'echo "all done, PASS: 3"\n',
    "tests/bin/exit-one.sh": 'echo "PASS: a"\nexit 1\n',
    "tests/bin/slow.sh": 'echo "PASS: a"\nexec sleep 20\n',
    "tests/bin/unit.js": "process.stdout.write('PASS: a\\n');\n",
    "tests/bin/folder.sh/keep.txt": "x\n",
  };

  gitInit(dir);
  git("symbolic-ref", "HEAD", "refs/heads/main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.com"], ["core.autocrlf", "false"]]) git("config", k, v);
  git("remote", "add", "origin", `https://github.com/${REPO}.git`);
  gitWith(prCommitStream(), "fast-import", "--quiet");
  put("bin/app.sh", "one\ntwo\nthree\nfour\nfive\n");
  put("bin/old-name.sh", unique("alpha"));
  put("bin/removed.sh", unique("bravo"));
  for (const [rel, text] of Object.entries(TESTS)) put(rel, text);
  commit("start");
  put("bin/app.sh", "one\nTWO\nthree\nfour\nfive\n");
  const fix = commit("fix");
  git("mv", "bin/old-name.sh", "bin/new-name.sh");
  const move = commit("move");
  git("rm", "-q", "bin/removed.sh");
  const removal = commit("remove");
  const side = git("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "merged elsewhere (#23)");
  git("branch", "release", side);
  put("bin/untracked.sh", "one\ntwo\n");
  put("tests/bin/untracked.sh", 'echo "PASS: a"\n');
  fs.writeFileSync(path.join(outside, "out.sh"), 'echo "PASS: a"\n');
  fs.symlinkSync(outside, path.join(dir, "tests", "link"), "junction");
  return { dir, sha: { fix, move, removal, side, head: removal } };
}

function makeFixtures(tmp, gitInit) {
  const { dir, sha } = makeRepo(tmp, gitInit);
  const onMain = { ok: true, reason: "", head: sha.head, branch: "main" };
  const offMain = { ok: false, reason: "head-mismatch", head: "e".repeat(40), branch: "main" };
  const pr = (number, state, oid) => ({ number, state, mergedAt: oid ? DONE_AT : null, mergeCommit: oid ? { oid } : null });

  function world(over = {}) {
    const w = {
      issues: Object.fromEntries([issue(7), closed(41), issue(42), closed(43)].map((i) => [i.number, i])),
      prs: {
        21: pr(21, "MERGED", sha.fix), 22: pr(22, "OPEN"), 23: pr(23, "MERGED", sha.side), 24: pr(24, "CLOSED"),
        ...Object.fromEntries([61, 62, 63, 64, 65, 66, 178].map((n) => [n, pr(n, "MERGED", LOST)])),
      },
      openPrs: [], worktrees: `worktree ${dir}\nHEAD ${sha.head}\nbranch refs/heads/main\n`,
      children: 2, wip: answer(0, "none\n"), board: true, guard: 0, tests: {}, realEvidence: false,
      shallow: false, fail: {}, calls: [], writes: [], ...over,
    };
    const failed = (key) => {
      const how = w.fail[key];
      return how === "timeout" ? timedOut() : how === "empty" ? answer(0) : how ? badGateway() : null;
    };

    const ghIssue = (i) => answer(0, JSON.stringify({
      ...i, labels: i.labels.map((name) => ({ name })), url: `https://github.com/${REPO}/issues/${i.number}`,
      comments: i.comments.map((c) => ({ ...c, author: { login: c.author } })),
    }));
    const restIssue = (i) => ({
      number: i.number, title: i.title, body: i.body, state: i.state.toLowerCase(), labels: i.labels.map((name) => ({ name })),
      created_at: i.createdAt, closed_at: i.closedAt, comments: i.comments.length,
    });
    const restComments = (i) => i.comments.map((c) => ({ body: c.body, created_at: c.createdAt, user: { login: c.author } }));
    const restPr = (p) => ({
      number: p.number, state: p.state === "OPEN" ? "open" : "closed", merged: p.state === "MERGED",
      merged_at: p.mergedAt, merge_commit_sha: p.mergeCommit ? p.mergeCommit.oid : null,
    });

    function gh(args) {
      if (args.includes("--jq") || args.includes("-q")) return answer(95, "", "the gh stub cannot evaluate --jq");
      const words = args.filter((a) => !a.startsWith("-"));
      const [noun, verb] = words;
      if (noun === "pr" && verb === "list") return failed("pr-list") || answer(0, w.prListText || JSON.stringify(w.openPrs));
      if (noun === "pr" && verb === "view") {
        return failed(`pr:${words[2]}`) || (w.prs[words[2]] ? answer(0, JSON.stringify(w.prs[words[2]]))
          : answer(1, "", "GraphQL: Could not resolve to a PullRequest with the number of " + words[2]));
      }
      if (noun === "issue" && verb === "view") {
        return failed(`issue:${words[2]}`) || (w.issues[words[2]] ? ghIssue(w.issues[words[2]])
          : answer(1, "", "GraphQL: Could not resolve to an issue or pull request with the number of " + words[2]));
      }
      const m = /repos\/[^/]+\/[^/]+\/(issues|pulls)\/(\d+)(\/comments)?(?:\?.*)?$/.exec(args.find((a) => /repos\//.test(a)) || "");
      const written = args.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input)/.test(a)) && !args.includes("GET");
      if (noun === "api" && m && !written) {
        const [, kind, n, comments] = m;
        const hit = (kind === "pulls" ? w.prs : w.issues)[n];
        const down = failed(`${kind === "pulls" ? "pr" : "issue"}:${n}`);
        if (down) return down;
        if (!hit) return answer(1, "", "gh: Not Found (HTTP 404)");
        const value = comments ? restComments(hit) : kind === "pulls" ? restPr(hit) : restIssue(hit);
        return answer(0, JSON.stringify(args.includes("--slurp") ? [value] : value));
      }
      w.writes.push(["gh", ...args]);
      return answer(96, "", `the gh stub refuses: ${args.join(" ")}`);
    }

    function git(args, opts) {
      const sub = args.slice(args[0] === "-C" ? 2 : 0);
      while (sub[0] === "-c") sub.splice(0, 2);
      // "pr-log" is the search for the commit of a PR; the other reads of the log never fail here.
      const down = failed(sub[0] === "log" && sub.some((a) => a.startsWith("--grep=")) ? "pr-log" : sub[0]);
      if (down) return down;
      if (sub[0] === "ls-remote") return answer(0, `ref: refs/heads/main\tHEAD\n${sha.head}\tHEAD\n`);
      if (sub[0] === "worktree") return answer(0, w.worktrees);
      if (sub.includes("--is-shallow-repository") && w.shallow) return answer(0, "true\n");
      if (/^(add|am|branch|checkout|cherry-pick|clean|commit|fetch|merge|mv|pull|push|rebase|reset|restore|rm|stash|switch|tag|update-ref)$/.test(sub[0])) {
        w.writes.push(["git", ...sub]);
        return answer(97, "", `the git stub refuses: ${sub[0]}`);
      }
      return spawnSync("git", args, { encoding: "utf8", cwd: opts.cwd, input: opts.input, maxBuffer: 1 << 26 });
    }

    function evidenceRun(args, opts) {
      if (w.realEvidence) return spawnSync("bash", args, { encoding: "utf8", cwd: opts.cwd, input: "", timeout: 60000 });
      const token = args[args.indexOf("--test") + 1];
      const result = w.tests[token] || (token.endsWith(".sh") ? "pass" : "refused");
      if (result === "timeout") return timedOut();
      const shown = result !== "refused" && args.includes("--dry-run") ? "dry-run" : result.split(" ")[0];
      const skip = result === "not-pass skip" ? 1 : 0;
      const fail = result === "not-pass" ? 1 : 0;
      const reject = shown === "refused" ? `EVIDENCE-REJECT: issue=- token=${token} reason=not-a-bash-test\n` : "";
      const exit = { pass: 0, "not-pass": fail }[shown];
      const line = `EVIDENCE-TEST: issue=- token=${token} result=${shown} exit=${exit === undefined ? "-" : exit} pass=1 fail=${fail} skip=${skip}\n`;
      return answer({ pass: 0, "dry-run": 0, "not-pass": 1, refused: 3 }[shown], reject + line);
    }

    function bash(args, opts) {
      const text = `${args.join(" ")} ${opts.input || ""}`;
      if (/run-evidence-test\.sh/.test(text)) return evidenceRun(args, opts);
      if (/parent-all-closed-check\.sh/.test(text)) return answer(w.children);
      if (/wip-state\.sh/.test(text)) return w.wip;
      if (/guard_post|close-actions|user-block-guard|scan-outbound/.test(text)) return answer(w.guard, "", w.guard ? "guard: refused" : "");
      if (/resolve[-_]project/.test(text)) return answer(w.board ? 0 : 1);
      w.writes.push(["bash", ...args]);
      return answer(97, "", `the bash stub does not know: ${args.join(" ")}`);
    }

    // The node a GraphQL query returns, a superset of the fields a reader may select.
    const node = (i, depth = 0) => ({
      __typename: "Issue", number: i.number, title: i.title, body: i.body, state: i.state, createdAt: i.createdAt, closedAt: i.closedAt,
      repository: { nameWithOwner: REPO }, labels: { nodes: i.labels.map((name) => ({ name })), pageInfo: { hasNextPage: false } },
      comments: {
        totalCount: i.comments.length, pageInfo: { hasNextPage: false, endCursor: null },
        nodes: i.comments.map((c) => ({ body: c.body, createdAt: c.createdAt, author: { login: c.author } })),
      },
      parent: i.parent && depth < 3 ? node(w.issues[i.parent], depth + 1) : null,
    });

    w.io = {
      now: () => NOW,
      newId: () => `id-${w.calls.length}`,
      run(cmd, args, opts = {}) {
        w.calls.push({ cmd, args: args.map(String), text: args.join(" ") });
        const handler = { gh, git, bash }[cmd];
        assert.ok(handler, `io.run is called with gh, git or bash only, got ${cmd}`);
        return handler(args.map(String), opts || {});
      },
      graphql(refs, spec) {
        w.calls.push({ cmd: "graphql", args: refs.map((r) => String(r.number)), text: refs.map((r) => `${r.repo}#${r.number}`).join(" ") });
        if (w.fail.graphql) return { ok: false, reason: "gh_exec_failed" };
        const keyOf = spec.keyOf || ((repo, n) => `${String(repo).toLowerCase()}#${n}`);
        const results = {};
        for (const r of refs) {
          const key = keyOf(r.repo, r.number);
          if (w.fail[`issue:${r.number}`]) results[key] = { ok: false, reason: "gh_exec_failed" };
          else results[key] = w.issues[r.number] ? spec.readNode(node(w.issues[r.number]), key) : { ok: false, reason: "issue_not_found" };
        }
        return { ok: true, results };
      },
    };
    w.ran = (re) => w.calls.filter((c) => c.cmd === "bash" && re.test(c.text)).length;
    return w;
  }

  let cached = null;
  const history = (w) => {
    if (w.shallow) return loadHistory({ repoRoot: dir }, w.io);
    cached = cached || loadHistory({ repoRoot: dir }, world().io);
    return cached;
  };

  const ev = (over = {}) => ({ prs: [], issues: [], commits: [], files: [], tests: [], body_quote: "", ...over });
  const APP = { path: "bin/app.sh", line: 2 };
  // One passing result per category, with the issue body that makes it pass.
  const CATEGORIES = {
    1: { operation: "completed", evidence: ev({ prs: [21], files: [APP] }), body: "it is broken" },
    2: { operation: "completed", evidence: ev({ tests: ["tests/bin/reported.sh"] }), body: "tests/bin/reported.sh fails" },
    3: { operation: "cancelled", evidence: ev({ commits: [sha.removal] }), body: "rework bin/removed.sh" },
    4: { operation: "migrated", evidence: ev({ issues: [42] }), body: "same as another", merge_into: { number: 42, overlap: "full", explanation: "item 1 covers it" } },
    5: { operation: "scope-reduce", evidence: ev({ prs: [21] }), body: "two parts", done: ["part one"], remaining: ["part two"] },
    6: { operation: "rewrite-paths", evidence: ev({ commits: [sha.move] }), body: "see bin/old-name.sh here" },
    7: { operation: "cancelled", evidence: ev({ body_quote: "this is a dummy issue" }), body: "this is a dummy issue" },
  };
  function resultOf(category, over = {}) {
    const { body, evidence, ...rest } = CATEGORIES[category];
    return {
      number: 7, verification_level: "deep", verdict: "candidate", category: String(category), confidence: "high", merge_into: null,
      reason: "checked", done: [], remaining: [], records: { a: "a", b: "b", c: "c", d: "d" }, ...rest, ...over,
      evidence: { ...evidence, ...(over.evidence || {}) },
    };
  }
  // verify(category, …) runs verifyResult on that category's passing result, changed by `over`.
  function verify(category, { over, w = world(), body, checkout = onMain, previousComments = [] } = {}) {
    w.issues[7].body = body === undefined ? CATEGORIES[category].body : body;
    const args = { repo: REPO, repoRoot: dir, checkout, issue: { ...w.issues[7] }, history: null, previousComments };
    api("bin/sweep-issues/verify-evidence.js", "verifyResult");
    args.history = history(w);
    return verifyResult(resultOf(category, over), args, w.io);
  }
  return { dir, sha, tmp, onMain, offMain, world, verify, resultOf, CATEGORIES, ev, APP };
}

module.exports = { ROOT, REPO, NOW, DONE_AT, MISSING, load, api, answer, issue, closed, comment, makeFixtures };
