"use strict";
// `aws-scan resources` (#3331): the inventory of one region, counted per resource type.
const { safe, countText, tallyOf, countLines, table, failureLines } = require("./report");
const { listServices, withoutEnvironment } = require("./inventory");

function statesOf(instances) {
  const states = {};
  for (const i of instances) {
    const name = safe(i.State?.Name || "no state");
    states[name] = (states[name] || 0) + 1;
  }
  return Object.entries(states).sort().map(([name, n]) => `${n} ${name}`).join(", ");
}

// [label, operation, the items of its answer, arguments, note for the summary]
const EC2 = ["EC2 instances", "ec2 describe-instances", (d) => (d.Reservations || []).flatMap((r) => r.Instances || []), [], statesOf];
const OTHERS = [
  ["Lambda functions", "lambda list-functions", (d) => withoutEnvironment(d.Functions)],
  ["S3 buckets", "s3api list-buckets", (d) => d.Buckets],
  ["EBS volumes", "ec2 describe-volumes", (d) => d.Volumes],
  ["RDS instances", "rds describe-db-instances", (d) => d.DBInstances],
  ["VPCs", "ec2 describe-vpcs", (d) => d.Vpcs],
  ["Security groups", "ec2 describe-security-groups", (d) => d.SecurityGroups],
  ["IAM users", "iam list-users", (d) => d.Users],
  ["IAM roles", "iam list-roles", (d) => d.Roles],
  ["IAM policies", "iam list-policies", (d) => d.Policies, ["--scope", "Local"]],
];

function scan(aws, { profile, region, now }) {
  const resources = {};
  const list = ([label, operation, itemsOf, args, note]) => {
    const r = aws.limited(operation, args);
    const items = (r.ok && itemsOf(r.data)) || [];
    if (r.ok) resources[label] = items;
    return { ...tallyOf(label, r, items), note: note && r.ok ? note(items) : "" };
  };
  const ec2 = list(EC2);
  const ecs = listServices(aws.limited);
  resources["ECS clusters"] = ecs.clusters;
  resources["ECS services"] = ecs.services;
  const tallies = [ec2, { ...ecs.tally, note: "" }, ...OTHERS.map(list)];
  return {
    data: { resources },
    screen: countLines(tallies),
    summary: [
      "# AWS resources", "", `Profile: ${safe(profile)}`, `Region: ${safe(region)}`, `Scanned: ${now.toISOString()}`, "",
      ...table(["resource type", "count", "notes"], tallies.map((t) => [t.label, countText(t), t.note])),
      ...failureLines(aws.failures),
    ],
  };
}

module.exports = { scan };
