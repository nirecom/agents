#!/usr/bin/env node
"use strict";
// /sweep-issues as printed directives (#3331). The driver runs the scan and the NEXT= commands, which write only
// the candidate store; the sentinels and the close command are printed, after the approval.
//   start [--input <json list: the user's flags>]
//   audited                          every auditor has ended
//   answer --input <json [{category, answer: all|some|decline, numbers?}]> | --result dismissed

const F = require("../../../bin/lib/skill-driver/frame");

const { need, stop, step, relay, isObject, isText } = F;
const SCAN = "bin/sweep-issues.sh";
const PIPELINE = "bin/sweep-issues/pipeline.js";
const ASK_ID = "sweep-issues.apply-candidates";
const RUN_TIMEOUT_MS = 570000;
const SHOW = "Show the user every line below except the STEP lines verbatim.";
const REPORT = "Report the REASON= or final SUMMARY: line and every PARTIAL:, WRITE-FAILED:, NOTE: and DECIDE-REJECTED: line verbatim; the candidates of a rejected category stay for the next run, so do not ask about it again.";
const INTERNAL = /^(?:NEXT|COMMAND|TOKEN)=/;
const SETTLED = /^(?:REASON|SURVEY|DISPATCH)=|^QUESTION: /;

const run = (c, rel, args) => c.cli(rel, args, { env: { CLAUDE_CODE_SESSION_ID: c.sid }, timeout: RUN_TIMEOUT_MS });

// parse(out) -> {action, kv, block, earlier}: the last ACTION= counts, and the lines before it hold no open question.
function parse(out) {
  const lines = F.linesOf(out);
  const at = lines.findLastIndex((l) => l.startsWith("ACTION="));
  const kept = (ls) => ls.filter((l) => !INTERNAL.test(l));
  const block = at < 0 ? [] : lines.slice(at);
  const kv = F.parseKv(block.join("\n"));
  return { action: kv.ACTION, kv, block, earlier: kept(at < 0 ? lines : lines.slice(0, at)).filter((l) => !SETTLED.test(l)), shown: kept(block) };
}

// The words of a command that bin/sweep-issues/pipeline/actions.js printed; null for any other quoting.
function wordsOf(cmd = "") {
  const tokens = cmd.match(/(?:'[^']*'|\\'|[^\s'\\])+/g) || [];
  if (tokens.length === 0 || tokens.join(" ") !== cmd) return null;
  return tokens.map((t) => t.replace(/'([^']*)'|\\'/g, (m, inner) => (inner === undefined ? "'" : inner)));
}

function nextOf(p, verb) {
  const argv = wordsOf(p.kv.NEXT);
  if (!argv || argv[0] !== "node" || !argv[1].endsWith(`/${PIPELINE}`) || argv[2] !== verb) stop(`ACTION=${p.action} came without its NEXT= command`);
  return argv.slice(2);
}

function launch(c, p, body) {
  const next = nextOf(p, "ingest");
  if (!p.block.some((l) => l.startsWith("DISPATCH="))) stop("ACTION=dispatch named no batch");
  c.save({ at: "audited", next });
  return c.answer("launch-auditors", [body,
    step("Launch one sweep-issues-auditor per DISPATCH= line, in parallel, as the skill says; batch_file is the first path of the line."),
    c.then("audited", "", "Once all have ended, failed ones included, run")], { hint: SHOW });
}

function ask(c, p, body) {
  const next = nextOf(p, "decide");
  const categories = p.block.map((l) => (/^QUESTION: category=(\S+) /.exec(l) || [])[1]).filter(Boolean);
  if (categories.length === 0) stop("ACTION=ask held no question");
  c.save({ at: "answer", next, categories });
  return c.ask(ASK_ID, {
    question: "Close or edit the listed issues of this category?",
    options: ["Approve all", "Approve some (type the numbers)", "Decline"],
  }, [body,
    step("On \"approve some\" without numbers, ask for them in the conversation first."),
    c.then("answer", "--input <file>", "Write a JSON list with one {category, answer: all|some|decline, numbers: the user's numbers, for some only} per answer, then run"),
    c.then("answer", "--result dismissed", "When the user dismisses the dialog, run instead"),
  ], `${SHOW} Ask one question per QUESTION: line, showing its issue numbers, at most 4 questions per call.`);
}

function execute(c, p, body) {
  const argv = wordsOf(p.kv.COMMAND);
  if (!argv || argv[0] !== "bash" || !argv[1].endsWith("/bin/sweep-issues/close-batch.sh")) stop("ACTION=execute came without its COMMAND=");
  return c.answer("run", [body,
    F.run(F.sentinel("WORKFLOW_ISSUE_CLOSE_VERIFIED", "sweep-issues approved candidates")),
    F.cont(p.kv.COMMAND),
    F.cont(F.sentinel("WORKFLOW_ISSUE_CLOSE_VERIFIED_END", "sweep-issues approved candidates done")),
    step(REPORT),
    step("When several children of one parent were closed, recommend /issue-reconcile."),
  ], { hint: `${SHOW} Once the first RUN has succeeded, always run the END sentinel.` });
}

const ACTIONS = {
  dispatch: launch, ask, execute,
  done: (c, p, body) => c.answer("done", [body, step(REPORT)], { hint: SHOW }),
};

function follow(c, p, before) {
  if (!Object.hasOwn(ACTIONS, p.action || "")) stop(`the output of the sweep has ${p.action ? `the unknown ACTION=${F.oneLine(p.action)}` : "no ACTION="}`);
  return ACTIONS[p.action](c, p, [before, relay(p.earlier.join("\n")), relay(p.shown.join("\n"))]);
}

// A run that failed never counts as "nothing to do".
function failed(c, rel, r, before = []) {
  const p = parse(r.out);
  const shown = p.shown.filter((l) => !SETTLED.test(l));
  return c.answer("stop", [before, relay(p.earlier.join("\n")), relay(shown.join("\n"))],
    { hint: `${SHOW} ${F.HALT_HINT}`, reason: `not swept${p.kv.REASON ? ` (${p.kv.REASON})` : ""}: ${F.whyOf(rel, r)}` });
}

function start(c) {
  const flags = c.input === undefined ? [] : F.parseInput(c.input, "the --input file");
  need(Array.isArray(flags) && flags.every((f) => typeof f === "string"), "the --input file must hold a JSON list of the user's flags");
  c.save({ at: "start" });
  const r = run(c, SCAN, flags);
  const p = parse(r.out);
  const notes = F.quoted(r.err, "STDERR");
  // The scan exits 1 with a survey or a question when only a part of it failed; that part is named, the rest goes on.
  const partial = r.code === 1 && ["dispatch", "ask"].includes(p.action);
  if (r.code !== 0 && !partial) return failed(c, SCAN, r, notes);
  return follow(c, p, [notes, partial && F.quoted("the scan was incomplete; report the STDERR: lines with the result", "NOTE")]);
}

function stateAt(c, at) {
  const s = c.load();
  need(s.at === at && Array.isArray(s.next), `this run is not waiting for --at ${at}; begin again at start`);
  return s;
}

function audited(c) {
  const { next } = stateAt(c, "audited");
  c.save({ at: "start" });
  let r = run(c, PIPELINE, next);
  if (r.code === 1) r = run(c, PIPELINE, next);
  return r.code === 0 ? follow(c, parse(r.out)) : failed(c, PIPELINE, r);
}

function readAnswers(text, categories) {
  const answers = F.parseInput(text, "the --input file");
  need(Array.isArray(answers) && answers.length > 0, "the --input file must hold a JSON list with at least one answer");
  for (const a of answers) {
    need(isObject(a) && categories.includes(a.category), "an answer names no category that was asked about");
    need(["all", "some", "decline"].includes(a.answer), `the answer for category ${a.category} must be all, some or decline`);
    need(isText(a.numbers) === (a.answer === "some"), `the answer for category ${a.category} is unclear: numbers go with some, and only with some`);
  }
  need(new Set(answers.map((a) => a.category)).size === answers.length, "a category has two answers");
  return answers;
}

function answer(c) {
  const { next, categories } = stateAt(c, "answer");
  if (c.result === "dismissed") return stop("the dialog was dismissed; the unanswered candidates stay pending for the next run");
  const answers = readAnswers(c.input, categories);
  c.save({ at: "start" });
  const before = [];
  let last;
  for (const a of answers) {
    if (last) before.push(relay(last.earlier.join("\n")));
    const r = run(c, PIPELINE, [...next, "--category", a.category, "--answer", a.answer, ...(a.answer === "some" ? ["--numbers", a.numbers] : [])]);
    if (r.code !== 0) return failed(c, PIPELINE, r, before);
    last = parse(r.out);
  }
  return follow(c, last, before);
}

F.runDriver({
  name: "sweep-issues",
  file: "skills/sweep-issues/scripts/sweep-issues-driver.js",
  points: {
    start: { input: "text?", run: start },
    audited: { run: audited },
    answer: { results: ["dismissed"], optional: true, input: "text?", run: answer },
  },
  check(opts) {
    if (opts.session === undefined) return "--session is missing";
    return opts.at === "answer" && (opts.result === undefined) === (opts.input === undefined) && "answer takes either --input or --result dismissed";
  },
}, process.argv.slice(2));
