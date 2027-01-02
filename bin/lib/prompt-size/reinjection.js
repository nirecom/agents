"use strict";
// Skill text that Claude Code injects again after each compaction of a workflow session.
// A workflow session is a main transcript of this repo that starts workflow-init in the period.

const path = require("node:path");
const { charCount } = require("./sizes");
const { listTranscripts, repoKeyOf, scanRecords, skillStarts, firstSight } = require("./transcripts");

const MARKS = ['"compact_boundary"', '"invoked_skills"', '"Skill"', "<command-name>"];

function hasUsage(record) {
  const usage = record.type === "assistant" && record.message && record.message.usage;
  if (!usage) return false;
  return ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].some((key) => usage[key] > 0);
}

function injectedChars(record) {
  const { attachment } = record;
  if (!attachment || attachment.type !== "invoked_skills" || !Array.isArray(attachment.skills)) return 0;
  return attachment.skills.reduce((sum, skill) => sum + (skill && typeof skill.content === "string" ? charCount(skill.content) : 0), 0);
}

// One session as read from its file: { start, cwd, inits: [{ uuid, at }], compactions: [{ uuid, at, chars }] }.
// open: the last compaction, until the first answer after it.
const newSession = () => ({ start: NaN, cwd: null, inits: [], compactions: [], open: null });

function addRecord(session, record) {
  if (record.isSidechain) return;
  const at = Date.parse(record.timestamp);
  if (Number.isNaN(session.start)) session.start = at;
  if (session.cwd === null && typeof record.cwd === "string") session.cwd = record.cwd;
  if (record.type === "system" && record.subtype === "compact_boundary") {
    session.open = { uuid: record.uuid, at, chars: 0 };
    session.compactions.push(session.open);
  } else if (session.open !== null) {
    session.open.chars += injectedChars(record);
    if (hasUsage(record)) session.open = null;
  }
  if (skillStarts(record).some(({ name }) => name === "workflow-init")) session.inits.push({ uuid: record.uuid, at });
}

// Linear interpolation between the two nearest values, rounded; null without a value.
function quantile(sorted, p) {
  if (sorted.length === 0) return null;
  const i = (sorted.length - 1) * p;
  const low = sorted[Math.floor(i)];
  return Math.round(low + (sorted[Math.ceil(i)] - low) * (i - Math.floor(i)));
}

// measureReinjection({ dir, root, worktreeBase, since, until, startedSince }) -> counts, quartiles and broken lines.
// Times are epoch milliseconds, inclusive; startedSince is null when every session counts.
function measureReinjection({ dir, root, worktreeBase, since, until, startedSince }) {
  const files = listTranscripts(dir, { mainOnly: true });
  const sessions = new Map(files.map((file) => [file, newSession()]));
  const wants = (file) => {
    const { start, cwd, open } = sessions.get(file);
    return Number.isNaN(start) || cwd === null || open !== null;
  };
  const broken = scanRecords({ files, since, marks: MARKS, wants }, (record, file) => addRecord(sessions.get(file), record));

  // Judged by the first working directory, because a project directory name cannot be turned back into a path.
  // A session without one is kept: nothing says that it belongs to another repo.
  const keyOf = repoKeyOf(root, worktreeBase);
  const inRepo = ({ cwd }) => cwd === null || keyOf(path.join(cwd, "x")) !== null;
  const inPeriod = ({ at }) => at >= since && at <= until;
  const isNew = firstSight();
  // Oldest first, so that a record copied by a resumed session counts for the session it came from.
  const ordered = [...sessions.values()].filter((s) => !Number.isNaN(s.start) && inRepo(s)).sort((a, b) => a.start - b.start);
  const chars = [];
  let workflowSessions = 0;
  for (const session of ordered) {
    const inits = session.inits.filter(({ uuid }) => isNew(uuid));
    const compactions = session.compactions.filter(({ uuid }) => isNew(uuid));
    if (startedSince !== null && session.start < startedSince) continue;
    if (!inits.some(inPeriod)) continue;
    workflowSessions++;
    chars.push(...compactions.filter(inPeriod).map((c) => c.chars));
  }
  chars.sort((a, b) => a - b);
  const [p25, median, p75] = [0.25, 0.5, 0.75].map((p) => quantile(chars, p));
  return { workflowSessions, compactions: chars.length, p25, median, p75, broken };
}

module.exports = { measureReinjection, quantile };
