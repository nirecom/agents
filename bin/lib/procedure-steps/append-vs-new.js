"use strict";
// Whether a case group goes into an existing test file (#3331): start -> [answer]* -> end.
// bin/find-tests-for-source.sh decides; the rule itself is skills/_shared/test-design/append-vs-new.md.
const { step, line, quoted, need, isObject, isText } = require("./lib/core");
const { entriesWhere } = require("../../../hooks/lib/test-language-registry");

const FINDER = "bin/find-tests-for-source.sh";
const MAX_QUERIES = 50;
const COLUMNS = "query verdict reason target target_lines candidates viable excluded languages shapes time";
const PREFIX = "unsupported-language:";
const CALLERS = ["write-tests", "review-tests"];

const READING = [
  "Choose the language before the destination: with one language listed write the test in it; with more pick the language of the code the test enters through (`rules/test.md` Test Language table). An append target counts only when it is a file in that language; otherwise query again with only the members in that language.",
  "append: leave the target's `# Tests:` line unchanged and only add to its `# Tags:`.",
  "split-then-append: split the target per Pattern A of rules/coding/file-split.md and append to its `<stem>/` fragment.",
  "new: name the file by the `shapes` entry of the chosen language; with reason `time-hard-limit` tag it `dup-group-keep:time-hard-limit`; with reason `runtime-unavailable` create nothing and tell the user that the runtime is not installed here.",
];

function query(c, state) {
  const groups = state.groups.filter((g) => g.length > 0);
  const rows = [];
  for (let i = 0; i < groups.length; i += MAX_QUERIES) {
    const args = groups.slice(i, i + MAX_QUERIES).flatMap((g) => ["--sources", g.join(",")]);
    const out = c.ok(FINDER, ...args, { "--add-lines": String(state.addLines), "--with-language": true, "--with-time": true });
    rows.push(...out.split(/\r?\n/).filter((l) => l !== "" && !l.startsWith("query\tverdict\t")));
  }
  return rows;
}

const unsupportedPaths = (rows) => [...new Set(rows.map((r) => r.split("\t")[2] || "").filter((r) => r.startsWith(PREFIX))
  .flatMap((r) => r.slice(PREFIX.length).split(",")).filter(Boolean))];
const languageQuestion = (paths) => ({
  question: `No supported test language covers: ${paths.join(", ")}. How should these paths be tested?`,
  options: ["Write the test in a supported language", "Do not test these paths", "Abort"],
});
const languageHint = () => `On the first option ask next for the test language: ${entriesWhere("supported").map((e) => e.id).join(", ")}.`;

function settle(c, state) {
  const rows = query(c, state);
  const asked = unsupportedPaths(rows);
  const shown = [...(rows.length > 0 ? [line("COLUMNS", COLUMNS)] : []), ...quoted(rows.join("\n"), "ROW"), ...state.answers.map((a) => line("ANSWERED", a))];
  c.save({ ...state, asked });
  if (asked.length > 0) {
    return c.ask(`${state.caller}.unsupported-language`, "answer", languageQuestion(asked), shown, [languageHint(),
      state.caller === "review-tests" ? "Show the answer write-tests already got for the same paths and ask only for confirmation." : ""].filter(Boolean).join(" "));
  }
  return c.done([...shown, ...READING.map(step)]);
}

module.exports = { FINDER, MAX_QUERIES, READING, unsupportedPaths, languageQuestion, languageHint, points: {
  start: {
    input: "json", inputNote: "JSON {\"caller\": \"write-tests|review-tests\", \"add_lines\": estimated lines, \"groups\": [[source, ...] per case group]}",
    run(c) {
      const i = c.input;
      need(isObject(i) && CALLERS.includes(i.caller), `caller must be one of ${CALLERS.join(", ")}`);
      need(Number.isInteger(i.add_lines) && i.add_lines >= 0, "add_lines must be a non-negative integer");
      need(Array.isArray(i.groups) && i.groups.length > 0 && i.groups.every((g) => Array.isArray(g) && g.length > 0 && g.every(isText)), "groups must be a list of non-empty source lists");
      need(i.groups.flat().every((p) => !/[,\r\n]/.test(p)), "a source path with a comma or a line break cannot be queried");
      return settle(c, { caller: i.caller, addLines: i.add_lines, groups: i.groups, answers: [] });
    },
  },
  answer: {
    results: ["skip", "supported", "abort"], resultNote: "skip (do not test these paths)|supported|abort",
    input: "json?", inputNote: "JSON {\"language\": id}, supported only",
    run(c) {
      const state = c.load();
      need(Array.isArray(state.asked) && state.asked.length > 0, "no path is waiting for an answer; begin again at --at start");
      const paths = state.asked.join(", ");
      if (c.result === "abort") return c.halt("stop", `the user aborted at the untestable paths: ${paths}`);
      let note = `not tested: ${paths}; remove them from the group and its \`# Tests:\`, and record the paths and the answer in the case plan`;
      if (c.result === "supported") {
        const ids = entriesWhere("supported").map((e) => e.id);
        need(isObject(c.input) && ids.includes(c.input.language), `language must be one of ${ids.join(", ")}`);
        note = `${c.input.language}: ${paths}; keep them in the group's \`# Tests:\`, and a group holding only them goes to a new top-level file in this language`;
      }
      const left = state.groups.map((g) => g.filter((p) => !state.asked.includes(p)));
      return settle(c, { caller: state.caller, addLines: state.addLines, groups: left, answers: [...state.answers, note] });
    },
  },
} };
