"use strict";

// Plan side of `consult` (#3198): combine the PM and session judgments into options, and lay the
// options out as the AskUserQuestion dialog. Accepted PM statements win; the session's statements
// cover the keys the PM left; a session group cut to one key becomes single; anything else is single.

const { bundleTag, APPROVAL_LABEL_MAX_CHARS } = require("../../../hooks/lib/finding-approval");
const { FINAL_LIST_CAP } = require("../groups");
const { BASIS } = require("./reply");

const DIALOG_ID = "notes-promotion.final-list";
const PER_QUESTION = 4;
const DESCRIPTION_MAX = 400;
const SEVERITY_RANK = { "not-defect": 0, low: 1, medium: 2, high: 3 };
const rank = (s) => SEVERITY_RANK[String(s || "").toLowerCase()] || 0;

function fit(text, tail, max) {
  const room = max - tail.length;
  const s = String(text);
  return s.length <= room ? `${s}${tail}` : `${s.slice(0, Math.max(0, room - 3)).trimEnd()}...${tail}`;
}

// combine(candidates, pm|null, self) -> units [{ by, verb, keys, basis?, cls?, placement? }].
function combine(candidates, pm, self) {
  const taken = new Set();
  const units = [];
  for (const s of pm ? pm.accepted : []) {
    units.push(s);
    for (const k of s.keys) taken.add(k);
  }
  for (const s of self.accepted) {
    const keys = s.keys.filter((k) => !taken.has(k));
    if (keys.length === 0) continue;
    for (const k of keys) taken.add(k);
    units.push(s.verb === "group" && keys.length < 2 ? { by: s.by, verb: "single", keys } : Object.assign({}, s, { keys }));
  }
  for (const c of candidates) if (!taken.has(c.key)) units.push({ by: "session", verb: "single", keys: [c.key] });
  return units;
}

function optionOf(unit, byKey) {
  const members = unit.keys.map((k) => byKey.get(k));
  const severity = members.reduce((a, m) => (rank(m.severity) > rank(a) ? m.severity : a), members[0].severity);
  const args = [];
  for (const k of unit.keys) args.push("--finding-key", k);
  if (unit.placement) args.push(`--placement-${unit.placement.kind}`, unit.placement.number);
  if (unit.keys.length === 1) {
    return {
      keys: unit.keys, label: fit(members[0].title, ` [k:${unit.keys[0]}]`, APPROVAL_LABEL_MAX_CHARS),
      description: fit(`${severity || "unknown"}: ${members[0].title}`, "", DESCRIPTION_MAX),
      severity, placement: null, issueCreateArgs: args,
    };
  }
  const where = unit.placement ? ` (${unit.placement.kind} #${unit.placement.number})` : "";
  return {
    keys: unit.keys,
    label: fit(`${unit.cls}: ${members[0].title}`, ` ${bundleTag(unit.keys)}`, APPROVAL_LABEL_MAX_CHARS),
    description: fit(`class ${unit.cls}${where}: ${members.map((m) => m.title).join(" / ")}`, "", DESCRIPTION_MAX),
    severity, placement: unit.placement || null, issueCreateArgs: args,
  };
}

function reasonLine(excluded, total) {
  if (excluded.length === 0) return `Excluded 0 of ${total} candidates.`;
  const parts = [];
  for (const by of ["pm", "session"]) {
    const mine = excluded.filter((e) => e.by === by);
    if (mine.length === 0) continue;
    const counts = Object.keys(BASIS).map((b) => [b, mine.filter((e) => e.basis === b).length]).filter(([, n]) => n > 0);
    parts.push(`by ${by === "pm" ? "the PM" : "the session"}: ${counts.map(([b, n]) => `${n} ${BASIS[b]}`).join(", ")}`);
  }
  return `Excluded ${excluded.length} of ${total} candidates (${parts.join("; ")}).`;
}

// result(candidates, units) -> { excluded, options, reasonLine } (ignored is added by the caller).
function result(candidates, units) {
  const byKey = new Map(candidates.map((c) => [c.key, c]));
  const unitOf = new Map();
  for (const u of units) for (const k of u.keys) unitOf.set(k, u);
  const excluded = [];
  const options = [];
  const done = new Set();
  for (const c of candidates) {
    const u = unitOf.get(c.key);
    if (done.has(u)) continue;
    done.add(u);
    if (u.verb === "exclude") excluded.push({ key: c.key, lineNumber: c.lineNumber, title: c.title, by: u.by, basis: u.basis });
    else options.push(optionOf(u, byKey));
  }
  return { excluded, options, reasonLine: reasonLine(excluded, candidates.length) };
}

const singleOption = (c) => optionOf({ verb: "single", keys: [c.key] }, new Map([[c.key, c]]));

// layout(options) -> { questions, overflow, metadata }: <= 4 questions of 2..4 options each.
function layout(options) {
  const shown = options.slice(0, FINAL_LIST_CAP);
  const overflow = options.slice(FINAL_LIST_CAP).map((o) => ({ keys: o.keys, label: o.label }));
  if (shown.length === 1) shown.push({ label: "File none", description: "Do not file this follow-up."});
  const n = shown.length;
  const qn = Math.ceil(n / PER_QUESTION);
  const questions = [];
  let at = 0;
  for (let i = 0; i < qn; i++) {
    const size = Math.floor(n / qn) + (i < n % qn ? 1 : 0);
    questions.push({
      header: qn > 1 ? `Follow-ups ${i + 1}` : "Follow-ups",
      question: qn > 1 ? `Which follow-ups should be filed? (${i + 1}/${qn})` : "Which follow-ups should be filed?",
      multiSelect: true,
      options: shown.slice(at, at + size).map((o) => ({ label: o.label, description: o.description })),
    });
    at += size;
  }
  return { questions, overflow, metadata: { source: DIALOG_ID } };
}

module.exports = { combine, result, singleOption, layout };
