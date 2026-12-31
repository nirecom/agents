"use strict";
// The web-researcher subagent's research and report (#3331): start -> finish -> end.
const { step, line, need, isObject, isText } = require("./lib/core");

const isCount = (n) => Number.isInteger(n) && n >= 0;

module.exports = { points: {
  start: {
    input: "json", inputNote: "the JSON object of your prompt (topic, context, artifact_dir)",
    run(c) {
      need(isObject(c.input) && isText(c.input.topic) && isText(c.input.artifact_dir), "the input needs topic and artifact_dir");
      return c.go("finish", [
        line("TOPIC", c.input.topic), line("ARTIFACT_DIR", c.input.artifact_dir),
        step("Formulate 3-5 search queries covering the topic from multiple angles."),
        step("Run WebSearch for each query and WebFetch its top 2 pages; skip a URL whose fetch fails."),
        step("Cross-validate the sources: agreement, contradiction, and credibility (primary source vs. blog)."),
        step("When any source was found, compile a structured markdown report: key findings, source URLs, credibility notes, recommendations."),
        step("Write the report with the Write tool directly under ARTIFACT_DIR as <timestamp>-web-researcher.md; never create a subdirectory or put a session id in the name."),
      ]);
    },
  },
  finish: {
    input: "json", inputNote: "JSON {queries, failed_queries, sources, report}: three counts and the absolute report path, empty when the write failed",
    run(c) {
      const i = c.input;
      need(isObject(i) && isCount(i.queries) && isCount(i.failed_queries) && isCount(i.sources), "queries, failed_queries and sources must be non-negative integers");
      const reply = (status, summary, report) => c.done([
        line("STATUS", status), ...(summary ? [line("SUMMARY", summary)] : []), line("ARTIFACT_PATH", report),
        step(`Reply with exactly three lines and nothing else: \`status:\` with STATUS, \`summary:\` with ${summary ? "SUMMARY" : "the key findings in at most 80 characters"} in double quotes, and \`artifact_path:\` with ARTIFACT_PATH in double quotes.`),
      ]);
      if (i.sources === 0) return reply("failed", "no search results for topic", "(none)");
      if (!isText(i.report)) return reply("failed", "report write failed", "(none)");
      return reply(i.failed_queries > 0 ? "partial" : "complete", "", i.report);
    },
  },
} };
