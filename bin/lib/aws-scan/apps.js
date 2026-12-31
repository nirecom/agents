"use strict";
// `aws-scan apps` (#3331): the application layer of one region and its topology, entry point -> compute behind it.
const { tallyOf, countLines, countText, table, failureLines } = require("./report");
const { listServices, withoutEnvironment } = require("./inventory");

const LB_TYPES = { application: "ALB", network: "NLB", gateway: "Gateway load balancer" };
const UNKNOWN = "unknown";
const NONE = "none";
const DESCRIBE_MAX = 10; // describe-services takes at most 10 services

const orNone = (kinds) => new Set(kinds.length ? kinds : [NONE]);

// The environment of a container often holds secrets, so only these fields of a task definition are saved.
function taskSummary(t = {}) {
  const containers = (t.containerDefinitions || []).map(({ name, image, portMappings }) => ({ name, image, portMappings }));
  return { family: t.family, revision: t.revision, cpu: t.cpu, memory: t.memory, networkMode: t.networkMode, containers };
}

// readServices(aws) -> {tally, items: [service], complete}: each service with its target groups and task definition.
function readServices(aws) {
  const { services, clusters, tally } = listServices(aws.call);
  let complete = !tally.reason;
  const items = [];
  const tasks = new Map();
  for (const cluster of clusters) {
    const arns = services.filter((s) => s.cluster === cluster).map((s) => s.arn);
    for (let i = 0; i < arns.length; i += DESCRIBE_MAX) {
      const some = arns.slice(i, i + DESCRIBE_MAX);
      const r = aws.call("ecs describe-services", ["--cluster", cluster, "--services", ...some]);
      if (!r.ok) complete = false;
      const described = new Map(((r.ok && r.data.services) || []).map((s) => [s.serviceName, s]));
      for (const arn of some) {
        const s = described.get(arn.split("/").pop()) || {};
        items.push({ cluster, serviceArn: arn, serviceName: s.serviceName, launchType: s.launchType, loadBalancers: s.loadBalancers || [], taskDefinition: s.taskDefinition });
      }
    }
  }
  for (const s of items.filter((i) => i.taskDefinition)) {
    if (!tasks.has(s.taskDefinition)) {
      const r = aws.call("ecs describe-task-definition", ["--task-definition", s.taskDefinition]);
      tasks.set(s.taskDefinition, r.ok ? taskSummary(r.data.taskDefinition) : null);
    }
    s.task = tasks.get(s.taskDefinition);
  }
  return { tally, items, complete };
}

function readLoadBalancers(aws, ecs) {
  const r = aws.call("elbv2 describe-load-balancers");
  const items = (r.ok && r.data.LoadBalancers) || [];
  const groups = items.length ? aws.call("elbv2 describe-target-groups") : null;
  const ecsGroups = new Set(ecs.items.flatMap((s) => s.loadBalancers.map((l) => l.targetGroupArn)));
  const kindOf = (g) => {
    if (g.TargetType === "lambda") return "Lambda";
    if (ecsGroups.has(g.TargetGroupArn)) return "ECS";
    if (!ecs.complete) return UNKNOWN;
    return g.TargetType === "alb" ? "ALB" : `other ${g.TargetType === "instance" ? "instance" : "address"} target`;
  };
  for (const lb of items) {
    lb.targetGroups = groups.ok ? (groups.data.TargetGroups || []).filter((g) => (g.LoadBalancerArns || []).includes(lb.LoadBalancerArn)) : [];
    lb.backends = groups.ok ? orNone(lb.targetGroups.map(kindOf)) : new Set([UNKNOWN]);
  }
  return { tally: tallyOf("ALB/NLB", r, items), items };
}

// integrationKinds(integration, lbs): both forms, the uri of a REST API and the IntegrationUri of an HTTP API.
function integrationKinds(i, lbs) {
  const type = i.type || i.IntegrationType || "";
  const uri = i.uri || i.IntegrationUri || "";
  if (/:lambda:.*function/.test(uri)) return ["Lambda"];
  if (type === "MOCK") return ["mock"];
  if (/:elasticloadbalancing:.*:listener\//.test(uri)) {
    const lb = lbs.find((l) => l.LoadBalancerArn === uri.replace(":listener/", ":loadbalancer/").replace(/\/[^/]+$/, ""));
    return lb ? [...lb.backends] : [UNKNOWN];
  }
  if ((i.connectionType || i.ConnectionType) === "VPC_LINK") return ["VPC link"];
  return [type.startsWith("HTTP") ? "HTTP endpoint" : "AWS service"];
}

function withIntegrations(api, r, integrations, lbs) {
  return { ...api, integrations, backends: r.ok ? orNone(integrations.flatMap((i) => integrationKinds(i, lbs))) : new Set([UNKNOWN]) };
}

function readRestApis(aws, lbs) {
  const list = aws.call("apigateway get-rest-apis");
  const items = ((list.ok && list.data.items) || []).map((api) => {
    const r = aws.call("apigateway get-resources", ["--rest-api-id", api.id, "--embed", "methods"]);
    const methods = ((r.ok && r.data.items) || []).flatMap((i) => Object.values(i.resourceMethods || {}));
    const integrations = methods.map((m) => m.methodIntegration).filter(Boolean).map(({ type, uri, connectionType }) => ({ type, uri, connectionType }));
    return withIntegrations(api, r, integrations, lbs);
  });
  return { tally: tallyOf("API Gateway REST APIs", list, items), items };
}

function readHttpApis(aws, lbs) {
  const list = aws.call("apigatewayv2 get-apis");
  const items = ((list.ok && list.data.Items) || []).map((api) => {
    const r = aws.call("apigatewayv2 get-integrations", ["--api-id", api.ApiId]);
    const integrations = ((r.ok && r.data.Items) || []).map(({ IntegrationType, IntegrationUri, ConnectionType }) => ({ IntegrationType, IntegrationUri, ConnectionType }));
    return withIntegrations(api, r, integrations, lbs);
  });
  return { tally: tallyOf("API Gateway HTTP/WebSocket APIs", list, items), items };
}

// originKinds(domain): the compute behind a CloudFront origin; unknown when it is a balancer or API not found in this region.
function originKinds(domain, lbs, apis) {
  const host = String(domain).toLowerCase().replace(/^dualstack\./, "");
  if (/\.elb\./.test(host)) return [...(lbs.find((l) => String(l.DNSName).toLowerCase() === host)?.backends || [UNKNOWN])];
  if (/\.execute-api\./.test(host)) return [...(apis.find((a) => String(a.id || a.ApiId).toLowerCase() === host.split(".")[0])?.backends || [UNKNOWN])];
  if (/\.lambda-url\./.test(host)) return ["Lambda"];
  if (/(^|\.)s3[.-].*amazonaws\.com/.test(host)) return ["S3"];
  return ["other origin"];
}

// The custom headers of an origin often hold a shared secret, so only these fields of a distribution are saved.
function distributionSummary(d) {
  const origins = (d.Origins?.Items || []).map(({ Id, DomainName }) => ({ Id, DomainName }));
  return { Id: d.Id, ARN: d.ARN, DomainName: d.DomainName, Aliases: d.Aliases, Comment: d.Comment, Status: d.Status, Enabled: d.Enabled, origins };
}

function readDistributions(aws, lbs, apis) {
  const r = aws.call("cloudfront list-distributions");
  const items = ((r.ok && r.data.DistributionList?.Items) || []).map(distributionSummary).map((d) => (
    { ...d, backends: orNone(d.origins.flatMap((o) => originKinds(o.DomainName, lbs, apis))) }));
  return { tally: tallyOf("CloudFront distributions", r, items), items };
}

function topologyRows(entries) {
  const pairs = new Map();
  for (const [entry, { backends }] of entries) {
    for (const backend of backends) pairs.set(`${entry}\t${backend}`, (pairs.get(`${entry}\t${backend}`) || 0) + 1);
  }
  return [...pairs].sort().map(([pair, n]) => [...pair.split("\t"), n]);
}

function scan(aws, { region, now }) {
  const ecs = readServices(aws);
  const functions = aws.call("lambda list-functions");
  const lambda = functions.ok ? withoutEnvironment(functions.data.Functions) : [];
  const lbs = readLoadBalancers(aws, ecs);
  const rest = readRestApis(aws, lbs.items);
  const http = readHttpApis(aws, lbs.items);
  const cloudFront = readDistributions(aws, lbs.items, [...rest.items, ...http.items]);

  const tallies = [ecs.tally, tallyOf("Lambda functions", functions, lambda), lbs.tally, rest.tally, http.tally, cloudFront.tally];
  const topology = topologyRows([
    ...cloudFront.items.map((d) => ["CloudFront", d]),
    ...lbs.items.map((l) => [LB_TYPES[l.Type] || "Load balancer", l]),
    ...rest.items.map((a) => ["API Gateway REST", a]),
    ...http.items.map((a) => ["API Gateway HTTP/WebSocket", a]),
  ]);
  const saved = (type, items, where = region) => items.map((i) => ({ type, region: where, ...i, ...(i.backends && { backends: [...i.backends] }) }));
  return {
    data: {
      entries: [
        ...saved("ecs-service", ecs.items), ...saved("lambda", lambda), ...saved("load-balancer", lbs.items),
        ...saved("rest-api", rest.items), ...saved("http-api", http.items), ...saved("cloudfront", cloudFront.items, "global"),
      ],
    },
    screen: countLines(tallies),
    summary: [
      "# AWS applications", "", `Scanned: ${now.toISOString()}`, "",
      ...table(["type", "count"], tallies.map((t) => [t.label, countText(t)])), "",
      ...table(["entry point type", "backend type", "count"], topology),
      ...failureLines(aws.failures),
    ],
  };
}

module.exports = { scan };
