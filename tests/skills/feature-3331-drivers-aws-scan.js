"use strict";
// Tests: bin/aws-scan, bin/lib/aws-scan
// Tags: TL2, scope:issue-specific, issue-3331, aws-scan, read-only, privacy
// #3331: one call of `bin/aws-scan <verb>` does a whole scan: it saves JSON and a summary under AWS_STATE_DIR and
// prints only counts or ranks. Fixtures: ./feature-3331-drivers-aws-scan/. `aws` is a stub; no real AWS is reached.
// Rules checked on every run (read-only calls, no identifier on the screen or in a summary): checkAlways in world.js.
// TL3 gap (what this test does NOT catch): a scan of a real account; the stub's answers follow the documented forms.
// lang-check: ignore -- the Japanese alternative in the PREREQUISITES patterns matches a localized auth reason.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const A = require("./feature-3331-drivers-aws-scan/account");
const { run, counts, lines, callsOf, arg, cleanup, HOME } = require("./feature-3331-drivers-aws-scan/world");
const E = require("./feature-3331-drivers-aws-scan/expect");
const pages = require("./feature-3331-drivers-aws-scan/page-cases");

const { VERBS, APPS, RESOURCES, SEVERITIES, BILL, TOP5, MONEY, goodAnswers, ok, one, total, expectCounts, expectOnly, unknownSeen } = E;
const restore = isolate();
after(() => { cleanup(); restore(); });

caseBegin("each verb saves JSON and a summary and prints only its own result", "bin/aws-scan");
test("apps: counts per type on the screen, entry x backend x count in the summary, a region in each JSON entry", async () => {
  const r = ok(await run(["apps"], { answers: A.account() }));
  expectCounts(r.out, APPS);
  expectOnly(r, APPS.map(([l]) => l));
  E.expectTopology(r.md());
  const last = { "fn-": A.COUNTS.lambda, "alb-": A.COUNTS.alb, "rest-": A.COUNTS.rest, "http-": A.COUNTS.http, "cf-": A.COUNTS.cloudfront, "svc-1x": A.SERVICES[0] };
  for (const [stem, n] of Object.entries(last)) for (let i = 2; i <= n; i++) {
    const region = E.regionOf(r.json(), `fxname-${stem}${i}`, `fxname-${stem}${i === n ? 2 : i + 1}`);
    if (stem === "cf-") assert.ok(region, `no entry of its own with a region for ${stem}${i}`); // CloudFront is global
    else assert.strictEqual(region, A.REGION, `${stem}${i}`);
  }
});
test("cost: the five largest services in order, without amounts; the trend per service is in the summary only", async () => {
  const r = ok(await run(["cost"], { answers: A.billing(BILL) }));
  const at = TOP5.map(([name]) => r.out.indexOf(name));
  assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), r.show);
  for (const [name] of BILL.filter((b) => !TOP5.includes(b))) assert.ok(!r.out.includes(name), r.show);
  assert.doesNotMatch(r.out, /\b(up|down|flat)\b/i);
  for (const [name, , , trend] of TOP5) {
    const said = lines(r.md()).filter((l) => l.includes(name)).flatMap((l) => l.match(/\b(up|down|flat)\b/gi) || []);
    assert.deepStrictEqual([...new Set(said.map((s) => s.toLowerCase()))], [trend], `${name}:\n${r.md()}`);
  }
  for (const text of [r.out, r.err, r.md()]) assert.doesNotMatch(text, MONEY);
  assert.ok(JSON.stringify(r.json()).includes("8123.45"), "the raw amounts are not in the JSON");
});
test("resources: counts per type on the screen and in the summary, which also names the profile and the region", async () => {
  const r = ok(await run(["resources"], { answers: A.account() }));
  expectCounts(r.out, RESOURCES);
  expectOnly(r, RESOURCES.map(([l]) => l));
  expectCounts(r.md(), RESOURCES);
  for (const s of [A.PROFILE, A.REGION, "2026-03-20"]) assert.ok(r.md().includes(s), `${s} is not in the summary:\n${r.md()}`);
  assert.match(JSON.stringify(r.json()), A.IDENTIFIER, "the raw data is not in the JSON");
});
test("security: the four counts on the screen match the findings in the JSON and the summary, and critical stands out", async () => {
  const r = ok(await run(["security"], { answers: A.exposed() }));
  expectOnly(r, [...SEVERITIES, /unknown/]);
  const found = {};
  JSON.stringify(r.json(), (k, v) => { if (k === "severity" && typeof v === "string") found[v.toLowerCase()] = (found[v.toLowerCase()] || 0) + 1; return v; });
  for (const s of SEVERITIES) {
    assert.strictEqual(one(r.out, s), found[s.source] || 0, `${s}: ${r.show}`);
    assert.strictEqual(one(r.md(), s), found[s.source] || 0, `${s}: ${r.md()}`);
  }
  assert.ok(found.critical > 0, r.show);
  assert.ok(lines(r.md()).some((l) => /critical/i.test(l) && /\*\*|CRITICAL|[\u{1F534}\u26A0]/u.test(l)), `critical does not stand out:\n${r.md()}`);
  assert.ok(!unknownSeen(r.out), r.show);
});
caseEnd();

caseBegin("a recent result of the same day is reused", "bin/aws-scan");
const T = (hhmm, day = 20) => `2026-03-${day}T${hhmm}:00Z`;
// [label, time of the first run, time of the second, reused?, TZ, verbs]
const REUSE = [
  ["ten minutes later", T("12:00"), T("12:10"), true, "UTC", VERBS],
  ["just before 4 hours", T("12:00"), T("15:59"), true, "UTC", VERBS],
  ["just after 4 hours", T("12:00"), T("16:01"), false, "UTC", VERBS],
  ["2 hours later on the next day", T("23:00"), T("01:00", 21), false, "UTC", VERBS],
  ["a new local day in the same UTC day", T("14:00"), T("16:00"), true, "Asia/Tokyo", ["cost"]],
];
for (const [label, first, second, reused, tz, verbs] of REUSE) {
  test(`${label}: aws is ${reused ? "not called" : "called again"}`, () => Promise.all(verbs.map(async (verb) => {
    const answers = goodAnswers(verb);
    const a = ok(await run([verb], { answers, now: first, tz }));
    assert.ok(a.calls.length > 0, `${verb}: the first run did not call aws`);
    const saved = fs.readFileSync(a.file("json"), "utf8");
    const b = ok(await run([verb], { answers, now: second, tz, dir: a.dir }));
    assert.strictEqual(b.calls.length === 0, reused, `${verb}: ${b.calls.length} calls`);
    if (reused) assert.strictEqual(fs.readFileSync(a.file("json"), "utf8"), saved, verb);
    else b.json();
  })));
}
caseEnd();

caseBegin("cost queries two months in UTC", "bin/aws-scan");
test("no --region, the UTC date also where the local month is a new one, and December before January", async () => {
  const months = [
    ["2026-03-31T20:00:00Z", "2026-03-01", "2026-03-31", "2026-02-01"],
    ["2026-01-15T03:00:00Z", "2026-01-01", "2026-01-15", "2025-12-01"],
  ];
  for (const [now, start, end, prevStart] of months) {
    const r = ok(await run(["cost"], { answers: A.billing(BILL, { start, prevStart }), now, tz: "Asia/Tokyo" }));
    const asked = callsOf(r, "ce get-cost-and-usage");
    assert.deepStrictEqual(asked.map((c) => arg(c, "--time-period")).sort(), [`Start=${prevStart},End=${start}`, `Start=${start},End=${end}`]);
    for (const c of asked) assert.deepStrictEqual([c.flags["--region"], arg(c, "--profile")], [undefined, A.PROFILE]);
    r.json();
  }
});
caseEnd();

caseBegin("the scan repeats per resource", "bin/aws-scan");
const PER_USER = ["iam list-attached-user-policies", "iam list-access-keys"];
const PER_BUCKET = ["s3api get-bucket-acl", "s3api get-bucket-policy-status"];
const seen = (r, key, flag) => [...new Set(callsOf(r, key).map((c) => arg(c, flag).split("/").pop().replace(/:\d+$/, "")))].sort();
const upTo = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).sort();
test("no cluster: the ECS count is 0 and nothing is asked per cluster", async () => {
  for (const verb of ["apps", "resources"]) {
    const r = ok(await run([verb], { answers: A.account({ services: [] }) }));
    assert.deepStrictEqual([...new Set(counts(r.out, /ECS/))], [0], r.show);
    assert.deepStrictEqual(r.calls.filter((c) => c.key.startsWith("ecs ")).map((c) => c.key), ["ecs list-clusters"]);
  }
});
test("several clusters, one empty and one with 12 services: every cluster and every service is asked", async () => {
  const services = [3, 0, 12];
  for (const verb of ["apps", "resources"]) {
    const r = ok(await run([verb], { answers: A.account({ services }) }));
    assert.ok(counts(r.out, /ECS/).includes(15), r.show);
    assert.deepStrictEqual(seen(r, "ecs list-services", "--cluster"), upTo(3, A.cluster));
    const tasks = services.flatMap((n, c) => upTo(n, (s) => A.task(c + 1, s))).sort();
    if (verb === "apps") assert.deepStrictEqual(seen(r, "ecs describe-task-definition", "--task-definition"), tasks);
  }
});
test("no user and no bucket: no finding, and nothing is asked per user or per bucket", async () => {
  const r = ok(await run(["security"], { answers: A.account({ users: 0, buckets: 0 }) }));
  assert.strictEqual(total(r), 0, r.show);
  for (const key of [...PER_USER, ...PER_BUCKET]) assert.deepStrictEqual(callsOf(r, key), []);
});
test("several users and buckets: each is asked, and each instance counts while its category stays one line", async () => {
  const [single, double] = [1, 2].map((n) => {
    const a = A.account({ users: 4, buckets: 7 });
    for (let i = 0; i < n; i++) {
      a["iam list-attached-user-policies"].$map[A.user(4 - i)] = A.adminPolicy;
      a["s3api get-bucket-acl"].$map[A.bucket(7 - i)] = A.publicAcl;
    }
    return a;
  });
  const [r1, r2] = [ok(await run(["security"], { answers: single })), ok(await run(["security"], { answers: double }))];
  for (const key of PER_USER) assert.deepStrictEqual(seen(r2, key, "--user-name"), upTo(4, A.user));
  for (const key of PER_BUCKET) assert.deepStrictEqual(seen(r2, key, "--bucket"), upTo(7, A.bucket));
  assert.deepStrictEqual([total(r1), total(r2)], [2, 4]);
  const bullets = (r) => lines(r.md()).filter((l) => /^\s*[-*] /.test(l)).length;
  assert.deepStrictEqual([bullets(r1), bullets(r2)], [2, 2], r2.md());
});
caseEnd();

caseBegin("security tells a finding from a clean account", "bin/aws-scan");
test("a clean account has no finding and no unknown: a missing bucket policy and a public port 443 are fine", async () => {
  const r = ok(await run(["security"], { answers: A.account() }));
  assert.strictEqual(total(r), 0, r.show);
  assert.ok(!unknownSeen(r.out) && !unknownSeen(r.md()), `${r.show}\n${r.md()}`);
});
test("each weakness alone is a finding", () => Promise.all(A.DEFECTS.map(async ([label, change]) => {
  const answers = A.account();
  change(answers);
  const r = ok(await run(["security"], { answers }));
  assert.ok(total(r) >= 1, `${label}: ${r.show}`);
  assert.ok(!unknownSeen(r.out), `${label}: ${r.show}`);
})));
caseEnd();

caseBegin("calls stay read-only and in one region", "bin/aws-scan");
pages.boundedCalls();
caseEnd();

caseBegin("a list longer than one page", "bin/lib/aws-scan");
pages.longLists();
caseEnd();

caseBegin("a refused permission", "bin/aws-scan");
test("apps and resources record it and go on, also when one of two clusters is refused", async () => {
  const rows = [["apps", "lambda list-functions", APPS], ["apps", "elbv2 ", APPS], ["resources", "ec2 describe-instances", RESOURCES], ["resources", "iam list-roles", RESOURCES]];
  const lost = { "lambda list-functions": "Lambda", "elbv2 ": "ALB", "ec2 describe-instances": "EC2", "iam list-roles": "roles?" };
  await Promise.all(rows.map(async ([verb, key, want]) => {
    const r = ok(await run([verb], { answers: A.deny(A.account(), key) }));
    expectCounts(r.out, want.filter(([l]) => l.source !== lost[key]));
    assert.match(JSON.stringify(r.json()), /denied|unauthorized/i, `${key} is not recorded`);
    r.md();
  }));
  for (const verb of ["apps", "resources"]) {
    const answers = A.account();
    answers["ecs list-services"].$map[A.cluster(1)] = A.denied("ecs list-services");
    const r = ok(await run([verb], { answers }));
    assert.ok(counts(r.out, /ECS/).includes(A.SERVICES[1]), r.show);
    assert.match(JSON.stringify(r.json()), /denied/i);
  }
});
test("security reports unknown for each check it could not make, on the screen, in the summary and in the JSON", () => Promise.all([
  "iam get-account-summary", "iam list-users", "iam list-attached-user-policies", "iam list-access-keys", "s3api list-buckets",
  "s3api get-bucket-acl", "s3api get-bucket-policy-status", "ec2 describe-security-groups", "rds describe-db-instances",
  "cloudtrail ", "guardduty ", "configservice ", "securityhub ", ["iam list-virtual-mfa-devices", "iam list-mfa-devices"],
].map(async (keys) => {
  const r = ok(await run(["security"], { answers: A.deny(A.account(), ...[keys].flat()) }));
  for (const text of [r.out, r.md()]) assert.ok(unknownSeen(text), `${keys}:\n${text}`);
  assert.match(JSON.stringify(r.json()), /unknown/i, `${keys}`);
})));
test("one refused user hides neither the finding on another user nor the unknown", async () => {
  const answers = A.account();
  answers["iam list-attached-user-policies"].$map[A.user(1)] = A.denied("iam ");
  answers["iam list-attached-user-policies"].$map[A.user(3)] = A.adminPolicy;
  const r = ok(await run(["security"], { answers }));
  assert.ok(total(r) === 1 && unknownSeen(r.out), r.show);
});
caseEnd();

caseBegin("Cost Explorer is not usable", "bin/aws-scan");
test("cost is skipped with exit 0 and a reason, for a refusal, a disabled Cost Explorer and data not ready", () => Promise.all([
  A.denied("ce x"), { $error: { code: "AccessDeniedException", message: "User not enabled for cost explorer access" } },
  { $error: { code: "DataUnavailableException", message: "Data is not available. Please try to adjust the time period." } },
].map(async (failure) => {
  const r = ok(await run(["cost"], { answers: { ...A.billing(BILL), "ce get-cost-and-usage": failure } }));
  assert.ok(callsOf(r, "ce get-cost-and-usage").length > 0, "the permission was not checked");
  assert.match(r.out + r.err, /cost explorer|ce:GetCostAndUsage/i);
})));
test("an account without charges is no failure", async () => {
  const r = ok(await run(["cost"], { answers: A.billing([]) }));
  r.json();
  r.md();
});
caseEnd();

caseBegin("a missing prerequisite", "bin/aws-scan");
const PREREQUISITES = [
  ["aws is not installed", { noAws: true }, /\baws\b(?!-scan)/i],
  ["the token has expired", { all: { $error: { code: "ExpiredToken", message: A.secretText } } }, /credential|expired|log.?in|auth|認証/i],
  ["there are no credentials", { all: { $raw: "Unable to locate credentials. You can configure credentials by running \"aws configure\"." } }, /credential|expired|log.?in|auth|認証/i],
  ["AWS_STATE_DIR is not set", { env: { AWS_STATE_DIR: null } }, /AWS_STATE_DIR/],
];
for (const [label, fault, reason] of PREREQUISITES) {
  test(`${label}: every verb fails with the reason, and the next run is not mistaken for a repeat`, () => Promise.all(VERBS.map(async (verb) => {
    const answers = goodAnswers(verb);
    const r = await run([verb], { answers, ...fault });
    assert.ok(r.code !== 0 && r.code !== null, `${verb}: ${r.show}`);
    assert.match(r.out + r.err, reason, verb);
    assert.deepStrictEqual(fs.readdirSync(HOME), [], "something was written to HOME");
    const again = ok(await run([verb], { answers, dir: r.dir, now: T("12:10") }));
    assert.ok(again.calls.length > 0, verb);
  })));
}
caseEnd();

caseBegin("usage errors", "bin/aws-scan");
test("an unknown verb and no verb exit 2 before any call or file", async () => {
  for (const args of [["billing"], []]) {
    const r = await run(args, { answers: A.account() });
    assert.strictEqual(r.code, 2, r.show);
    assert.deepStrictEqual([r.calls.length, fs.readdirSync(r.dir)], [0, []]);
  }
});
caseEnd();

caseBegin("nothing private leaves the state files", "bin/aws-scan");
test("an aws error that names the account, an ARN, a resource and an amount stays off the screen", () => Promise.all(VERBS.flatMap((verb) => [
  { $error: { code: "InternalFailure", message: `${A.secretText} $8123.45` } }, { $raw: `${A.secretText} $8123.45` }, A.denied(`${verb} x`),
].map(async (failure) => {
  const answers = goodAnswers(verb);
  for (const k of Object.keys(answers)) if (!k.startsWith("sts ")) answers[k] = failure;
  const r = await run([verb], { answers });
  assert.ok(r.calls.length > 0 && r.out + r.err !== "", `${verb}: ${r.show}`);
  assert.doesNotMatch(r.out + r.err, MONEY, verb);
}))));
test("a secret in an origin header, a container or a function reaches neither a state file nor the screen", () => Promise.all([
  ["apps", ["0FEFEFED1", "fxname-image", "fxname-fn-1"]], ["resources", ["fxname-fn-1"]], // read from the answers with a secret
].map(async ([verb, names]) => {
  const r = ok(await run([verb], { answers: A.withSecrets(A.account()) }));
  const texts = { json: JSON.stringify(r.json()), md: r.md(), out: r.out, err: r.err };
  for (const name of names) assert.ok(texts.json.includes(name), `${verb}: ${name} is not in the JSON`);
  for (const [where, text] of Object.entries(texts)) assert.deepStrictEqual(A.SECRETS.filter((s) => text.includes(s)), [], `${verb} ${where}`);
})));
caseEnd();

caseBegin("a value with line breaks adds no line", "bin/aws-scan");
const withoutTime = (text) => text.replace(/\d\d:\d\d(:\d\d)?[.\d]*Z?/g, "<time>");
test("names and tags with line breaks and table marks change neither the screen nor the summary", () => Promise.all([
  ["apps", A.account], ["resources", A.account], ["security", A.exposed],
].map(async ([verb, make]) => {
  const [clean, r] = (await Promise.all([make(), A.poison(make())].map((answers) => run([verb], { answers })))).map(ok);
  assert.strictEqual(r.out, clean.out, verb);
  assert.strictEqual(withoutTime(r.md()), withoutTime(clean.md()), verb);
  r.json();
})));
test("a service name with line breaks still takes one line in the ranking and in the summary", async () => {
  const clean = ok(await run(["cost"], { answers: A.billing(BILL) }));
  const evil = BILL.map((b, i) => (i === 1 ? ["Example | Service\r\n9. Forged\u2028| Forged | up |", ...b.slice(1)] : b));
  const r = ok(await run(["cost"], { answers: A.billing(evil) }));
  const size = (text) => text.split(/\r\n|[\n\r\u2028]/).length;
  assert.deepStrictEqual([size(r.out), size(r.md())], [size(clean.out), size(clean.md())], `${r.show}\n${r.md()}`);
  r.json();
});
caseEnd();
