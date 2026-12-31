"use strict";
// Expected values and assertions of tests/skills/feature-3331-drivers-aws-scan.js (#3331). No case markers.
const assert = require("node:assert");
const A = require("./account");
const { counts, lines } = require("./world");

const VERBS = ["apps", "cost", "resources", "security"];
const C = A.COUNTS;
// [label of the type, its count in the default account]
const APPS = [[/ECS/, 4], [/Lambda/, C.lambda], [/ALB/, C.alb], [/REST/, C.rest], [/HTTP/, C.http], [/CloudFront/, C.cloudfront]];
const RESOURCES = [
  [/EC2/, C.ec2], [/ECS/, 4], [/Lambda/, C.lambda], [/S3/, C.buckets], [/EBS|volumes?/, C.ebs], [/RDS/, C.rds], [/VPCs?/, C.vpc],
  [/security.?groups?|\bSGs?\b/, C.sg], [/users?/, C.users], [/roles?/, C.roles], [/polic(?:y|ies)/, C.policies],
];
const SEVERITIES = [/critical/, /high/, /medium/, /low/];

// [service, this month, last month, trend]: 950.12 sorts above 8123.45 as text, and the last two are outside the top 5.
const BILL = [
  ["AWS Lambda", "950.12", "4100.55", "down"], ["Amazon Elastic Compute Cloud - Compute", "8123.45", "2045.67", "up"],
  ["Amazon Simple Storage Service", "77.31", "77.31", "flat"], ["Amazon Relational Database Service", "3456.78", "3456.78", "flat"],
  ["AmazonCloudWatch", "612.09", null, "up"], ["AWS Key Management Service", "3.27", "1.18", "up"], ["Amazon Route 53", "0.52", "0.52", "flat"],
];
const TOP5 = [1, 3, 0, 4, 2].map((i) => BILL[i]);
const MONEY = /[$€¥]|USD|8,?123|3,?456|\b950\b|\b612\b|\b77\b|4,?100|2,?045/;

const goodAnswers = (verb) => (verb === "cost" ? A.billing(BILL) : A.account());
const ok = (r) => { assert.strictEqual(r.code, 0, r.show); return r; };
function one(text, label) {
  const got = counts(text, label);
  assert.ok(got.length, `no count for ${label}:\n${text}`);
  return got[0];
}
const total = (r) => SEVERITIES.reduce((n, s) => n + one(r.out, s), 0);
function expectCounts(text, want) {
  for (const [label, n] of want) assert.ok(counts(text, label).includes(n), `${label} is not ${n}:\n${text}`);
}
// The screen holds nothing but the counts: a line with a number is a line of one of the types.
function expectOnly(r, labels) {
  for (const l of lines(r.out).filter((x) => /\d/.test(x))) assert.ok(labels.some((s) => new RegExp(s.source, "i").test(l)), `an extra line: ${l}`);
  for (const extra of [A.PROFILE, A.REGION, "running", "stopped"]) assert.ok(!r.out.includes(extra), `"${extra}" is on the screen:\n${r.out}`);
}
const unknownSeen = (text) => /unknown/i.test(text) && !/unknown[^0-9\n]*0\b/i.test(text);

// regionOf(node, name, sibling): the region of the innermost object that has one and holds this name but not its sibling's.
function regionOf(node, name, sibling) {
  if (node === null || typeof node !== "object") return null;
  for (const v of Object.values(node)) { const inner = regionOf(v, name, sibling); if (inner) return inner; }
  const text = JSON.stringify(node);
  return typeof node.region === "string" && text.includes(name) && !text.includes(sibling) ? node.region : null;
}

const kindOf = (kinds, text) => (kinds.find(([re]) => re.test(text)) || [])[1];
const ENTRY = [[/CloudFront/i, "CloudFront"], [/API|REST|HTTP/i, "API"], [/ALB|NLB|load.?balancer/i, "ALB"]];
const BACKEND = [[/ECS/i, "ECS"], [/Lambda/i, "Lambda"], [/API/i, "API"], [/ALB|NLB|load.?balancer/i, "ALB"]];
// CloudFront may name what it points at or the compute behind that; both say the same with this account.
const BEHIND = { ALB: "ECS", API: "Lambda" };
// expectTopology(md): the table `entry type | backend type | count` holds the pairs of the account and their counts.
// Only the ALB without a target may have a row (count 1) whose backend is no known type; an API may be left unresolved.
function expectTopology(md) {
  const rows = lines(md).filter((l) => /^\s*\|/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  const got = {}, unresolved = {};
  let apis = 0;
  for (const [entryText, backendText, count] of rows.filter((c) => c.length === 3 && /^\d+$/.test(c[2]))) {
    const entry = kindOf(ENTRY, entryText);
    let backend = kindOf(BACKEND, backendText);
    assert.ok(entry && backendText, `a row without a known entry or a backend: ${entryText} | ${backendText}\n${md}`);
    if (entry === "CloudFront") backend = BEHIND[backend] || backend;
    if (entry === "API") {
      assert.ok(!backend || backend === "Lambda", `no API has the backend ${backendText}:\n${md}`);
      apis += Number(count);
    } else if (backend) got[`${entry}>${backend}`] = (got[`${entry}>${backend}`] || 0) + Number(count);
    else unresolved[entry] = (unresolved[entry] || 0) + Number(count);
  }
  assert.deepStrictEqual(got, { ...got, ...A.LINKS }, md);
  assert.deepStrictEqual(Object.entries(got).filter(([k, n]) => n && !A.LINKS[k]), [], md);
  assert.strictEqual(apis, C.rest + C.http, md);
  assert.ok((unresolved.ALB || 0) <= 1 && !unresolved.CloudFront, md);
}

module.exports = { VERBS, APPS, RESOURCES, SEVERITIES, BILL, TOP5, MONEY, goodAnswers, ok, one, total, expectCounts, expectOnly, expectTopology, unknownSeen, regionOf };
