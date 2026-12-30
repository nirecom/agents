"use strict";
// Cases of tests/bin/feature-2944-pm-notify-pr.js: reading a PR ref and PR states from the forge.
const assert = require("node:assert");
const { test } = require("node:test");
const { P, G, forge } = require("./fixture");

const S = () => P.load("bin/lib/pm-notify/pr-state.js");
const L = () => P.load("bin/lib/forge-issue-links.js");
const MR = "https://gitlab.com/group/proj/-/merge_requests/7";

function parsePr() {
  for (const [value, repo, number] of [
    ["https://github.com/o/r/pull/12", "o/r", 12],
    ["https://github.com/o/r/pull/12/files", "o/r", 12],
    ["Own-er/re.po_x#3", "Own-er/re.po_x", 3],
  ]) {
    test(`parsePr reads ${value}`, () => { assert.deepStrictEqual(S().parsePr(value), { repo, number }); });
  }
  for (const [value, repo] of [[MR, "group/proj"], ["https://gitlab.example.com/a/b/c/-/merge_requests/7", "a/b/c"]]) {
    test(`parsePr reads ${value}`, () => {
      const got = S().parsePr(value);
      assert.deepStrictEqual([got.repo, got.number], [repo, 7]);
    });
  }
  for (const value of ["", "12", "#12", "o/r", "o/r#0", "o/r#1x", "https://github.com/o/r/issues/12", "https://github.com/o/r/pull/abc", "javascript:o/r#1"]) {
    test(`parsePr refuses ${JSON.stringify(value)} as a usage error`, () => {
      assert.throws(() => S().parsePr(value), (e) => e.code === 2 && (e.lines || []).includes("REASON=usage"));
    });
  }
}

function prStates() {
  const ref = (key) => ({ repo: key.split("#")[0], number: Number(key.split("#")[1]) });
  const read = (keys, opts) => S().prStatesOf(keys.map(ref), Object.assign({ deadlineAt: Date.now() + 15000 }, opts));
  test("prStatesOf answers each PR's state in one gh call, across repositories", () => {
    forge({ prs: { "o/r#1": "MERGED", "o/r#2": "OPEN", "x/y#3": "CLOSED" } });
    const before = G.calls();
    assert.deepStrictEqual(read(["o/r#1", "o/r#2", "x/y#3"]), { "o/r#1": "MERGED", "o/r#2": "OPEN", "x/y#3": "CLOSED" });
    assert.strictEqual(G.calls() - before, 1);
  });
  test("prStatesOf answers {ok:false, reason} for a PR that does not exist and still reads the others", () => {
    forge({ prs: { "o/r#1": "MERGED" } });
    const got = read(["o/r#1", "o/r#404"]);
    assert.strictEqual(got["o/r#1"], "MERGED");
    assert.strictEqual(got["o/r#404"].ok, false);
    assert.ok(got["o/r#404"].reason, JSON.stringify(got));
  });
  test("prStatesOf answers {ok:false, reason} for every PR when the read fails or the deadline is past", () => {
    forge({ prs: { "o/r#1": "FAIL", "o/r#2": "MERGED" } });
    for (const got of [read(["o/r#1", "o/r#2"]), read(["o/r#1", "o/r#2"], { deadlineAt: Date.now() - 1 })]) {
      for (const k of ["o/r#1", "o/r#2"]) assert.ok(got[k].ok === false && got[k].reason, JSON.stringify(got));
    }
  });
  test("prStatesOf runs gh through the injected spawnSync within the deadline", () => {
    const seen = [];
    const spawnSync = (cmd, args, o) => { seen.push(o.timeout); return { status: 1, stdout: "", stderr: "down" }; };
    const got = read(["o/r#1"], { deadlineAt: Date.now() + 3000, spawnSync });
    assert.strictEqual(got["o/r#1"].ok, false);
    assert.ok(seen.length === 1 && seen[0] > 0 && seen[0] <= 3000, JSON.stringify(seen));
  });
  test("a merge request of another forge is unreadable and is never looked up on GitHub under the same name", () => {
    forge({ prs: { "group/proj#7": "MERGED" } });
    const before = G.calls();
    const got = S().prStatesOf([S().parsePr(MR)], { deadlineAt: Date.now() + 15000 });
    assert.ok(got["group/proj#7"].ok === false && got["group/proj#7"].reason, JSON.stringify(got));
    assert.strictEqual(G.calls(), before);
    assert.strictEqual(read(["group/proj#7"])["group/proj#7"], "MERGED");
  });
}

const ref = (number) => ({ key: `o/r#${number}`, number, owner: "o", name: "r", repoKey: "o/r" });
function links() {
  test("without the new option buildQuery and batchedGraphql give the same query and result as before", () => {
    const query = 'query { r0: repository(owner: "o", name: "r") { i0: issue(number: 11) { number title } i1: issue(number: 12) { number title } } }';
    assert.deepStrictEqual(L().buildQuery([ref(11), ref(12)], "number title"), { query, slots: [{ key: "o/r#11", path: ["r0", "i0"] }, { key: "o/r#12", path: ["r0", "i1"] }] });
    const sent = [];
    const spawnSync = (cmd, args, o) => {
      sent.push(JSON.parse(o.input).query);
      return { status: 0, stdout: JSON.stringify({ data: { r0: { i0: { number: 11 }, i1: null } } }) };
    };
    const got = L().batchedGraphql([{ repo: "o/r", number: 11 }, { repo: "o/r", number: 12 }], { fields: "number title", readNode: (x) => ({ ok: true, n: x.number }) }, { spawnSync });
    assert.deepStrictEqual(sent, [query]);
    assert.deepStrictEqual(got, { ok: true, results: { "o/r#11": { ok: true, n: 11 }, "o/r#12": { ok: false, reason: "issue_not_found" } } });
  });
  test("with node: \"pullRequest\" batchedGraphql reads pull requests, not issues", () => {
    forge({ prs: { "o/r#5": "MERGED" } });
    const before = G.queries().length;
    const got = L().batchedGraphql([{ repo: "o/r", number: 5 }], { node: "pullRequest", fields: "number state", readNode: (x) => ({ ok: true, state: x.state }) });
    assert.deepStrictEqual(got, { ok: true, results: { "o/r#5": { ok: true, state: "MERGED" } } });
    const q = G.queries().slice(before).join("\n");
    assert.ok(/pullRequest\(number: 5\)/.test(q) && !/issue\(/.test(q), q);
  });
}

module.exports = { parsePr, prStates, links };
