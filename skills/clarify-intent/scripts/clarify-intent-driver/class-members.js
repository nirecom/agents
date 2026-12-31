"use strict";
// The candidate class members of both survey artifacts, one entry per name, the higher triage first (clarify-intent-driver.js).

const { planText } = require("./common");

const VALID = "## Verified Claims";
const HEADING = "## Candidate class members";
const TRIAGES = ["MUST", "OPTIONAL", "NA"];
const DEFAULTED = "legacy survey artifact — no triage proposed; defaulted to OPTIONAL";

const isValidSurvey = (text) => text !== null && text.includes(VALID);
const invalidSurveys = (c) => ["code", "history"].filter((kind) => !isValidSurvey(planText(c, `survey-${kind}`)));

function membersOf(text) {
  const lines = text.split(/\r?\n/);
  const from = lines.findIndex((l) => l.trimEnd() === HEADING) + 1;
  const members = [];
  for (const l of from > 0 ? lines.slice(from) : []) {
    if (/^## /.test(l)) break;
    const named = /^- ([^:]+):\s*(.*)$/.exec(l);
    const triaged = /^\s+proposed triage:\s*(MUST|OPTIONAL|NA)\b\s*(?:[—:-]+\s*)?(.*)$/.exec(l);
    if (named) members.push({ name: named[1].trim(), description: named[2].trim(), triage: "OPTIONAL", whys: [DEFAULTED] });
    else if (triaged && members.length > 0) Object.assign(members[members.length - 1], { triage: triaged[1], whys: triaged[2].trim() ? [triaged[2].trim()] : [] });
  }
  return members;
}

// classMembers(c) -> [{name, description, triage, whys}], MUST before OPTIONAL before NA, each in its first-seen order.
function classMembers(c) {
  const byName = new Map();
  const rank = (m) => TRIAGES.indexOf(m.triage);
  for (const text of [planText(c, "survey-code"), planText(c, "survey-history")].filter(isValidSurvey)) {
    for (const m of membersOf(text)) {
      const seen = byName.get(m.name);
      if (!seen) byName.set(m.name, m);
      else Object.assign(seen, { triage: rank(m) < rank(seen) ? m.triage : seen.triage, whys: [...new Set([...seen.whys, ...m.whys])] });
    }
  }
  return [...byName.values()].sort((a, b) => rank(a) - rank(b));
}

module.exports = { classMembers, invalidSurveys };
