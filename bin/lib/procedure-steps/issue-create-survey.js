"use strict";
// The issue-create-survey-worker subagent's survey of a proposed issue (#3331):
// start -> search -> hits -> relations -> artifact -> end. The gh searches are printed, so that they stay in the transcript.
const { step, run, cont, line, tool, ownFile, q, need, isObject, isText } = require("./lib/core");

const RETRIES = 3;
const MAX_CANDIDATES = 25;
const RECENT_DAYS = 30;
const MODES = { 0: "batched", 3: "partial", 4: "unavailable" };

const isIssue = (n) => Number.isInteger(n) && n > 0;
const isWords = (v) => Array.isArray(v) && v.length > 0 && v.length <= 5 && v.every(isText);
const unique = (list) => [...new Set(list)];
const reply = (status, artifact, summary) => [
  line("STATUS", status), line("ARTIFACT_PATH", artifact), line("SUMMARY", summary),
  step("Respond with exactly three lines: `status:` with STATUS, `summary:` with SUMMARY and `artifact_path:` with ARTIFACT_PATH."),
];

function searches(repo, kw, st) {
  const list = (state, limit, search) => run(`gh issue list --repo ${q(repo)} --state ${state} --limit ${limit} --search ${q(search)}`);
  const since = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [k, s] = [kw.join(" "), st.join(" ")];
  return [list("all", 50, k), list("all", 50, s), list("open", 200, `created:>=${since}`), list("open", 50, s), list("closed", 50, k), list("closed", 50, s)];
}

const inspect = (c, state, numbers) => c.go("relations", [
  ...numbers.map((n) => run(`gh issue view ${n} --repo ${q(state.repo)} --json number,title,body,state,labels`)),
  run(tool("bin/github-issues/candidate-relations.sh", state.repo, numbers.join(","))),
], "The last RUN line exits 0, 3 or 4 in normal use: keep its stdout array and pass its exit code.");

module.exports = { points: {
  start: {
    input: "json", inputNote: "the JSON object of your prompt (title, background, changes, target_repo, artifact_dir, closes_issues)",
    run(c) {
      const i = c.input;
      need(isObject(i) && isText(i.title) && typeof i.background === "string" && typeof i.changes === "string", "the input needs title, background and changes");
      need(isText(i.artifact_dir), "the input needs artifact_dir");
      need(typeof i.target_repo === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(i.target_repo), "target_repo must be owner/repo");
      const closes = i.closes_issues === undefined || i.closes_issues === null ? [] : i.closes_issues;
      need(Array.isArray(closes) && closes.every(isIssue), "closes_issues must be a list of issue numbers");
      c.save({ repo: i.target_repo, dir: i.artifact_dir, closes: unique(closes), retries: 0 });
      return c.go("search", [
        step("From title, background and changes extract kw: 3-5 significant tokens (nouns/verbs/identifiers, no stopwords)."),
        step("From the same text extract st: 3-5 symptom-level tokens (behaviors, affected outputs/artifacts, feature area)."),
      ]);
    },
  },
  search: {
    input: "json", inputNote: "JSON {\"kw\": [tokens], \"st\": [tokens]}",
    run(c) {
      const state = c.load();
      need(isObject(c.input) && isWords(c.input.kw) && isWords(c.input.st), "kw and st must be lists of 1 to 5 tokens");
      return c.go("hits", searches(state.repo, c.input.kw, c.input.st), "Run them in parallel where possible.");
    },
  },
  hits: {
    input: "json", inputNote: "JSON {\"numbers\": [every issue number found, most relevant first]}",
    run(c) {
      const state = c.load();
      need(isObject(c.input) && Array.isArray(c.input.numbers) && c.input.numbers.every(isIssue), "numbers must be a list of issue numbers");
      const found = unique(c.input.numbers);
      if (found.length > 0) {
        const rest = found.filter((n) => !state.closes.includes(n)).slice(0, MAX_CANDIDATES);
        return inspect(c, state, unique([...found.filter((n) => rest.includes(n) || state.closes.includes(n)), ...state.closes]));
      }
      if (state.retries < RETRIES) {
        c.save({ ...state, retries: state.retries + 1 });
        return c.go("search", [step("Drop the most specific token of kw, then of st, and search again.")]);
      }
      if (state.closes.length > 0) return inspect(c, state, state.closes);
      return c.done(reply("no_candidates", "(none)", "verdict=none; 0 candidates inspected"));
    },
  },
  relations: {
    results: Object.keys(MODES), resultNote: "exit code of candidate-relations.sh: 0|3|4",
    run(c) {
      const state = c.load();
      const closes = state.closes.length > 0 ? `true for ${state.closes.join(", ")}, else false` : "false";
      return c.go("artifact", [
        line("RELATIONS_MODE", MODES[c.result]), line("ARTIFACT_DIR", state.dir), line("TARGET_REPO", state.repo),
        step(`Read ${ownFile("skills/_shared/issue-verdict-cascade.md")}; decide the verdict and take same_fix as it defines. Never use severity or body for the verdict.`),
        step("Write JSON to ARTIFACT_DIR/<session_id or timestamp>-issue-create-survey.json with every key of the steps below, using the default shown when there is no value."),
        step(`"schema_version": 3, "target_repo": TARGET_REPO, "relations_mode": RELATIONS_MODE, "reason": "<one sentence>" in the terminology (not the language) of the TERMS line of ${ownFile("hooks/lib/lang-directives.txt")} and of the Writer directives in ${ownFile("skills/_shared/combined-glossary.md")}.`),
        step("\"proposal\": {\"title\", \"background\", \"changes\"}: the input verbatim, plus \"severity\" / \"body\" when given."),
        step("\"verdict\": \"none|reopen|sub-of|make-parent|sibling|fix-in-session\", \"same_fix\": true or false, \"target\": null (default), a candidate number, or a candidate's parent number for IC-C2."),
        step("\"children\": [], \"related\": [], \"relation_errors\": [] (the unresolved candidate numbers)."),
        step(`"candidates": []: every inspected issue merged with the array of candidate-relations.sh, each {"number", "title", "state": "open|closed" (lowercase), "labels": [], "body", "relation_status": "resolved|unresolved", "parent_number": null or a number, "parent_is_meta": false, "has_sub_issues": false, "closes_session": ${closes}}.`),
      ]);
    },
  },
  artifact: {
    input: "json", inputNote: "the JSON file you wrote",
    run(c) {
      c.load();
      need(isObject(c.input) && c.input.schema_version === 3 && isText(c.input.verdict) && Array.isArray(c.input.candidates), "the artifact needs schema_version 3, verdict and candidates");
      return c.done([cont(`chmod 600 ${q(c.inputPath)}`),
        ...reply("complete", c.inputPath, `verdict=${c.input.verdict}; ${c.input.candidates.length} candidates inspected`)]);
    },
  },
} };
