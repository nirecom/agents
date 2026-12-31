#!/usr/bin/env node
"use strict";
// /refactor-prompts as printed directives (#3331): the scan, the filter on the judge's edits, the deferred section.
//   start
//   edits --input <the judge's JSON {edits: [...]}>
//   deferred [--input <json list {file, line}: the edits the Edit tool refused>]

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");

const { need, stop, step, line, oneLine, isObject, isText } = F;
const SCAN = "bin/refactor-prompts/index.sh";
const MAX_EDITS = 200;
const EDITS = ["delete", "category-rewrite"];
const HEADING = "## Deferred regions (human review required)";
const NO_REGIONS = 'echo "<<REFACTOR_PROMPTS_NO_HOTREGIONS>>"';

const keyOf = (e) => JSON.stringify([e.file, e.line]);

function writeFile(c, suffix, text) {
  const file = `${c.plansDir}/${c.sid}-${suffix}`;
  try {
    fs.writeFileSync(file, text);
  } catch (e) {
    stop(`${file} cannot be written: ${e.message}`);
  }
  return file;
}

function regionsOf(out) {
  let report;
  try {
    report = JSON.parse(out);
  } catch (e) {
    return stop(`${SCAN} printed no JSON: ${e.message}`);
  }
  if (!isObject(report) || !Array.isArray(report.hot_regions)) stop(`${SCAN} printed no hot_regions list`);
  return report.hot_regions;
}

function start(c) {
  c.save({ at: "start" });
  const r = c.cli(SCAN, []);
  if (r.code !== 0) stop(F.whyOf(SCAN, r));
  const regions = regionsOf(r.out);
  const scan = writeFile(c, "refactor-prompts-scan.json", r.out);
  if (regions.length === 0) return c.answer("run", [F.run(NO_REGIONS)], { hint: "Then go to /worktree-end." });
  c.save({ at: "scanned", files: [...new Set(regions.filter(isObject).map((x) => x.file).filter(isText))] });
  return c.answer("judge", [line("SCAN_FILE", scan),
    step("Dispatch the refactor-prompts-judge subagent as the skill says, and save the JSON it returns to a file."),
    c.then("edits", "--input <that file>")]);
}

// An edit the Edit tool could not apply as written is left to a human.
function settle(e) {
  const usable = isText(e.old_text) && (e.verdict === "delete" || typeof e.new_text === "string");
  if (e.verdict === "defer" || usable) return e.verdict === "delete" ? { ...e, new_text: "" } : e;
  return { ...e, verdict: "defer", reason: `the ${e.verdict} came without its texts` };
}

function edits(c) {
  const s = c.load();
  need(Array.isArray(s.files), "there is no scan to compare the edits with; begin again at start");
  const { edits: list } = c.json("the judge's JSON with its edits list");
  need(Array.isArray(list) && list.every(isObject), "the --input file must hold {edits: [objects]}");
  const inside = list.filter((e) => s.files.includes(e.file) && [...EDITS, "defer"].includes(e.verdict));
  if (inside.length > MAX_EDITS) process.stderr.write(`refactor-prompts: ${inside.length - MAX_EDITS} edits over the limit of ${MAX_EDITS} were dropped\n`);
  const kept = inside.slice(0, MAX_EDITS).map(settle);
  const apply = kept.filter((e) => e.verdict !== "defer");
  const deferred = kept.filter((e) => e.verdict === "defer");
  const file = writeFile(c, "note-refactor-prompts-edits.json", `${JSON.stringify(apply, null, 2)}\n`);
  c.save({ at: "edited", files: s.files, edits: apply, deferred });
  return c.answer("edit", [line("EDITS_FILE", file), line("DEFERRED", deferred.length),
    step("Apply each entry of EDITS_FILE in order with Edit(old_text, new_text); note the file and line of each one the Edit tool refuses."),
    step("Run /commit-push."),
    c.then("deferred", "[--input <a JSON list of {file, line}, one per refused edit>]", deferred.length ? "Then run" : "Only when an edit was refused, run")],
  { hint: "Report a warning on stderr to the user." });
}

const shownPath = (file) => {
  const root = `${F.ROOT.replace(/\\/g, "/")}/`;
  return file.startsWith(root) ? file.slice(root.length) : file;
};
const entry = (e) => [`- \`${oneLine(shownPath(e.file))}:${oneLine(e.line)}\`: ${oneLine(e.reason) || "no reason given"}`,
  ...String(e.context_excerpt ?? "").split(/[\r\n\u2028\u2029]+/).filter((l) => l.trim() !== "").map((l) => `  > ${l}`)].join("\n");

// withSection(body, section): the section takes the place of the one a former run left, or goes last.
function withSection(body, section) {
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trimEnd() === HEADING);
  if (at < 0) return `${[body.trimEnd(), section].filter(Boolean).join("\n\n")}\n`;
  const after = lines.slice(at + 1);
  const end = after.findIndex((l) => /^##? /.test(l));
  const parts = [lines.slice(0, at).join("\n"), section, end < 0 ? "" : after.slice(end).join("\n")];
  return `${parts.map((p) => p.trimEnd()).filter(Boolean).join("\n\n")}\n`;
}

function prBody() {
  const r = F.exec("gh", ["pr", "view", "--json", "body"]);
  if (r.code !== 0) stop(F.whyOf("gh pr view", r));
  try {
    const { body } = JSON.parse(r.out);
    if (typeof body === "string") return body;
  } catch { /* reported below */ }
  return stop("gh pr view printed no pull request body");
}

function deferred(c) {
  const s = c.load();
  need(s.at === "edited" && Array.isArray(s.edits) && Array.isArray(s.deferred), "the edits were not filtered yet; run --at edits first");
  if (c.input !== undefined) {
    const list = F.parseInput(c.input, "the --input file");
    need(Array.isArray(list) && list.every(isObject), "the --input file must hold a JSON list of {file, line}");
    const known = new Set([...s.edits, ...s.deferred].map(keyOf));
    need(list.every((e) => known.has(keyOf(e))), "a refused edit is not in EDITS_FILE");
    const refused = new Set(list.map(keyOf));
    s.deferred.push(...s.edits.filter((e) => refused.has(keyOf(e))));
    s.edits = s.edits.filter((e) => !refused.has(keyOf(e)));
    c.save(s);
  }
  if (s.deferred.length === 0) return c.answer("done", [], { hint: "Nothing was deferred; go to /worktree-end." });
  const text = withSection(prBody(), [HEADING, "", ...s.deferred.map(entry)].join("\n"));
  const file = writeFile(c, "note-refactor-prompts-pr-body.md", text);
  return c.answer("run", [F.run(`gh pr edit --body-file ${F.q(file)}`)], { hint: "Then go to /worktree-end." });
}

F.runDriver({
  name: "refactor-prompts",
  file: "skills/refactor-prompts/scripts/refactor-prompts-driver.js",
  points: {
    start: { run: start },
    edits: { input: "text", run: edits },
    deferred: { input: "text?", run: deferred },
  },
}, process.argv.slice(2));
