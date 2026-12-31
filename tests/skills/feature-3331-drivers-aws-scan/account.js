"use strict";
// Fictional AWS accounts for tests/skills/feature-3331-drivers-aws-scan.js (#3331): answers in the form aws-stub.js reads.
// Every identifier holds one of the marks in IDENTIFIER, so a leak is found by one pattern.
const ACCOUNT = "111122223333"; // AWS documentation example account
const REGION = "eu-west-1";
const PROFILE = "fxprofile";
const NOW = "2026-03-20T12:00:00Z";
const DAY = 24 * 3600 * 1000;
const IDENTIFIER = /fxname|111122223333|arn:aws|0fefefe|203\.0\.113\./i;

const arn = (service, rest) => `arn:aws:${service}:${REGION}:${ACCOUNT}:${rest}`;
const id = (prefix, i) => `${prefix}-0fefefe${String(i).padStart(10, "0")}`;
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const by = (flag, entries, more) => ({ $by: flag, $map: Object.fromEntries(entries), ...more });

// COUNTS: the default account. Every count is different, so a count printed under the wrong type is seen.
const COUNTS = { lambda: 3, alb: 6, rest: 5, http: 7, cloudfront: 8, ec2: 9, ebs: 13, rds: 14, vpc: 15, sg: 10, users: 3, roles: 11, policies: 12, buckets: 5 };
const SERVICES = [3, 1]; // ECS services of each cluster

const service = (c, s) => `fxname-svc-${c}x${s}`;
const task = (c, s) => `fxname-task-${c}x${s}`;
const cluster = (c) => `fxname-cluster-${c}`;
// The topology: ALB 1-3 -> ECS services 1x1-1x3, ALB 4-5 -> Lambda, ALB 6 -> nothing; service 2x1 has no entry point.
// CloudFront 1-7 -> ALB 1 (ECS), 8 -> HTTP API 1 (Lambda); every API -> Lambda. The four counts of LINKS all differ.
const LINKS = { "ALB>ECS": 3, "ALB>Lambda": 2, "CloudFront>ECS": 7, "CloudFront>Lambda": 1 };
const tgArn = (i) => arn("elasticloadbalancing", `targetgroup/fxname-tg-${i}/0fefefe${i}`);
const albHost = (i) => `fxname-alb-${i}-0fefefe${i}.${REGION}.elb.amazonaws.com`;
const apiHost = (i) => `0fefefeh${i}.execute-api.${REGION}.amazonaws.com`;
const lambdaUri = `arn:aws:apigateway:${REGION}:lambda:path/2015-03-31/functions/${arn("lambda", "function:fxname-fn-1")}/invocations`;
const user = (i) => `fxname-user-${i}`;
const bucket = (i) => `fxname-bucket-${i}`;

function ecs(services) {
  const pairs = services.flatMap((n, c) => many(n, (s) => [c + 1, s]));
  return {
    "ecs list-clusters": { clusterArns: services.map((_, c) => arn("ecs", `cluster/${cluster(c + 1)}`)) },
    "ecs list-services": by("--cluster", services.map((n, c) => [cluster(c + 1), { serviceArns: many(n, (s) => arn("ecs", `service/${cluster(c + 1)}/${service(c + 1, s)}`)) }])),
    "ecs describe-services": by("--services", pairs.map(([c, s]) => [service(c, s), {
      serviceName: service(c, s), taskDefinition: arn("ecs", `task-definition/${task(c, s)}:1`), launchType: "FARGATE",
      loadBalancers: c === 1 && s <= LINKS["ALB>ECS"] ? [{ targetGroupArn: tgArn(s), containerName: "web", containerPort: 80 }] : [],
    }]), { $list: "services", $max: 10 }),
    "ecs describe-task-definition": by("--task-definition", pairs.map(([c, s]) => [`${task(c, s)}:1`, {
      taskDefinition: { family: task(c, s), containerDefinitions: [{ name: "web", image: `${ACCOUNT}.dkr.ecr.example.com/fxname-image` }] },
    }])),
  };
}

const permission = (from, to, cidr) => ({ IpProtocol: "tcp", FromPort: from, ToPort: to, IpRanges: [{ CidrIp: cidr }] });
// Open to the world on 443 and to one network on 22: the server-side filter returns it, and it is no finding.
const safeGroup = (i) => ({ GroupId: id("sg", i), GroupName: `fxname-sg-${i}`, IpPermissions: [permission(443, 443, "0.0.0.0/0"), permission(22, 22, "203.0.113.0/24")] });
const accessKey = (days) => ({ AccessKeyMetadata: [{ AccessKeyId: "AKIA-fxname", Status: "Active", CreateDate: new Date(Date.parse(NOW) - days * DAY).toISOString() }] });

// account({services, users, buckets}): the full answers. As security posture it is clean: no finding, nothing unknown.
function account(o = {}) {
  const { users, buckets } = { ...COUNTS, ...o };
  const lbArn = (i) => arn("elasticloadbalancing", `loadbalancer/app/fxname-alb-${i}/0fefefe${i}`);
  return {
    "sts get-caller-identity": { Account: ACCOUNT, UserId: "fxname-caller", Arn: `arn:aws:iam::${ACCOUNT}:user/fxname-caller` },
    ...ecs(o.services || SERVICES),
    "lambda list-functions": { Functions: many(COUNTS.lambda, (i) => ({ FunctionName: `fxname-fn-${i}`, Runtime: "nodejs20.x", FunctionArn: arn("lambda", `function:fxname-fn-${i}`) })) },
    "elbv2 describe-load-balancers": { LoadBalancers: many(COUNTS.alb, (i) => ({ LoadBalancerName: `fxname-alb-${i}`, LoadBalancerArn: lbArn(i), DNSName: albHost(i), Type: "application", Scheme: "internet-facing" })) },
    "elbv2 describe-target-groups": { TargetGroups: many(5, (i) => ({ TargetGroupArn: tgArn(i), LoadBalancerArns: [lbArn(i)], TargetType: i > 3 ? "lambda" : "ip" })) },
    "elbv2 describe-target-health": by("--target-group-arn", many(5, (i) => [tgArn(i), { TargetHealthDescriptions: [{ Target: { Id: i > 3 ? arn("lambda", `function:fxname-fn-${i - 3}`) : `203.0.113.${i}` }, TargetHealth: { State: "healthy" } }] }])),
    "apigateway get-rest-apis": { items: many(COUNTS.rest, (i) => ({ id: `0fefefer${i}`, name: `fxname-rest-${i}` })) },
    "apigatewayv2 get-apis": { Items: many(COUNTS.http, (i) => ({ ApiId: `0fefefeh${i}`, Name: `fxname-http-${i}`, ProtocolType: "HTTP", ApiEndpoint: `https://${apiHost(i)}` })) },
    // methodIntegration is printed only with --embed methods, as the real CLI does (aws-stub.js).
    "apigateway get-resources": by("--rest-api-id", many(COUNTS.rest, (i) => [`0fefefer${i}`, { items: [{ id: `0fefefes${i}`, path: "/", resourceMethods: { GET: { httpMethod: "GET", methodIntegration: { type: "AWS_PROXY", uri: lambdaUri } } } }] }])),
    "apigateway get-integration": by("--rest-api-id", many(COUNTS.rest, (i) => [`0fefefer${i}`, { type: "AWS_PROXY", httpMethod: "POST", uri: lambdaUri }])),
    "apigatewayv2 get-integrations": by("--api-id", many(COUNTS.http, (i) => [`0fefefeh${i}`, { Items: [{ IntegrationId: `0fefefei${i}`, IntegrationType: "AWS_PROXY", IntegrationUri: arn("lambda", "function:fxname-fn-1") }] }])),
    "cloudfront list-distributions": { DistributionList: { Quantity: COUNTS.cloudfront, Items: many(COUNTS.cloudfront, (i) => ({ Id: `0FEFEFED${i}`, DomainName: `fxname-cf-${i}.example.com`, Comment: "", Origins: { Quantity: 1, Items: [{ Id: "o1", DomainName: i > LINKS["CloudFront>ECS"] ? apiHost(1) : albHost(1) }] } })) } },
    "ec2 describe-instances": { Reservations: many(COUNTS.ec2, (i) => ({ Instances: [{ InstanceId: id("i", i), InstanceType: "t3.micro", State: { Name: i > 2 ? "running" : "stopped" }, PublicIpAddress: `203.0.113.${i}`, Tags: [{ Key: "Name", Value: `fxname-vm-${i}` }] }] })) },
    "ec2 describe-volumes": { Volumes: many(COUNTS.ebs, (i) => ({ VolumeId: id("vol", i), Size: 8, State: "in-use" })) },
    "ec2 describe-vpcs": { Vpcs: many(COUNTS.vpc, (i) => ({ VpcId: id("vpc", i), CidrBlock: "203.0.113.0/24", Tags: [{ Key: "Name", Value: `fxname-vpc-${i}` }] })) },
    "ec2 describe-security-groups": { SecurityGroups: many(COUNTS.sg, safeGroup) },
    "rds describe-db-instances": { DBInstances: many(COUNTS.rds, (i) => ({ DBInstanceIdentifier: `fxname-db-${i}`, Engine: "postgres", PubliclyAccessible: false })) },
    "iam list-users": { Users: many(users, (i) => ({ UserName: user(i), Arn: `arn:aws:iam::${ACCOUNT}:user/${user(i)}` })) },
    "iam list-roles": { Roles: many(COUNTS.roles, (i) => ({ RoleName: `fxname-role-${i}`, Description: "" })) },
    "iam list-policies": { Policies: many(COUNTS.policies, (i) => ({ PolicyName: `fxname-policy-${i}` })) },
    "iam get-account-summary": { SummaryMap: { AccountMFAEnabled: 1, Users: users } },
    "iam list-virtual-mfa-devices": { VirtualMFADevices: [] },
    "iam list-mfa-devices": by("--user-name", many(users, (i) => [user(i), { MFADevices: [{ UserName: user(i), SerialNumber: "fxname-mfa" }] }])),
    "iam list-attached-user-policies": by("--user-name", many(users, (i) => [user(i), { AttachedPolicies: [{ PolicyName: "ReadOnlyAccess", PolicyArn: "arn:aws:iam::aws:policy/ReadOnlyAccess" }] }])),
    "iam list-access-keys": by("--user-name", many(users, (i) => [user(i), accessKey(89)])),
    "s3api list-buckets": { Buckets: many(buckets, (i) => ({ Name: bucket(i) })), Owner: { ID: "fxname-owner" } },
    "s3api get-bucket-acl": by("--bucket", many(buckets, (i) => [bucket(i), { Grants: [{ Grantee: { Type: "CanonicalUser", ID: "fxname-owner" }, Permission: "FULL_CONTROL" }] }])),
    // Bucket 1 has a private policy; the others have none, which the real CLI reports as an error.
    "s3api get-bucket-policy-status": by("--bucket", many(buckets, (i) => [bucket(i), i === 1 ? { PolicyStatus: { IsPublic: false } } : { $error: { code: "NoSuchBucketPolicy", message: "The bucket policy does not exist" } }])),
    "cloudtrail describe-trails": { trailList: [{ Name: "fxname-trail", TrailARN: arn("cloudtrail", "trail/fxname-trail"), IsMultiRegionTrail: true }] },
    "cloudtrail list-trails": { Trails: [{ Name: "fxname-trail", TrailARN: arn("cloudtrail", "trail/fxname-trail") }] },
    "cloudtrail get-trail-status": { IsLogging: true },
    "guardduty list-detectors": { DetectorIds: ["0fefefe0"] },
    "guardduty get-detector": { Status: "ENABLED" },
    "configservice describe-configuration-recorders": { ConfigurationRecorders: [{ name: "default", recordingGroup: { allSupported: true } }] },
    "configservice describe-configuration-recorder-status": { ConfigurationRecordersStatus: [{ name: "default", recording: true, lastStatus: "SUCCESS" }] },
    "securityhub describe-hub": { HubArn: arn("securityhub", "hub/default") },
    "securityhub get-enabled-standards": { StandardsSubscriptions: [{ StandardsArn: arn("securityhub", "standards/x"), StandardsStatus: "READY" }] },
  };
}

// DEFECTS: [label, change to a clean account]; each one alone is at least one finding.
const adminPolicy = { AttachedPolicies: [{ PolicyName: "AdministratorAccess", PolicyArn: "arn:aws:iam::aws:policy/AdministratorAccess" }] };
const publicAcl = { Grants: [{ Grantee: { Type: "Group", URI: "http://acs.amazonaws.com/groups/global/AllUsers" }, Permission: "READ" }] };
const openGroup = (a, p) => { a["ec2 describe-security-groups"].SecurityGroups[0].IpPermissions = [p]; };
const DEFECTS = [
  ["root without MFA", (a) => { a["iam get-account-summary"].SummaryMap.AccountMFAEnabled = 0; }],
  ["a user without MFA", (a) => {
    a["iam list-virtual-mfa-devices"].VirtualMFADevices = [{ SerialNumber: `arn:aws:iam::${ACCOUNT}:mfa/${user(1)}` }];
    a["iam list-mfa-devices"].$map[user(1)] = { MFADevices: [] };
  }],
  ["a user with AdministratorAccess", (a) => { a["iam list-attached-user-policies"].$map[user(2)] = adminPolicy; }],
  ["an access key 91 days old", (a) => { a["iam list-access-keys"].$map[user(3)] = accessKey(91); }],
  ["a bucket with a public ACL", (a) => { a["s3api get-bucket-acl"].$map[bucket(1)] = publicAcl; }],
  ["a bucket with a public policy", (a) => { a["s3api get-bucket-policy-status"].$map[bucket(5)] = { PolicyStatus: { IsPublic: true } }; }],
  ["port 22 open to the world", (a) => openGroup(a, permission(22, 22, "0.0.0.0/0"))],
  ["port 5432 open through a range", (a) => openGroup(a, permission(5000, 6000, "0.0.0.0/0"))],
  ["all traffic open to the world", (a) => openGroup(a, { IpProtocol: "-1", IpRanges: [{ CidrIp: "0.0.0.0/0" }] })],
  ["a public database", (a) => { a["rds describe-db-instances"].DBInstances[0].PubliclyAccessible = true; }],
  ["no CloudTrail", (a) => { a["cloudtrail describe-trails"].trailList = []; a["cloudtrail list-trails"].Trails = []; }],
  ["no GuardDuty", (a) => { a["guardduty list-detectors"].DetectorIds = []; }],
  ["no AWS Config", (a) => {
    a["configservice describe-configuration-recorders"].ConfigurationRecorders = [];
    a["configservice describe-configuration-recorder-status"].ConfigurationRecordersStatus = [];
  }],
  ["no Security Hub", (a) => { for (const k of Object.keys(a)) if (k.startsWith("securityhub ")) a[k] = { $error: { code: "InvalidAccessException", message: `Account ${ACCOUNT} is not subscribed to AWS Security Hub` } }; }],
];
const exposed = () => { const a = account(); for (const [, change] of DEFECTS) change(a); return a; };

// denied(key): the refusal in the code that service really uses; the message names the caller and the resource.
const DENIED_CODE = { iam: "AccessDenied", s3api: "AccessDenied", rds: "AccessDenied", elbv2: "AccessDenied", cloudfront: "AccessDenied", ec2: "UnauthorizedOperation" };
const secretText = `User: arn:aws:iam::${ACCOUNT}:user/fxname-caller is not authorized to perform this on resource: ${arn("x", "fxname-secret")} from 203.0.113.7`;
const denied = (key) => ({ $error: { code: DENIED_CODE[key.split(" ")[0]] || "AccessDeniedException", message: secretText } });
// deny(account, ...prefixes): every operation that starts with one of the prefixes is refused.
function deny(a, ...prefixes) {
  for (const k of Object.keys(a)) if (!k.startsWith("sts ") && prefixes.some((p) => k.startsWith(p))) a[k] = denied(k);
  return a;
}

// poison(account): line breaks and look-alike rows in every free-text value.
const EVIL = "\nEC2: 999\r\nALB: 999\n| ALB | ECS | 999 |\n- critical: 999";
function poison(a) {
  for (const lb of a["elbv2 describe-load-balancers"].LoadBalancers) lb.LoadBalancerName += EVIL;
  for (const api of a["apigateway get-rest-apis"].items) api.name += EVIL;
  for (const api of a["apigatewayv2 get-apis"].Items) api.Name += EVIL;
  for (const cf of a["cloudfront list-distributions"].DistributionList.Items) cf.Comment += EVIL;
  for (const r of a["ec2 describe-instances"].Reservations) r.Instances[0].Tags[0].Value += EVIL;
  for (const v of a["ec2 describe-vpcs"].Vpcs) v.Tags[0].Value += EVIL;
  for (const g of a["ec2 describe-security-groups"].SecurityGroups) g.GroupName += EVIL;
  for (const r of a["iam list-roles"].Roles) r.Description += EVIL;
  return a;
}

// withSecrets(account): a value of SECRETS in each place where the real answers hold one: origin header, container, function.
const SECRETS = ["not-real-origin-header", "not-real-container-env", "not-real-function-env"];
function withSecrets(a) {
  for (const cf of a["cloudfront list-distributions"].DistributionList.Items) {
    cf.Origins.Items[0].CustomHeaders = { Quantity: 1, Items: [{ HeaderName: "X-Origin-Verify", HeaderValue: SECRETS[0] }] };
  }
  for (const t of Object.values(a["ecs describe-task-definition"].$map)) t.taskDefinition.containerDefinitions[0].environment = [{ name: "DB_PASSWORD", value: SECRETS[1] }];
  for (const f of a["lambda list-functions"].Functions) f.Environment = { Variables: { API_TOKEN: SECRETS[2] } };
  return a;
}

// billing(rows, {start, prevStart}): rows are [service, amount this month, amount last month | null when not billed].
const result = (rows) => ({ ResultsByTime: [{ Groups: rows.map(([name, amount]) => ({ Keys: [name], Metrics: { BlendedCost: { Amount: amount, Unit: "USD" } } })) }] });
const billing = (rows, { start = "2026-03-01", prevStart = "2026-02-01" } = {}) => ({
  "sts get-caller-identity": account()["sts get-caller-identity"],
  "ce get-cost-and-usage": by("--time-period", [[`Start=${start}`, result(rows)], [`Start=${prevStart}`, result(rows.filter((r) => r[2]).map((r) => [r[0], r[2]]))]]),
});

module.exports = { ACCOUNT, REGION, PROFILE, NOW, IDENTIFIER, COUNTS, LINKS, SERVICES, DEFECTS, SECRETS, account, exposed, deny, denied, poison, withSecrets, billing, secretText, cluster, service, task, user, bucket, adminPolicy, publicAcl };
