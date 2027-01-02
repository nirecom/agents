"use strict";
// The TSV of measure-worker-loop, as rows of cells. A metric is a function of a list of instances, so that the row
// of one instance and the row of a group come from the same definition: shares divide sums, they are not averaged.

const { quantile } = require("../prompt-size/reinjection");
const { BLOCK_KINDS } = require("./instances");
const { SOURCES } = require("./context-growth");
const { LIST_LIMIT } = require("./pr-sessions");

const LONG_CALLS = 100;
const HEAVY_COMPACTIONS = 3;

const sum = (list, value) => list.reduce((acc, item) => acc + value(item), 0);
const quantileOf = (values, p) => quantile(values.filter((v) => v !== null).sort((a, b) => a - b), p);
const median = (values) => quantileOf(values, 0.5);
const fixed = (part, whole, digits) => (whole > 0 ? (part / whole).toFixed(digits) : null);
const share = (part, whole) => fixed(part, whole, 4);

const callsOf = (i) => i.calls.length;
const weightedOf = (i) => i.weighted;
const compactionsOf = (i) => i.compactions.length;
const compacted = (list) => list.filter((i) => compactionsOf(i) > 0);
const long = (list) => list.filter((i) => callsOf(i) >= LONG_CALLS);
const heavy = (list) => list.filter((i) => compactionsOf(i) >= HEAVY_COMPACTIONS);
const contexts = (list, side) => list.flatMap((i) => i.compactions.map((c) => c[side]));

const GROUP_METRICS = [
  ["instances", (list) => list.length],
  ["weighted", (list) => Math.round(sum(list, weightedOf))],
  ["calls_median", (list) => median(list.map(callsOf))],
  ["calls_p75", (list) => quantileOf(list.map(callsOf), 0.75)],
  ["calls_max", (list) => list.reduce((max, i) => Math.max(max, callsOf(i)), 0)],
  ["long_instances", (list) => long(list).length],
  ["long_calls_share", (list) => share(sum(long(list), callsOf), sum(list, callsOf))],
  ["long_weighted_share", (list) => share(sum(long(list), weightedOf), sum(list, weightedOf))],
  ["compacted_instances", (list) => compacted(list).length],
  ["heavy_instances", (list) => heavy(list).length],
  ["heavy_weighted_share", (list) => share(sum(heavy(list), weightedOf), sum(list, weightedOf))],
];

const INSTANCE_METRICS = [
  ["calls", ([i]) => callsOf(i)],
  ["weighted", ([i]) => Math.round(weightedOf(i))],
];

const readSum = (name) => [name, (list) => sum(list, (i) => i.reads[name])];
const readShare = (name, part, whole) => [name, (list) => share(sum(list, (i) => i.reads[part]), sum(list, (i) => i.reads[whole]))];
const growthTotal = (list) => sum(SOURCES, (source) => sum(compacted(list), (i) => i.growth[source]));

const SHARED_METRICS = [
  ["compactions", (list) => sum(list, compactionsOf)],
  ["ctx_start", (list) => median(list.map((i) => (callsOf(i) > 0 ? i.calls[0].context : null)))],
  ["ctx_before", (list) => median(contexts(list, "before"))],
  ["ctx_after", (list) => median(contexts(list, "after"))],
  ["first_compaction", (list) => median(compacted(list).map((i) => i.compactions[0].callsBefore))],
  ["compaction_interval", (list) => fixed(sum(compacted(list), callsOf), sum(list, compactionsOf), 2)],
  ...BLOCK_KINDS.map(([kind]) => [kind, (list) => sum(list, (i) => i.blocks[kind])]),
  readSum("reads"), readSum("reads_whole"), readShare("whole_share", "reads_whole", "reads"),
  readSum("read_chars"), readSum("read_chars_large"), readShare("large_share", "read_chars_large", "read_chars"),
  readSum("result_chars"), readShare("read_share", "read_chars", "result_chars"),
  readSum("reread_compaction"), readSum("reread_edit"), readSum("reread_none"), readSum("read_new_range"),
  readSum("reread_compaction_unedited"), readShare("unedited_share", "reread_compaction_unedited", "reread_compaction"),
  readSum("cat_chars"), readSum("cat_rereads"), readSum("cat_reread_chars"),
  ...SOURCES.map((source) => [`growth_${source}`, (list) => share(sum(compacted(list), (i) => i.growth[source]), growthTotal(list))]),
];

const names = (metrics) => metrics.map(([name]) => name);
const values = (metrics, list) => metrics.map(([, value]) => value(list) ?? "n/a");

function groupBy(list, keyOf) {
  const groups = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()];
}

function instanceTables(instances, agents) {
  const metrics = [...GROUP_METRICS, ...SHARED_METRICS];
  const own = [...INSTANCE_METRICS, ...SHARED_METRICS];
  const aggregate = [["agent", "session_model", "instance_model", ...names(metrics)]];
  const rows = [["agent", "instance", "session_model", "instance_model", ...names(own)]];
  for (const agent of agents) {
    const list = instances.filter((i) => i.agent === agent);
    if (list.length === 0) continue;
    aggregate.push([agent, "all", "all", ...values(metrics, list)]);
    const groups = groupBy(list, (i) => `${i.sessionModel}\t${i.model}`).sort((a, b) => sum(b, weightedOf) - sum(a, weightedOf));
    for (const group of groups) aggregate.push([agent, group[0].sessionModel, group[0].model, ...values(metrics, group)]);
    for (const i of list) rows.push([agent, i.name, i.sessionModel, i.model, ...values(own, [i])]);
  }
  return [...aggregate, ...rows];
}

function prTables({ prs, rows }) {
  const medianOf = (list) => median(list.map(weightedOf)) ?? "n/a";
  const groups = groupBy(rows, (r) => r.sessionModels).sort((a, b) => b.length - a.length);
  return [
    ["session_models", "prs", "matched", "match_rate", "median_weighted"],
    ["all", prs, rows.length, share(rows.length, prs) ?? "n/a", medianOf(rows)],
    ...groups.map((group) => [group[0].sessionModels, group.length, group.length, "n/a", medianOf(group)]),
    ["pr", "merged_at", "session_models", "test_writer_models", "code_writer_models", "weighted", "main_weighted", "test_writer_weighted", "code_writer_weighted"],
    ...rows.map((r) => [r.pr, r.mergedAt, r.sessionModels, r.testWriterModels, r.codeWriterModels,
      ...[r.weighted, r.main, r.testWriter, r.codeWriter].map(Math.round)]),
  ];
}

// reportRows({ options, agents, set, weights, stats, instances, withoutMeta, prs }) -> [[cell, ...], ...]
function reportRows({ options, agents, set, weights, stats, instances, withoutMeta, prs }) {
  const rows = [
    [`# since=${options.since} until=${options.until} agents=${agents.join(",")}`],
    [`# weights of QCD-KPI set_version=${set.version}: ${Object.entries(weights).map(([name, value]) => `${name}=${value}`).join(" ")}`],
    [`# files=${stats.files} records=${stats.records} broken=${stats.broken}`],
    ["# the growth_* shares are approximations: tokens are attributed by characters, over the instances with a compaction"],
  ];
  if (prs.failure !== undefined) rows.push([`# PR tables left out, gh failed: ${prs.failure}`]);
  else if (prs.cutOff) rows.push([`# warning: the list of merged PRs reached its limit of ${LIST_LIMIT} and may be cut off; use a shorter period`]);
  rows.push(...instanceTables(instances, agents));
  if (prs.failure === undefined) rows.push(...prTables(prs));
  rows.push(["# left out: reason and count"], ["subagent_without_meta", withoutMeta]);
  if (prs.failure === undefined) {
    rows.push(["pr_subagent_without_meta", prs.subagentsWithoutMeta], ["pr_without_transcript", prs.withoutTranscript],
      ["pr_session_without_usage", prs.withoutUsage]);
  }
  return rows;
}

module.exports = { reportRows };
