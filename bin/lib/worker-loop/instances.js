"use strict";
// The instances (subagent transcripts) of the measured agent types, each reduced to its calls, compactions,
// hook blocks, reads and context growth. Also what the PR part shares: layout, scanner, clock and call rules.

const fs = require("node:fs");
const path = require("node:path");
const { scanRecords, firstSight } = require("../prompt-size/transcripts");
const { weighted } = require("../qcd-kpi/sources/token-share");
const { actOf, createReadTracker } = require("./reads");
const { newItems, charsPerToken, growthOf } = require("./context-growth");

const BLOCK_HEAD_CHARS = 600;
// In this order: a result that holds several of them counts as the first one.
const BLOCK_KINDS = [["block_case_marker", "[block-case-markers]"], ["block_comment", "Comment-block size:"], ["block_file_size", "File size: "]];

// sessionsOf(base, files) -> [{ sid, main: file | null, subs: [file] }]
function sessionsOf(base, files) {
  const sessions = new Map();
  for (const file of files) {
    const [project, name, kind] = path.relative(base, file).split(path.sep);
    if (kind !== undefined && kind !== "subagents") continue;
    const sid = kind === undefined ? path.basename(name, ".jsonl") : name;
    const key = `${project}/${sid}`;
    if (!sessions.has(key)) sessions.set(key, { sid, main: null, subs: [] });
    if (kind === undefined) sessions.get(key).main = file;
    else sessions.get(key).subs.push(file);
  }
  return [...sessions.values()];
}

// The agent type in the .meta.json beside a subagent transcript; null when it is missing or broken.
function agentTypeOf(file) {
  try {
    const { agentType } = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, ".meta.json"), "utf8"));
    return typeof agentType === "string" && agentType !== "" ? agentType : null;
  } catch {
    return null;
  }
}

// createScanner() -> { scan, stats }. A file may be scanned several times; stats count it once. files and records
// are those of the scans without marks, broken is the number of broken lines of every scan.
function createScanner() {
  const seen = new Set();
  const read = new Set();
  const stats = { files: 0, records: 0, broken: 0 };
  function scan({ files, since = -Infinity, marks = [], wants = () => marks.length === 0 }, onRecord) {
    const counted = new Set(read);
    const parts = [files.filter((file) => !seen.has(file)), files.filter((file) => seen.has(file))];
    const broken = parts.map((part) => scanRecords({ files: part, since, marks, wants }, (record, file) => {
      seen.add(file);
      if (marks.length === 0 && !counted.has(file)) {
        read.add(file);
        stats.records++;
      }
      onRecord(record, file);
    }));
    stats.broken += broken[0];
    stats.files = read.size;
  }
  return { scan, stats };
}

const newClock = () => ({ start: NaN, at: NaN });

// The time of a record; one without a timestamp has the time of the record before it in the file.
function tick(clock, record) {
  const at = Date.parse(record.timestamp);
  if (!Number.isNaN(at)) clock.at = at;
  if (Number.isNaN(clock.start)) clock.start = at;
  return clock.at;
}

function isCall({ type, message, isCompactSummary }) {
  return type === "assistant" && !isCompactSummary && Boolean(message && message.usage) && message.model !== "<synthetic>";
}

// The model with the largest consumption of [{ model, weighted }]; null without a call.
function topModel(calls) {
  const sums = new Map();
  for (const call of calls) sums.set(call.model, (sums.get(call.model) || 0) + call.weighted);
  return [...sums].reduce((top, entry) => (top === null || entry[1] > top[1] ? entry : top), null)?.[0] ?? null;
}

const blocksOf = (content) => (Array.isArray(content) ? content.filter(Boolean) : [{ type: "text", text: content }]);
const textOf = (content) => blocksOf(content).map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : "")).join("");

function blockKind(text) {
  if (text.startsWith("Exit code")) return null;
  const head = text.slice(0, BLOCK_HEAD_CHARS);
  const kind = BLOCK_KINDS.find(([, mark]) => head.includes(mark));
  return kind === undefined ? null : kind[0];
}

function assistantEvent(record, weights) {
  const blocks = blocksOf(record.message.content);
  const uses = blocks.filter((b) => b.type === "tool_use" && b.input);
  const event = { uses: uses.map(({ id, name, input }) => ({ id, name, act: actOf(name, input, record.cwd || "") })) };
  if (!isCall(record)) return event;
  const { id, model, usage } = record.message;
  event.call = {
    id, model, weighted: weighted(usage, weights), output: usage.output_tokens || 0,
    context: (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
    thinking: blocks.some((b) => b.type === "thinking" || b.type === "redacted_thinking"),
    visible: textOf(blocks).length + uses.reduce((sum, { input }) => sum + JSON.stringify(input).length, 0),
  };
  return event;
}

function userEvent({ message }) {
  const results = blocksOf(message.content).filter((b) => b.type === "tool_result").map((b) => {
    const text = textOf(b.content);
    return { id: b.tool_use_id, chars: text.length, error: b.is_error === true, block: b.is_error === true ? blockKind(text) : null };
  });
  return { results, injected: textOf(message.content).length };
}

// What is kept of a record; null for one that no metric uses. The texts themselves are dropped here.
function eventOf(record, weights) {
  if (record.type === "system" && record.subtype === "compact_boundary") return { compaction: true };
  if (record.type === "assistant" && record.message) return assistantEvent(record, weights);
  if (record.type === "user" && record.message) return userEvent(record);
  // Only what was rendered reaches the context: most attachments (hook_success) are records for the user interface.
  if (record.type === "attachment" && Array.isArray(record.rendered)) {
    return { injected: record.rendered.reduce((sum, { content }) => sum + textOf(content).length, 0) };
  }
  return null;
}

const itemOf = (name) => (name === "Read" ? "read" : name === "Bash" ? "bash" : "tool");

// replay(events, isNew, isNewId) -> the metrics of one instance; both functions are shared by all instances.
function replay(events, isNew, isNewId) {
  const calls = [];
  const byId = new Map();
  const uses = new Map();
  const compactions = [];
  const blocks = Object.fromEntries(BLOCK_KINDS.map(([kind]) => [kind, 0]));
  const tracker = createReadTracker();
  const last = () => calls[calls.length - 1];
  const addItem = (item, chars) => {
    if (calls.length > 0) last().items[item] += chars;
  };

  const addCall = (call) => {
    const known = byId.get(call.id);
    if (known !== undefined) {
      known.output = Math.max(known.output, call.output);
      known.thinking = known.thinking || call.thinking;
      known.visible += call.visible;
    } else if (isNewId(call.id)) {
      const added = { ...call, items: newItems(), compacted: false };
      calls.push(added);
      if (call.id) byId.set(call.id, added);
      for (const c of compactions) if (c.after === null) c.after = call.context;
    }
  };
  const addCompaction = () => {
    tracker.compacted();
    compactions.push({ callsBefore: calls.length, before: calls.length > 0 ? last().context : null, after: null });
    if (calls.length > 0) last().compacted = true;
  };
  const addResult = ({ id, chars, error, block }) => {
    const { name, act } = uses.get(id) || { name: "", act: null };
    tracker.result(act, { name, chars, error });
    addItem(itemOf(name), chars);
    if (block !== null) blocks[block]++;
  };

  for (const event of events) {
    if (!isNew(event.uuid)) continue;
    if (event.compaction) addCompaction();
    if (event.call) addCall(event.call);
    for (const use of event.uses || []) uses.set(use.id, use);
    for (const result of event.results || []) addResult(result);
    addItem("injected", event.injected || 0);
  }
  return { calls, compactions, blocks, reads: tracker.counts };
}

// readInstances({ scan, sessions, agents, since, until, weights }) -> { instances, withoutMeta }, oldest first.
// An instance is selected by its start; withoutMeta counts the subagents of the period with an unknown type.
function readInstances({ scan, sessions, agents, since, until, weights }) {
  const files = new Map();
  for (const session of sessions) {
    for (const file of session.subs) {
      const agent = agentTypeOf(file);
      if (agent === null || agents.includes(agent)) files.set(file, { file, session, agent, clock: newClock(), events: [] });
    }
  }
  const wants = (file) => files.get(file).agent !== null || Number.isNaN(files.get(file).clock.start);
  scan({ files: [...files.keys()], since, wants }, (record, file) => {
    const { clock, events } = files.get(file);
    if (tick(clock, record) > until) return;
    const event = eventOf(record, weights);
    if (event !== null) events.push({ uuid: record.uuid, ...event });
  });

  const ordered = [...files.values()].filter((f) => !Number.isNaN(f.clock.start)).sort((a, b) => a.clock.start - b.clock.start);
  const inPeriod = ({ clock }) => clock.start >= since && clock.start <= until;
  const [isNew, isNewId] = [firstSight(), firstSight()];
  // Every file is replayed, also one from before the period: a later copy of its records must not count.
  const instances = ordered.filter((f) => f.agent !== null)
    .map((f) => ({ ...f, events: null, ...replay(f.events, isNew, isNewId) })).filter(inPeriod);
  const compacted = instances.filter((i) => i.compactions.length > 0);
  const ratio = charsPerToken(compacted.flatMap((i) => i.calls));
  for (const instance of instances) {
    instance.name = `${instance.session.sid}/${path.basename(instance.file, ".jsonl")}`;
    instance.weighted = instance.calls.reduce((sum, call) => sum + call.weighted, 0);
    instance.model = topModel(instance.calls) || "none";
    instance.growth = instance.compactions.length > 0 ? growthOf(instance.calls, ratio) : null;
  }
  return { instances, withoutMeta: ordered.filter((f) => f.agent === null && inPeriod(f)).length };
}

module.exports = { BLOCK_KINDS, sessionsOf, agentTypeOf, createScanner, newClock, tick, isCall, textOf, topModel, readInstances };
