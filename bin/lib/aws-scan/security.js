"use strict";
// `aws-scan security` (#3331): findings with a severity. A check that got no answer is unknown, never a pass.
const { table } = require("./report");

const SEVERITIES = ["critical", "high", "medium", "low"];
const CATEGORIES = {
  rootMfa: ["critical", "root account without MFA"],
  publicBucketAcl: ["critical", "S3 bucket with a public ACL"],
  publicBucketPolicy: ["critical", "S3 bucket with a public policy"],
  openPort: ["critical", "security group open to the world on an admin or database port"],
  publicDatabase: ["critical", "publicly accessible RDS instance"],
  adminUser: ["high", "IAM user with AdministratorAccess"],
  cloudTrail: ["high", "CloudTrail not logging"],
  guardDuty: ["high", "GuardDuty not enabled"],
  userMfa: ["medium", "IAM user without MFA"],
  oldKey: ["medium", "active access key older than 90 days"],
  config: ["medium", "AWS Config not recording"],
  securityHub: ["low", "Security Hub not enabled"],
};
const PORTS = [22, 3389, 3306, 5432];
const KEY_AGE_MS = 90 * 24 * 3600 * 1000;
const PUBLIC_GROUP = /\/groups\/global\/(AllUsers|AuthenticatedUsers)$/;

const openToWorld = (p) => (p.IpRanges || []).some((r) => r.CidrIp === "0.0.0.0/0") || (p.Ipv6Ranges || []).some((r) => r.CidrIpv6 === "::/0");
const coversPort = (p) => p.IpProtocol === "-1" || (["tcp", "6"].includes(p.IpProtocol) && PORTS.some((port) => p.FromPort <= port && port <= p.ToPort));

function checks(aws, now, found, unknown) {
  // look(categories, operation, args, inspect): inspect gets the answer; without one, each category is unknown.
  const look = (categories, operation, args, inspect, tolerate) => {
    const r = aws.call(operation, args, tolerate);
    if (r.ok) inspect(r.data);
    else if (!tolerate || !tolerate(r)) for (const c of categories) unknown(c, operation);
    return r;
  };

  look(["rootMfa"], "iam get-account-summary", [], (d) => {
    const enabled = d.SummaryMap?.AccountMFAEnabled;
    if (enabled === undefined) unknown("rootMfa", "iam get-account-summary");
    else if (!enabled) found("rootMfa", "root");
  });
  look(["userMfa", "adminUser", "oldKey"], "iam list-users", [], (d) => {
    for (const { UserName: user } of d.Users || []) {
      const args = ["--user-name", user];
      look(["userMfa"], "iam list-mfa-devices", args, (m) => { if (!(m.MFADevices || []).length) found("userMfa", user); });
      look(["adminUser"], "iam list-attached-user-policies", args, (p) => {
        if ((p.AttachedPolicies || []).some((a) => a.PolicyName === "AdministratorAccess")) found("adminUser", user);
      });
      look(["oldKey"], "iam list-access-keys", args, (k) => {
        for (const key of k.AccessKeyMetadata || []) {
          if (key.Status === "Active" && now - Date.parse(key.CreateDate) > KEY_AGE_MS) found("oldKey", `${user} ${key.AccessKeyId}`);
        }
      });
    }
  });
  look(["publicBucketAcl", "publicBucketPolicy"], "s3api list-buckets", [], (d) => {
    for (const { Name: bucket } of d.Buckets || []) {
      const args = ["--bucket", bucket];
      look(["publicBucketAcl"], "s3api get-bucket-acl", args, (a) => {
        if ((a.Grants || []).some((g) => PUBLIC_GROUP.test(g.Grantee?.URI || ""))) found("publicBucketAcl", bucket);
      });
      look(["publicBucketPolicy"], "s3api get-bucket-policy-status", args, (p) => {
        if (p.PolicyStatus?.IsPublic) found("publicBucketPolicy", bucket);
      }, (r) => r.code === "NoSuchBucketPolicy");
    }
  });
  look(["openPort"], "ec2 describe-security-groups", [], (d) => {
    for (const g of d.SecurityGroups || []) if ((g.IpPermissions || []).some((p) => openToWorld(p) && coversPort(p))) found("openPort", g.GroupId);
  });
  look(["publicDatabase"], "rds describe-db-instances", [], (d) => {
    for (const db of d.DBInstances || []) if (db.PubliclyAccessible) found("publicDatabase", db.DBInstanceIdentifier);
  });
  services(aws, look, found, unknown);
}

function services(aws, look, found, unknown) {
  // anyActive(category, operation, list): one active item is enough; without one, a refused item leaves it unknown.
  const anyActive = (category, operation, list) => {
    const answers = [];
    for (const { args, isActive } of list) {
      const r = aws.call(operation, args);
      if (r.ok && isActive(r.data)) return;
      answers.push(r.ok);
    }
    if (answers.includes(false)) unknown(category, operation);
    else found(category, "account");
  };
  look(["cloudTrail"], "cloudtrail describe-trails", [], (d) => {
    anyActive("cloudTrail", "cloudtrail get-trail-status", (d.trailList || []).map((t) => ({ args: ["--name", t.TrailARN], isActive: (s) => s.IsLogging === true })));
  });
  look(["guardDuty"], "guardduty list-detectors", [], (d) => {
    anyActive("guardDuty", "guardduty get-detector", (d.DetectorIds || []).map((id) => ({ args: ["--detector-id", id], isActive: (s) => s.Status === "ENABLED" })));
  });
  look(["config"], "configservice describe-configuration-recorder-status", [], (d) => {
    if (!(d.ConfigurationRecordersStatus || []).some((s) => s.recording)) found("config", "account");
  });
  // InvalidAccessException also stands for a missing permission; only its message tells the two apart.
  const notSubscribed = (r) => r.code === "ResourceNotFoundException" || (r.code === "InvalidAccessException" && /not subscribed/i.test(r.message));
  const hub = look(["securityHub"], "securityhub describe-hub", [], () => {}, notSubscribed);
  if (!hub.ok && notSubscribed(hub)) found("securityHub", "account");
}

function scan(aws, { now }) {
  const findings = [];
  const unknowns = [];
  checks(aws, now,
    (category, resource) => findings.push({ category, severity: CATEGORIES[category][0], resource }),
    (category, operation) => unknowns.push({ category, status: "unknown", operation }));

  const counts = SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length]);
  const bullets = (list, title) => Object.keys(CATEGORIES).flatMap((c) => {
    const n = list.filter((x) => x.category === c).length;
    return n ? [`- ${title(CATEGORIES[c][0])}: ${CATEGORIES[c][1]} (${n})`] : [];
  });
  const strong = (s) => (s === "critical" ? "**CRITICAL**" : s);
  const lines = [...bullets(findings, strong), ...bullets(unknowns, () => "unknown")];
  return {
    data: { findings, unknowns },
    screen: [...counts.map(([s, n]) => `${s === "critical" && n ? "CRITICAL" : s}: ${n}`), `unknown: ${unknowns.length}`],
    summary: [
      "# AWS security", "", `Scanned: ${now.toISOString()}`, "",
      ...table(["severity", "count"], [...counts.map(([s, n]) => [n ? strong(s) : s, n]), ["unknown", unknowns.length]]),
      ...(lines.length ? ["", ...lines] : []),
    ],
  };
}

module.exports = { scan };
