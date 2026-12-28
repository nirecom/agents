"use strict";

// Plan side of `consult` (#3198): combine the PM and session judgments into options, and lay the
// options out as the AskUserQuestion dialog. Accepted PM statements win; the session's statements
// cover the keys the PM left; a session group cut to one key becomes single; anything else is single.

const { APPROVAL_LABEL_MAX_CHARS } = require("../../../hooks/lib/finding-approval");
const { isJapanese, fit, distinctLabels } = require("../../lib/filing-dialog");
const { FINAL_LIST_CAP } = require("../groups");
const { BASIS } = require("./reply");

const DIALOG_ID = "notes-promotion.final-list";
const PER_QUESTION = 4;
const DESCRIPTION_MAX = 400;
const SEVERITY_RANK = { "not-defect": 0, low: 1, medium: 2, high: 3 };
const rank = (s) => SEVERITY_RANK[String(s || "").toLowerCase()] || 0;
const EN = { header: "Follow-ups", question: "Which follow-ups should be filed?", none: "File none", noneWhy: "Do not file this follow-up." };
// lang-check: ignore -- the JA strings are user-facing dialog text shown when CONV_LANG is Japanese.
const JA = { header: "後続の所見", question: "どの所見を issue として起票しますか?", none: "起票しない", noneWhy: "この所見は起票しません。" };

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
      keys: unit.keys, label: fit(members[0].title, "", APPROVAL_LABEL_MAX_CHARS),
      description: fit(`${severity || "unknown"}: ${members[0].title}`, "", DESCRIPTION_MAX),
      severity, placement: null, issueCreateArgs: args,
    };
  }
  const where = unit.placement ? ` (${unit.placement.kind} #${unit.placement.number})` : "";
  return {
    keys: unit.keys,
    label: fit(`${unit.cls}: ${members[0].title}`, "",APPROVAL_LABEL_MAX_CHARS),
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

// layout(options) -> { dialog, overflow, selections }: dialog is what issueDialog takes, <= 4 questions of 2..4
// options each; selections gives the /issue-create arguments of each shown label. An item cut into the overflow is not shown, so no approval or shown key covers it.
function layout(options) {
  const words = isJapanese() ? JA : EN;
  const listed = options.slice(0, FINAL_LIST_CAP);
  const overflow = options.slice(FINAL_LIST_CAP).map((o) => ({ keys: o.keys, label: o.label }));
  const all = listed.length === 1 ? [...listed, { keys: null, label: words.none, description: words.noneWhy }] : listed;
  const qn = Math.ceil(all.length / PER_QUESTION);
  const groups = [];
  for (let i = 0, at = 0; i < qn; i++) {
    const size = Math.floor(all.length / qn) + (i < all.length % qn ? 1 : 0);
    groups.push(all.slice(at, at + size));
    at += size;
  }
  const labels = distinctLabels(groups.map((g) => g.map((o) => o.label)));
  const titleOf = (o, label) => (label === o.label ? o.description : `${label} — ${o.description}`);
  return {
    dialog: {
      dialogId: DIALOG_ID,
      questions: groups.map((g, i) => ({
        header: qn > 1 ? `${words.header} ${i + 1}` : words.header,
        question: qn > 1 ? `${words.question} (${i + 1}/${qn})` : words.question,
        multiSelect: true,
        options: g.map((o, j) => ({ label: labels[i][j], description: o.description })),
      })),
      approvals: groups.map((g) => g.map((o) => ({ approve: o.keys !== null, keys: o.keys }))),
      shown: groups.flatMap((g, i) => g.map((o, j) => ({ title: titleOf(o, labels[i][j]), keys: o.keys }))).filter((s) => s.keys !== null),
      shownKeys: listed.flatMap((o) => o.keys),
    },
    overflow,
    selections: groups.flatMap((g, i) => g.map((o, j) => ({ label: labels[i][j], issueCreateArgs: o.issueCreateArgs })))
      .filter((s) => s.issueCreateArgs),
  };
}

module.exports = { combine, result, singleOption, layout };
