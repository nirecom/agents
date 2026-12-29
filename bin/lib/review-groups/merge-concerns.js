"use strict";
// bin/lib/review-groups/merge-concerns.js — the "## Concern Delta" sections of several answers as one (#3337 Step 14).
// Which lines count as a concern follows bin/lib/concern-ledger/parse.sh, which reads the result.

const { CliError } = require("./cli");

const SEVERITIES = ["LOW", "MEDIUM", "HIGH"];

const norm = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();
const higherSeverity = (a, b) => (SEVERITIES.indexOf(b) > SEVERITIES.indexOf(a) ? b : a);
const alsoRaisedBy = (groups) => (groups.length > 1 ? ` (also raised by group ${groups.slice(1).join(", ")})` : "");

// splitDelta(lines) -> { body, section }; section is null when the answer has none.
function splitDelta(lines) {
  const body = [];
  let section = null;
  let isInside = false;
  for (const line of lines) {
    if (/^##\s+Concern Delta\s*$/.test(line)) {
      section = section || [];
      isInside = true;
    } else if (isInside && /^##\s+(HIGH|MEDIUM|LOW)\s*$/.test(line)) continue;
    else {
      if (/^##\s/.test(line)) isInside = false;
      (isInside ? section : body).push(line);
    }
  }
  return { body, section };
}

function parseConcern(line) {
  const m = /^\s*(?:[-*]\s+)?\[(HIGH|MEDIUM|LOW)\]\s*(-|C\d+)\s*\|([^|#]*)#([^|]*)\|([^|]*)\|(.*)$/.exec(line);
  if (!m || norm(m[5]) === "" || norm(m[6]) === "") return null;
  const [file, anchor, category, text] = m.slice(3).map((s) => s.trim());
  const place = [norm(file.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "")), norm(anchor), norm(category)].join("|");
  return { severity: m[1], id: m[2], file, anchor, category, text, place };
}

// readAnswer(lines, group) — an answer that neither lists a concern nor says "(none)" fails the merge: the review
// loop would take the missing list for an approval.
function readAnswer(lines, group) {
  const { body, section } = splitDelta(lines);
  const candidates = (section || body.filter((l) => /^\s*(?:[-*]\s+)?\[(HIGH|MEDIUM|LOW)\]/.test(l)))
    .filter((l) => l.trim() !== "" && l.trim() !== "(none)");
  if (candidates.length === 0 && !(section || body).some((l) => l.trim() === "(none)")) {
    throw new CliError(1, `group ${group} gave no concern list`);
  }
  return {
    group,
    body,
    concerns: candidates.map(parseConcern).filter(Boolean),
    kept: candidates.filter((line) => !parseConcern(line)),
  };
}

// crowdedPlaces(read) — the places where one group lists several concerns: there the place alone does not tell
// which of them another group means.
function crowdedPlaces(read) {
  return new Set(read.flatMap(({ concerns }) => {
    const places = concerns.map((c) => c.place);
    return places.filter((place, i) => places.indexOf(place) !== i);
  }));
}

function mergeInto(merged, concern, group, crowded) {
  const others = merged.filter((c) => !c.groups.includes(group));
  const isSameText = (c) => norm(c.text) === norm(concern.text);
  const same = others.find((c) => c.id !== "-" && c.id === concern.id)
    || others.find((c) => c.place === concern.place && (c.id === "-" || concern.id === "-")
      && (!crowded.has(c.place) || isSameText(c)));
  if (!same) {
    merged.push({ ...concern, groups: [group] });
    return;
  }
  same.groups.push(group);
  if (same.id === "-") same.id = concern.id;
  same.severity = higherSeverity(same.severity, concern.severity);
}

const concernLine = ({ severity, id, file, anchor, category, text, groups }) =>
  `[${severity}] ${id} | ${file}#${anchor} | ${category} | ${text}${alsoRaisedBy(groups)}`;

function mergeConcernDeltas(answers) {
  const read = answers.map((lines, i) => readAnswer(lines, i + 1));
  if (read.length === 1) return answers[0];
  const crowded = crowdedPlaces(read);
  const merged = [];
  for (const { group, concerns } of read) {
    for (const concern of concerns) mergeInto(merged, concern, group, crowded);
  }
  const kept = read.flatMap((r) => r.kept);
  const hasFinding = merged.length > 0 || kept.some((l) => !l.trim().startsWith("[NOT-CONCERN]"));
  return [
    ...read.flatMap(({ group, body }) => [`### Group ${group}`, "", ...body, ""]),
    "## Concern Delta",
    "",
    ...merged.map(concernLine),
    ...kept,
    ...(hasFinding ? [] : ["(none)"]),
  ];
}

module.exports = { mergeConcernDeltas, parseConcern, concernLine, splitDelta, norm, higherSeverity, alsoRaisedBy };
