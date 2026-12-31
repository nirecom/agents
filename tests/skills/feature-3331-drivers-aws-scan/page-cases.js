"use strict";
// How the calls of a scan are bounded, and lists longer than one page: cases of ../feature-3331-drivers-aws-scan.js
// (No case markers: the entry wraps each exported function in caseBegin/caseEnd).
const { test } = require("node:test");
const assert = require("node:assert");
const A = require("./account");
const { run, counts, lines, callsOf, arg } = require("./world");
const { ok, expectCounts, RESOURCES } = require("./expect");

// bound(call) -> [asked for one page?, the value of --max-items]
const bound = (c) => [Boolean(c.flags["--no-paginate"]), arg(c, "--max-items")];
const ONE_PAGE = [true, undefined];
const UP_TO_LIMIT = [false, "1000"];

function boundedCalls() {
  test("each call names the profile and the region, and resources asks for one page of a list that has no more", async () => {
    for (const verb of ["apps", "resources", "security"]) {
      const r = ok(await run([verb], { answers: A.account() }));
      const asked = r.calls.filter((c) => !c.flags["--version"] && !c.key.startsWith("sts "));
      assert.ok(asked.length > 0);
      for (const c of asked) {
        assert.deepStrictEqual([arg(c, "--profile"), arg(c, "--region")], [A.PROFILE, A.REGION], c.args.join(" "));
        if (verb === "resources") assert.deepStrictEqual(bound(c), ONE_PAGE, c.args.join(" "));
      }
    }
  });
}

const TOKEN = "fxname-token"; // matches IDENTIFIER: a token on the screen or in the summary fails the run
// [label, operation, list key, how its first page says that more exist, the count after a cut when it is not the list's own]
// Each service has its own name for the token; only IAM sends two marks, as the real one does.
const LONG = [
  [/VPCs?/, "ec2 describe-vpcs", "Vpcs", { NextToken: TOKEN }],
  [/users?/, "iam list-users", "Users", { IsTruncated: true, Marker: TOKEN }],
  [/Lambda/, "lambda list-functions", "Functions", { NextMarker: TOKEN }],
  [/RDS/, "rds describe-db-instances", "DBInstances", { Marker: TOKEN }],
  [/S3/, "s3api list-buckets", "Buckets", { ContinuationToken: TOKEN }],
  [/ECS/, "ecs list-clusters", "clusterArns", { nextToken: TOKEN }, A.SERVICES[0]],
];
const FIRST = 1;

// scanLong(row, cut): the first page holds FIRST items; asked with --max-items, all but `cut` come, with a token when cut.
async function scanLong([, operation, key, more, afterCut], cut) {
  const answers = A.account();
  const all = answers[operation][key];
  const page = (n, extra) => ({ [key]: all.slice(0, n), ...extra });
  answers[operation] = { $page: page(FIRST, more), $limited: page(all.length - cut, cut ? { NextToken: TOKEN } : {}) };
  const r = ok(await run(["resources"], { answers }));
  assert.deepStrictEqual(callsOf(r, operation).map(bound), [ONE_PAGE, UP_TO_LIMIT], `one page, then one bounded call: ${r.show}`);
  return { r, want: afterCut ?? all.length - cut };
}
const marked = (text) => lines(text).filter((l) => l.includes("(more exist)"));

function longLists() {
  for (const row of LONG) {
    const [label, operation] = row;
    test(`${operation}: the second call gets everything, so the full count stands without "(more exist)"`, async () => {
      const { r } = await scanLong(row, 0);
      for (const text of [r.out, r.md()]) {
        expectCounts(text, RESOURCES);
        assert.deepStrictEqual(marked(text), [], text);
      }
    });
    test(`${operation}: the second call is cut too, so only its count carries "(more exist)"`, async () => {
      const { r, want } = await scanLong(row, 1);
      for (const text of [r.out, r.md()]) {
        const got = marked(text);
        assert.strictEqual(got.length, 1, text);
        assert.deepStrictEqual(counts(got[0], label), [want], text);
      }
    });
  }
}

module.exports = { boundedCalls, longLists };
