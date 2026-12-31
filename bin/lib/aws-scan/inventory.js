"use strict";
// Lists that both `apps` and `resources` of bin/aws-scan read (#3331).
const { tallyOf } = require("./report");

// listServices(ask): ask is aws.call or aws.limited. services: [{cluster, arn}]; a refused cluster makes the tally partial.
function listServices(ask) {
  const label = "ECS services";
  const clusters = ask("ecs list-clusters");
  if (!clusters.ok) return { clusters: [], services: [], tally: tallyOf(label, clusters) };
  const names = clusters.data.clusterArns || [];
  const services = [];
  let { more } = clusters;
  let reason;
  let answered = 0;
  for (const cluster of names) {
    const r = ask("ecs list-services", ["--cluster", cluster]);
    if (r.ok) {
      answered++;
      services.push(...(r.data.serviceArns || []).map((arn) => ({ cluster, arn })));
      more = more || r.more;
    } else reason = r.reason;
  }
  return { clusters: names, services, tally: { label, count: names.length && !answered ? null : services.length, more, reason } };
}

// The environment variables of a function often hold secrets, so they are not saved.
const withoutEnvironment = (functions) => (functions || []).map((f) => ({ ...f, Environment: undefined }));

module.exports = { listServices, withoutEnvironment };
