"use strict";
// Which candidates are companions of the primary issue, why, and in what order. Pure functions.
// Issue: {number, title, body, comments: [string], state, labels: [string], parent}; parent is {number, repo},
// null (none) or undefined (could not be read).

const META_LABEL = "meta";
const KW_MIN_LENGTH = 4;
const KW_MIN_WORDS = 2;

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniqueSorted = (items) => [...new Set(items)].sort(byCodePoint);
const textOf = (issue) => [issue.body, ...issue.comments].join("\n");

// ASCII only: a Unicode lower-casing would turn other letters into ASCII ones.
const normalizedTitle = (title) => String(title).replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/[^a-z0-9_-]/g, " ");

// Two steps, not one regex: `[\w./-]+\.(ext)` backtracks quadratically over a long run of path characters.
function extractFileNames(text) {
  const names = [];
  for (const [run] of String(text).matchAll(/[A-Za-z0-9_./-]+/g)) {
    let end = 0;
    for (const m of run.matchAll(/\.(?:json|js|ts|sh|py|md|yaml|yml|go|rb)/g)) {
      if (m.index > 0) end = m.index + m[0].length;
    }
    if (end > 0) names.push(run.slice(run.lastIndexOf("/", end - 1) + 1, end));
  }
  return uniqueSorted(names);
}

// referencedNumbers(issue) -> the numbers of its #N references, in order of appearance.
function referencedNumbers(issue) {
  return [...new Set([...textOf(issue).matchAll(/#([0-9]+)/g)].map((m) => Number(m[1])))];
}

function titleIdentifiers(title, identifiers) {
  const padded = ` ${normalizedTitle(title)} `;
  return uniqueSorted(identifiers.filter((id) => id !== "" && padded.includes(` ${id} `)));
}

function kwWords(title, identifiers) {
  const known = new Set(identifiers);
  return uniqueSorted(normalizedTitle(title).split(" ")
    .filter((w) => w.length >= KW_MIN_LENGTH && !/^[0-9]+$/.test(w) && !known.has(w)));
}

// The most specific first, as the search budget may not cover them all.
function searchTerms(matchedIdentifiers) {
  const joined = (id) => (/[-_]/.test(id) ? 0 : 1);
  return [...matchedIdentifiers].sort((a, b) => joined(a) - joined(b) || b.length - a.length || byCodePoint(a, b));
}

function siblingState(primaryParent, candidateParent) {
  if (primaryParent === undefined || candidateParent === undefined) return "unknown";
  if (primaryParent === null || candidateParent === null) return "not-sibling";
  const same = primaryParent.number === candidateParent.number
    && String(primaryParent.repo).toLowerCase() === String(candidateParent.repo).toLowerCase();
  return same ? "sibling" : "not-sibling";
}

function reasonsOf(primary, candidate, identifiers) {
  const tags = [];
  if (referencedNumbers(primary).includes(candidate.number)) tags.push("xref");
  const inCandidate = new Set(titleIdentifiers(candidate.title, identifiers));
  const shared = titleIdentifiers(primary.title, identifiers).filter((id) => inCandidate.has(id));
  tags.push(...shared.map((id) => `ident:${id}`));
  if (shared.length > 0 && siblingState(primary.parent, candidate.parent) === "sibling") tags.push(`sibling-of:#${primary.parent.number}`);
  const candidateFiles = new Set(extractFileNames(textOf(candidate)));
  tags.push(...extractFileNames(textOf(primary)).filter((f) => candidateFiles.has(f)).map((f) => `file:${f}`));
  const candidateWords = new Set(kwWords(candidate.title, identifiers));
  const words = kwWords(primary.title, identifiers).filter((w) => candidateWords.has(w)).length;
  if (words >= KW_MIN_WORDS) tags.push(`kw:${words}`);
  return tags;
}

const isWeakOnly = (tags) => tags.length > 0 && tags.every((t) => t.startsWith("ident:") || t.startsWith("kw:"));

// isIneligible(primary, candidate, exclude) — true for an issue no reason can make a companion.
function isIneligible(primary, candidate, exclude) {
  return candidate.number === primary.number || exclude.includes(candidate.number) || candidate.state !== "OPEN"
    || candidate.labels.includes(META_LABEL) || Boolean(primary.parent && primary.parent.number === candidate.number);
}

function evaluate({ primary, candidates, identifiers, exclude }) {
  return candidates.filter((c) => !isIneligible(primary, c, exclude))
    .map((c) => ({
      number: c.number, title: String(c.title).replace(/[\t\r\n]/g, ""), reasons: reasonsOf(primary, c, identifiers),
      state: c.state, sibling: siblingState(primary.parent, c.parent),
    }))
    .filter((r) => r.reasons.length > 0 && !isWeakOnly(r.reasons))
    .sort((a, b) => b.reasons.length - a.reasons.length || a.number - b.number);
}

module.exports = {
  extractFileNames, referencedNumbers, kwWords, titleIdentifiers, searchTerms, siblingState, reasonsOf, isWeakOnly, isIneligible, evaluate,
};
