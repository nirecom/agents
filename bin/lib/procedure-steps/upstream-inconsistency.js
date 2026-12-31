"use strict";
// The pause of a review loop for [upstream-inconsistency] concerns (#3331):
// start -> rows [-> located -> rows] -> answer... -> [return]; a fork ends at rows with its section.
const { step, run, line, quoted, tool, ownFile, q, sentinel, need, isObject, isText } = require("./lib/core");

const CLI = "bin/review-loop-upstream";
const FORMATS = ["outline-plan", "detail-plan", "security-plan", "test-review"];
const SOURCE = "codex-review-loop.upstream-inconsistency";
const CONTEXT = "skills/_shared/test-design.md";
const COLUMNS = ["cycle", "id", "hash", "cause", "recommend", "effective", "back", "down", "prior", "section", "quote", "downstream", "defect", "reason", "cls", "holder"];
const REVISER = {
  "outline-plan": "Re-delegate to the outline-planner; the review loop runs the next round.",
  "detail-plan": "Re-delegate to the detail-planner; the review loop runs the next round.",
  "security-plan": "The main conversation revises the detail plan, then re-runs /review-plan-security as the next round.",
  "test-review": "The main conversation revises the test files and stages them, then re-runs /review-tests as the next round.",
};

function parseRows(text) {
  const rows = [];
  const sources = [];
  for (const l of text.split(/\r?\n/)) {
    if (l.startsWith("DIALOG_SOURCE=")) sources.push(l.slice("DIALOG_SOURCE=".length).trim());
    const cells = l.split("\t");
    if (l.trim() === "" || l.startsWith("DIALOG_SOURCE=")) continue;
    need(cells.length === COLUMNS.length, "a row of the list output does not have 16 columns");
    rows.push(Object.fromEntries(COLUMNS.map((k, i) => [k, cells[i]])));
  }
  for (const r of rows) need(/^[CO]\d+$/.test(r.id) && ["ask", "auto-a", "accepted"].includes(r.cls), "a row of the list output is not one of `review-loop-upstream list`");
  return { rows, sources };
}

function list(c, s) {
  return run(tool(CLI, "list", { "--session": c.sid, "--format": s.format, "--round": s.round, "--from-report": s.report,
    "--context-file": s.format === "test-review" ? ownFile(CONTEXT) : undefined }));
}
const showRow = (r) => [...quoted(`${r.quote}`, `${r.id} quote (${r.section})`), ...quoted(r.defect, `${r.id} defect (${r.downstream})`),
  ...quoted(r.down, `${r.id} downgrade reason`), ...quoted(r.reason, `${r.id} reason`)];

// dialogs(rows, sources) -> [{source, ids}]: one for each DIALOG_SOURCE, and a bare one for the ask rows none holds.
function dialogs(rows, sources) {
  const left = new Map(rows.map((r) => [r.holder, r.id]));
  const out = sources.map((source) => {
    const ids = [...((/(?:~|;)q=(.*)$/.exec(source) || [])[1] || "").matchAll(/((?:reviewer|planner-objection):[CO]\d+)>/g)].map((m) => m[1]).filter((h) => left.has(h)).map((h) => {
      const id = left.get(h);
      left.delete(h);
      return id;
    });
    return { source, ids };
  }).filter((d) => d.ids.length > 0);
  return left.size > 0 ? [...out, { source: SOURCE, ids: [...left.values()] }] : out;
}

function askNext(c, s) {
  const d = s.dialogs[s.at];
  const rows = d.ids.map((id) => s.ask.find((r) => r.id === id));
  c.save(s);
  const mark = (r, k, text) => `${k}: ${text}${r.effective === k ? " (recommended)" : ""}`;
  return c.ask(d.source, "answer", {
    question: rows.map((r) => `${r.id}: "${r.quote}" — ${r.defect}. What should happen?`).join("\n"),
    options: rows.flatMap((r) => [mark(r, "A", "follow the upstream"), mark(r, "B", `return to ${r.back} and revise it`), mark(r, "C", "accept the downstream as it is"), mark(r, "D", "revise as I say")]
      .map((o) => (rows.length > 1 ? `[${r.id}] ${o}` : o))),
  }, [...rows.flatMap(showRow),
    step("Show the lines above verbatim as body text before the dialog."),
    s.format === "test-review" && rows.some((r) => /test-design/.test(`${r.cause} ${r.section} ${r.reason}`)) && step(`For a source=test-design concern, state that B revises the shared ${CONTEXT} in write_tests, as a reviewed change of this PR.`),
    step("Ask one question per id, in this order, each with its own text and its options A to D; a D takes the user's instruction as its reason, and a D that amounts to C is C.")]);
}

function finish(c, s) {
  const choice = (r) => s.answers[r.id].choice;
  const decide = s.ask.filter((r) => choice(r) !== "B").map((r) => run(tool(CLI, "decide",
    { "--session": c.sid, "--format": s.format, "--id": r.id, "--text-hash": r.hash, "--choice": choice(r), "--reason": s.answers[r.id].reason })));
  const back = s.ask.filter((r) => choice(r) === "B");
  if (back.length > 0) {
    const to = c.ok(CLI, "pick-upstream", ...new Set(back.map((r) => r.back))).trim();
    need(/^[a-z_]+$/.test(to), "pick-upstream printed no step");
    c.save({ ...s, to });
    return c.go("return", [...decide, run(sentinel(`WORKFLOW_RESET_FROM_${to}`, `upstream-inconsistency ${back.map((r) => r.id).join(",")}`))],
      "Revise nothing yet. Go on only after the reset.");
  }
  const revise = [...s.auto, ...s.ask.filter((r) => ["A", "D"].includes(choice(r)))];
  const instructions = s.ask.filter((r) => choice(r) === "D").flatMap((r) => quoted(s.answers[r.id].reason, `${r.id} instruction`));
  return c.done([...decide, line("REVISE", revise.map((r) => r.id).join(",")), ...s.auto.flatMap(showRow), ...instructions,
    revise.length > 0 && step(`A: revise the downstream to match the upstream quote. D: revise exactly as the instruction says, passed on verbatim. ${REVISER[s.format]}`),
    s.auto.length > 0 && step("An automatic A is never an approval; on an APPROVED plan round, apply it and go to CONFIRM without another round."),
    s.format === "test-review" && revise.length > 0 && step("On a source=test-design concern, A aligns the test files; never revise the test design."),
    s.ask.some((r) => choice(r) === "C") && step("C: with a planner, it writes `accepted(upstream-inconsistency): <reason>`; otherwise revise nothing. When only accepted concerns remain, end the loop as accepted. When decide exits 1, no C is recorded.")]);
}

function forkSection(c, s, ask) {
  const args = `--round ${s.round} --from-report ${s.report}${s.format === "test-review" ? ` --context-file ${q(ownFile(CONTEXT))}` : ""}`;
  const row = (r) => ({ kind: "raw", text: `ROW: ${COLUMNS.map((k) => r[k]).join("\t")}` });
  return c.done([{ kind: "raw", text: "## Upstream inconsistency" }, { kind: "raw", text: `list-args: ${args}` }, ...ask.map(row),
    step("Ask nothing and emit no completion sentinel. Return the section above, the rows without `ROW: `, and add the line `Other surviving concerns: <N>`, the untagged concerns left after triage.")]);
}

module.exports = { points: {
  start: {
    input: "json", inputNote: "JSON {\"format\", \"round\", \"report\", \"fork\"?: true}",
    run(c) {
      const i = c.input;
      need(isObject(i) && FORMATS.includes(i.format), `the input needs format: ${FORMATS.join(", ")}`);
      need(Number.isInteger(i.round) && i.round > 0 && isText(i.report), "the input needs round and report");
      const s = { format: i.format, round: i.round, report: i.report, fork: i.fork === true, located: false };
      c.save(s);
      return c.go("rows", [list(c, s)], "Run it after the reduce of the round, before the planner is called again and before CONCERNS_LOG is appended.");
    },
  },
  rows: {
    input: "text", inputNote: "the output of list, empty or not",
    run(c) {
      const s = c.load();
      need(s.format, "no list was started; begin again at --at start");
      const { rows, sources } = parseRows(c.input);
      const ask = rows.filter((r) => r.cls === "ask");
      const next = { ...s, ask, auto: rows.filter((r) => r.cls === "auto-a"), dialogs: dialogs(ask, sources), at: 0, answers: {} };
      if (ask.length === 0) return finish(c, next);
      if (s.fork) return forkSection(c, s, ask);
      if (s.located || ask.every((r) => r.prior !== "")) return askNext(c, next);
      c.save(next);
      return c.go("located", [run(tool("bin/course-correction-record", "locate", { "--session": c.sid }))], "Pass 0 with its output, or 1 for any other exit; only the main conversation runs it.");
    },
  },
  located: {
    results: ["0", "1"], resultNote: "0, or 1 for any other exit", input: "text?", inputNote: "the printed transcript path, on 0",
    run(c) {
      const s = c.load();
      need(Array.isArray(s.ask) && s.ask.length > 0, "no rows are stored; begin again at --at start");
      const next = { ...s, located: true };
      if (c.result === "1") return askNext(c, next);
      need(isText(c.input), "0 needs --input: the printed transcript path");
      c.save(next);
      return c.go("rows", [line("TRANSCRIPT", c.input), ...s.ask.map((r) => ({ kind: "raw", text: `ROW: ${COLUMNS.map((k) => r[k]).join("\t")}` })),
        step(`Dispatch the supervisor-audit agent once in course-correction lookup mode, with TRANSCRIPT, --session ${c.sid}, --format ${s.format} and the ROW lines in its prompt.`),
        step("When it returns, run the line below."), list(c, s)]);
    },
  },
  answer: {
    input: "json", inputNote: "JSON {\"<id>\": {\"choice\": \"A|B|C|D\", \"reason\"}} for the ids just asked",
    run(c) {
      const s = c.load();
      const d = s.dialogs && s.dialogs[s.at];
      need(d, "no question is open; begin again at --at start");
      need(isObject(c.input) && Object.keys(c.input).sort().join() === [...d.ids].sort().join(), `the input needs an answer for exactly ${d.ids.join(", ")}`);
      for (const id of d.ids) {
        const a = c.input[id];
        need(isObject(a) && ["A", "B", "C", "D"].includes(a.choice) && isText(a.reason), `the answer for ${id} needs choice A, B, C or D and reason`);
      }
      const next = { ...s, answers: { ...s.answers, ...c.input }, at: s.at + 1 };
      if (next.at < s.dialogs.length) return askNext(c, next);
      c.save(next);
      return finish(c, next);
    },
  },
  return: {
    run(c) {
      const s = c.load();
      need(s.to, "no return to an upstream step was decided");
      const ids = (keep) => s.ask.filter((r) => keep(s.answers[r.id].choice));
      return c.done([run(tool(CLI, "return", { "--session": c.sid, "--to": s.to, "--from-format": s.format })), ...ids((k) => k !== "C").flatMap(showRow),
        ...ids((k) => k === "D").flatMap((r) => quoted(s.answers[r.id].reason, `${r.id} instruction`)),
        step(`When the skill of ${s.to} runs again, pass it the quote and defect of ${ids((k) => k === "B").map((r) => r.id).join(", ")} and the paths of its existing artifacts, to revise as a diff against the re-approved upstream.`),
        step("Pass it, and each later step, the quote and defect of the other concerns above and each D instruction verbatim, for its own artifact."),
        s.to === "write_tests" && step(`Also revise ${CONTEXT} as a change of this PR.`),
        step("Re-run every step the reset set back to pending as a diff revision; never delete a downstream plan file; review each revised downstream from round 1.")]);
    },
  },
} };
