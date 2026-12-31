#!/usr/bin/env node
"use strict";
// /update-docs as printed directives (#3331). It reads the project of the current directory and edits nothing there.
//   start
//   promote --input <file: {related: [{term, link}], translations: {<term>: <text>}}>
//     translations only when TRANSLATE_TO names a language

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../bin/lib/skill-driver/frame");
const { stepGate } = require("../../../bin/lib/skill-driver/step-gate");
const { checkout } = require("../../../bin/lib/skill-driver/release");
const { repoVisibilityOf } = require("../../../hooks/lib/is-private-repo");

const { step, run, line, tool, need, stop, oneLine, isObject, isText } = F;
const LANG = "bin/glossary-definition-lang";
const PLAN_PATH = "bin/plan-artifact-path";
const CONFIG = "bin/get-config-var";

function store(file, text) {
  try {
    fs.writeFileSync(file, text);
  } catch (e) {
    stop(`${path.basename(file)} cannot be stored: ${e.message}`);
  }
  return file;
}

function changes(c, top) {
  const parts = [["diff"], ["diff", "--cached"], ["log", "--oneline", "-20"]].map((args) => {
    const r = F.exec("git", args, { cwd: top });
    need(r.code === 0, `git ${args.join(" ")} failed: ${oneLine(r.err)}`);
    return `# git ${args.join(" ")}\n${r.out}\n`;
  });
  return store(`${c.plansDir}/${c.sid}-update-docs-changes.txt`, parts.join(""));
}

function read(c, rel, args) {
  const r = c.cli(rel, args);
  if (r.code !== 0 || r.out.trim() === "") stop(F.whyOf(rel, r));
  return r.out.trim();
}

// The docs step has no audit to wait for: whatever is neither ask nor proceed ends the skill.
function gate(c) {
  try {
    return stepGate(c, "docs");
  } catch (e) {
    if (typeof e.action === "string") e.action = "stop";
    throw e;
  }
}

// CHANGELOG.md is staged when it exists or, in a public repository, will be created; git add fails on a missing path.
function delivery(c, top) {
  const off = c.cli(CONFIG, ["--is-off", "ENFORCE_WORKTREE", "on"]).code === 0;
  const visibility = repoVisibilityOf(top) || "unknown";
  const only = visibility === "unknown" ? " when=the-repo-is-public" : "";
  const add = (files) => run(`git -C ${F.q(top)} add ${files}`);
  const head = line("REPO_VISIBILITY", visibility);
  if (!off) return { head: [head, line("NOTES_FILE", `${top}/WORKTREE_NOTES.md`)], how: "UD-8a and UD-8b", add: add("docs/ README.md") };
  const changelog = visibility === "public" || fs.existsSync(path.join(top, "CHANGELOG.md"));
  return {
    head: [head, line("DISPATCH", "doc-append mode=history seq=1"), visibility !== "private" && line("DISPATCH", `doc-append mode=changelog seq=2${only}`)],
    how: "UD-9a and UD-9b", add: add(`docs/ README.md${changelog ? " CHANGELOG.md" : ""}`),
  };
}

function start(c) {
  const { wt: top } = checkout();
  const file = changes(c, top);
  const intent = read(c, PLAN_PATH, ["--step", "clarify_intent", "--session", c.sid]);
  const lang = (/^TRANSLATE_TO=(\S+)/m.exec(read(c, LANG, ["--repo", top])) || [])[1];
  if (!lang) stop(`${LANG} printed no TRANSLATE_TO`);
  const { action, shown } = gate(c);
  const way = delivery(c, top);
  c.save({ top, intent, lang });
  const payload = `{"related": [{"term", "link"}]${lang === "none" ? "" : ", \"translations\": {<term>: <text>}"}}`;
  return c.answer("judge", [
    line("CHANGES_FILE", file), line("INTENT_MD", intent), line("TRANSLATE_TO", lang), shown,
    action === "ask" && line("ASK_ID", "update-docs.proposal-approve"), way.head,
    step(`Carry out UD-2 to UD-5 of the skill; ${action === "ask" ? "ask with AskUserQuestion, metadata.source = the ASK_ID value, and edit only after the approval" : "show the proposal and go on without waiting"}.`),
    c.then("promote", "--input <file>", `When the proposal promotes a glossary row, write ${payload} with one related entry per add row, before any other edit, and run`),
    step(`Apply the other edits, then carry out UD-6, UD-7, ${way.how}.`),
    way.add,
  ]);
}

function promote(c) {
  const { top, intent, lang } = c.load();
  const { related, translations } = c.json("{related, translations}");
  need([top, intent, lang].every(isText), "the state of update-docs is broken; begin again at start");
  need(Array.isArray(related) && related.every((r) => isObject(r) && isText(r.term) && isText(r.link)), "related must be a list of {term, link}");
  let file;
  if (lang !== "none") {
    need(isObject(translations) && Object.values(translations).every(isText), `translations must hold the approved ${lang} definitions by term`);
    file = store(`${c.plansDir}/${c.sid}-update-docs-translations.json`, JSON.stringify(translations));
  }
  const pairs = related.flatMap(({ term, link }) => ["--related", `${term}=${link}`]);
  return c.answer("run", [run(tool("bin/glossary-promote", intent, top, ...pairs, { "--translated-definitions": file }))],
    { hint: "Go on with the step after the promotion." });
}

F.runDriver({
  name: "update-docs",
  file: "skills/update-docs/scripts/update-docs-driver.js",
  points: { start: { run: start }, promote: { input: "text", run: promote } },
}, process.argv.slice(2));
