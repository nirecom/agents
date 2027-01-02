"use strict";
// Notice of the early pre-commit check (#3085): violations grouped by who can mend them, what could
// not be confirmed, and the way out. Its input is already free of detected values (full-report/mask.js);
// nothing here reads a staged file again.

const { HOOK_OUTPUT_MAX_BYTES } = require("../lib/hook-output-budget");

const TEST_WRITER = "test-writer";
const MAIN = "main conversation";
const DOCS = "/update-docs";
const CODE = "write_code";
const OWNERS = [TEST_WRITER, MAIN, DOCS, CODE];

const SHORT_LINE_CHARS = 300;
const NOTE_RE = /^Note: /;
const REGISTRY_RE = /^(?:bin\/check-[^/]+\/[^/]+\.(?:json|txt)|tests\/[^/]+\.(?:tsv|txt))$/;
const DOCS_RE = /^(?:docs\/|(?:README|CHANGELOG)\.md$)/;
const WORD_RE = /[^\s:'"`()[\]{},;]+/g;
const FILE_RE = /^[\w@-][\w.@-]*(?:\/[\w.@-]+)*\.[A-Za-z]\w*$/;
const PATH_RE = /^[\w@-][\w.@-]*(?:\/[\w.@-]+)+$/;
const EXEC_BIT_FIX = "  Fix: git add --chmod=+x <file> (stages the bit in the real index)";

// pathIn(text) -> the first word that is a repository path, or null.
function pathIn(text) {
  const words = text.replace(/\\/g, "/").match(WORD_RE) || [];
  return words.find((w) => FILE_RE.test(w)) || words.find((w) => PATH_RE.test(w)) || null;
}

function ownerOf(name, text) {
  const file = pathIn(text);
  if (name.includes("check-root-names") || !file || REGISTRY_RE.test(file)) return MAIN;
  if (file.startsWith("tests/")) return TEST_WRITER;
  return DOCS_RE.test(file) ? DOCS : CODE;
}

// groupByOwner(violations) -> [{ owner, count, lines }], owners without a violation left out.
function groupByOwner(violations) {
  const groups = new Map(OWNERS.map((owner) => [owner, { owner, count: 0, lines: [] }]));
  for (const { name, messages } of violations) {
    const touched = new Set();
    let owner = MAIN;
    for (const text of messages) {
      if (NOTE_RE.test(text)) {
        groups.get(owner).lines.push(`  ${text}`);
        continue;
      }
      owner = ownerOf(name, text);
      groups.get(owner).count += 1;
      groups.get(owner).lines.push(`- [${name}] ${text}`);
      touched.add(owner);
    }
    if (name === "sh-exec-bit") for (const o of touched) groups.get(o).lines.push(EXEC_BIT_FIX);
  }
  return [...groups.values()].filter((g) => g.count > 0);
}

function headOf({ step, stop, voided, count }) {
  const lines = [];
  if (stop) lines.push(`[early pre-commit check] Stopped at the ${step} boundary: the commit would be blocked by ${count} violation(s).`);
  else if (count > 0) lines.push(`[early pre-commit check] Let through at the ${step} boundary with ${count} accepted violation(s).`);
  else lines.push(`[early pre-commit check] Let through at the ${step} boundary, but not everything could be checked.`);
  if (voided) lines.push(`The earlier approval no longer holds: ${voided}.`);
  return lines;
}

function tailOf({ step, stop, key, count }) {
  const gate = "The commit gate does not read an approval: mend the violations, or use each check's own way out, before the commit.";
  if (!stop) return count > 0 ? ["", gate] : [];
  return [
    "",
    "Hand each group to its owner, then repeat the call. Only if the user accepts the violations as they are, emit on its own:",
    `echo "<<WORKFLOW_EARLY_CHECK_ACCEPTED: step=${step} key=${key} <reason>>>"`,
    `The approval holds for this set of violations and one passage of the ${step} boundary. ${gate}`,
  ];
}

const shorten = (line) => (line.length > SHORT_LINE_CHARS ? `${line.slice(0, SHORT_LINE_CHARS)}...` : line);

function wholeBody(groups, unconfirmed) {
  const lines = groups.flatMap((g) => ["", `For ${g.owner} (${g.count}):`, ...g.lines]);
  return unconfirmed.length > 0 ? [...lines, "", "Could not be confirmed:", ...unconfirmed.map((u) => `- ${u}`)] : lines;
}

function shortBody(groups, unconfirmed, reportFile) {
  const lines = groups.flatMap((g) => ["", `For ${g.owner} (${g.count}), the first:`, shorten(g.lines[0])]);
  if (unconfirmed.length > 0) lines.push("", `Could not be confirmed (${unconfirmed.length}), the first:`, shorten(`- ${unconfirmed[0]}`));
  return [...lines, "", `Read the whole list in: ${reportFile}`];
}

// buildNotice({ step, stop, key, voided, result, reportFile }) -> { headline, text, whole };
// whole is the full text for reportFile when text had to be shortened, else null.
function buildNotice({ step, stop, key, voided, result, reportFile }) {
  const groups = groupByOwner(result.violations);
  const count = groups.reduce((sum, g) => sum + g.count, 0);
  const head = headOf({ step, stop, voided, count });
  const tail = tailOf({ step, stop, key, count });
  const join = (body) => [...head, ...body, ...tail].join("\n");
  const whole = join(wholeBody(groups, result.unconfirmed));
  if (Buffer.byteLength(whole, "utf8") <= HOOK_OUTPUT_MAX_BYTES) return { headline: head[0], text: whole, whole: null };
  return { headline: head[0], text: join(shortBody(groups, result.unconfirmed, reportFile)), whole };
}

module.exports = { buildNotice };
