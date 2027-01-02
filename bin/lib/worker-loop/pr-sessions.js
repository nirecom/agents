"use strict";
// Consumption per merged PR. A PR reaches its sessions through the main transcripts alone: their pr-link records
// and the PR URLs in the results of commands that create a PR, matched on repository and number.

const { firstSight } = require("../prompt-size/transcripts");
const { weighted } = require("../qcd-kpi/sources/token-share");
const { mergedPrs, primaryRepo } = require("../qcd-kpi/sources/gh-issues");
const { agentTypeOf, newClock, tick, isCall, textOf, topModel } = require("./instances");

const DAY_MS = 24 * 3600 * 1000;
// gh-issues.js lists at most this many PRs.
const LIST_LIMIT = 1000;
const CREATORS = ["gh pr create", "create-pr", "pr-create", "commit-push"];
const LINK_MARKS = ['"pr-link"', ...CREATORS, "/pull/"];
const PR_URL = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g;

// linkReader() -> function from a record of one transcript to the PRs it names, as "owner/name#number".
function linkReader() {
  const creating = new Set();
  const keyOf = (repo, number) => `${repo}#${number}`.toLowerCase();
  return (record) => {
    if (record.type === "pr-link") return [keyOf(record.prRepository, record.prNumber)];
    const content = record.message && record.message.content;
    if (!Array.isArray(content)) return [];
    const links = [];
    for (const block of content) {
      if (!block) continue;
      const command = block.type === "tool_use" && block.input && block.input.command;
      if (typeof command === "string" && CREATORS.some((creator) => command.includes(creator))) creating.add(block.id);
      if (block.type === "tool_result" && creating.has(block.tool_use_id)) {
        for (const [, repo, number] of textOf(block.content).matchAll(PR_URL)) links.push(keyOf(repo, number));
      }
    }
    return links;
  };
}

// createUsageReader({ scan, until, weights }) -> read(files) -> Map of file to
// { start, calls: [{ uuid, id, model, weighted }], links: Set }. A file is read once, in full and without a lower bound.
function createUsageReader({ scan, until, weights }) {
  const usages = new Map();
  return (files) => {
    const states = new Map(files.filter((file) => !usages.has(file))
      .map((file) => [file, { clock: newClock(), calls: [], links: new Set(), linksOf: linkReader(), isNewId: firstSight() }]));
    scan({ files: [...states.keys()] }, (record, file) => {
      const { clock, calls, links, linksOf, isNewId } = states.get(file);
      if (tick(clock, record) > until) return;
      for (const link of linksOf(record)) links.add(link);
      if (!isCall(record) || !isNewId(record.message.id)) return;
      const { id, model, usage } = record.message;
      calls.push({ uuid: record.uuid, id, model, weighted: weighted(usage, weights) });
    });
    for (const [file, { clock, calls, links }] of states) usages.set(file, { start: clock.start, calls, links });
    return usages;
  };
}

// The main transcripts that may name a PR of the repository. Only marked lines are parsed, so times are not judged.
function linkingMains(scan, mains, prefix) {
  const readers = new Map(mains.map((file) => [file, linkReader()]));
  const linking = new Set();
  scan({ files: mains, marks: LINK_MARKS }, (record, file) => {
    if (readers.get(file)(record).some((link) => link.startsWith(prefix))) linking.add(file);
  });
  return linking;
}

// matchedSessions(...) -> [{ start, numbers: Set, files: [{ agent, calls }], model }], oldest first.
function matchedSessions({ scan, readUsage, sessions }, prefix) {
  const mains = linkingMains(scan, sessions.map((s) => s.main).filter((file) => file !== null), prefix);
  const usageOfMains = readUsage([...mains]);
  const ownLinks = ({ main }) => [...usageOfMains.get(main).links].filter((link) => link.startsWith(prefix));
  const matched = sessions.filter((s) => mains.has(s.main) && ownLinks(s).length > 0);
  const usages = readUsage(matched.flatMap((s) => s.subs));
  return matched.map((s) => ({
    start: usages.get(s.main).start,
    numbers: new Set(ownLinks(s).map((link) => Number(link.slice(prefix.length)))),
    files: [
      { agent: "main", calls: usages.get(s.main).calls },
      ...s.subs.map((file) => ({ agent: agentTypeOf(file), calls: usages.get(file).calls })),
    ],
    model: topModel(usages.get(s.main).calls) || "unknown",
  })).sort((a, b) => a.start - b.start);
}

// The distinct models of [{ model, weighted }], the largest consumption first.
function modelList(entries) {
  const sorted = entries.filter((e) => e.model !== null).sort((a, b) => b.weighted - a.weighted);
  return [...new Set(sorted.map((e) => e.model))].join(",") || "none";
}

// One PR over its sessions; each session gives 1/shares of what it used.
function prRow({ number, mergedAt }, sessions) {
  const [isNew, isNewId] = [firstSight(), firstSight()];
  const used = [];
  const perSession = [];
  for (const { files, model, shares } of sessions) {
    let sum = 0;
    for (const { agent, calls } of files) {
      const own = calls.filter((call) => isNew(call.uuid) && isNewId(call.id));
      const part = own.reduce((acc, call) => acc + call.weighted, 0) / shares;
      used.push({ agent, model: topModel(own), weighted: part });
      sum += part;
    }
    perSession.push({ model, weighted: sum });
  }
  const of = (agent) => used.filter((u) => u.agent === agent);
  const total = (list) => list.reduce((acc, u) => acc + u.weighted, 0);
  return {
    pr: number, mergedAt, sessionModels: modelList(perSession), testWriterModels: modelList(of("test-writer")), codeWriterModels: modelList(of("code-writer")),
    weighted: total(used), main: total(of("main")), testWriter: total(of("test-writer")), codeWriter: total(of("code-writer")),
  };
}

const reasonOf = (error) => String((error && error.message) || error).split(/\r?\n/)[0];

// measurePrs({ scan, readUsage, sessions, since, until, gh }) -> { failure } when gh fails, otherwise
// { prs, rows, cutOff, withoutTranscript, withoutUsage, subagentsWithoutMeta }. gh(args) returns stdout.
async function measurePrs({ scan, readUsage, sessions, since, until, gh }) {
  let listed = "[]";
  const ctx = { now: until, gh: (args) => (listed = gh(args)) };
  let repo;
  try {
    repo = await primaryRepo(ctx);
  } catch (error) {
    return { failure: reasonOf(error) };
  }
  const matched = matchedSessions({ scan, readUsage, sessions }, `${repo}#`);
  const from = Math.min(since, ...matched.map((s) => s.start).filter((start) => !Number.isNaN(start)));
  let merged;
  let cutOff;
  try {
    merged = await mergedPrs({ ...ctx, window: { days: Math.ceil((until - from) / DAY_MS) } }, "number,mergedAt");
    // Counted before mergedPrs drops the PRs merged after --until.
    cutOff = JSON.parse(listed).length >= LIST_LIMIT;
  } catch (error) {
    return { failure: reasonOf(error) };
  }

  const numbers = new Set(merged.map((p) => p.number));
  for (const session of matched) session.shares = [...session.numbers].filter((n) => numbers.has(n)).length;
  const inPeriod = merged.filter((p) => Date.parse(p.mergedAt) >= since).sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
  const unknown = new Set();
  const all = [];
  for (const p of inPeriod) {
    const own = matched.filter((s) => s.numbers.has(p.number));
    for (const file of own.flatMap((s) => s.files)) if (file.agent === null) unknown.add(file);
    if (own.length > 0) all.push(prRow(p, own));
  }
  const rows = all.filter((row) => row.weighted > 0);
  return {
    prs: inPeriod.length, rows, cutOff,
    withoutTranscript: inPeriod.length - all.length, withoutUsage: all.length - rows.length, subagentsWithoutMeta: unknown.size,
  };
}

module.exports = { LIST_LIMIT, createUsageReader, measurePrs };
