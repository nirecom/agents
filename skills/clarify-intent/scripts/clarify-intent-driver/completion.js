"use strict";
// --at completion of clarify-intent-driver.js: the issues that end here, then each token of the two completion scripts.

const F = require("../../../../bin/lib/skill-driver/frame");
const { controlPath } = require("../../../../hooks/workflow-state/state-io/control-dir");
const { REF, split, fullRef, primaryRepo } = require("./common");
const { invalidSurveys } = require("./class-members");
const { written, present } = require("./gate");

const { step, run, line, tool, quoted, need, stop } = F;
const COMPLETION = "skills/clarify-intent/scripts/run-completion.sh";
const GUARD = "bin/github-issues/clarify-guard-loop.sh";
const DELETE = (intent, what) => step(`Delete ${what} from \`## Issues\` of ${intent}, and of the outline when it exists.`);
const BACKFILL = (intent, what) => step(`In ${intent}, replace the placeholder line of \`## Issues\` with \`- ${what}: <title>\`, the title being the content of its \`**Title:**\` line.`);
const ABORT = "the user aborted the session; report it";

function rerun(c, script, before = []) {
  return c.answer("run", [before, run(tool(script, { "--session-id": c.sid, "--plans-dir": c.plansDir })),
    c.then("completion", "--result token --input <file with its stdout, unchanged>"),
    c.then("completion", "--result failed --input <file with its stderr>", "When it exits non-zero, run instead")]);
}

function reset(c, reason) {
  return c.answer("stop", [run(`echo "<<WORKFLOW_RESET_FROM_clarify_intent: ${reason}>>"`)], { reason: ABORT });
}

// A bare number of a token names the issue of the intent that carries it, whatever its repository.
const issueArgs = (w, n) => {
  const e = w.issues.find((x) => x.number === Number(n));
  return `${n}${e && e.repo ? ` --repo ${e.repo}` : ""}`;
};

const QUESTIONS = {
  CLOSED: {
    id: "clarify-intent.closed",
    ask: (c, w, n) => ({ question: `Issue #${n} is CLOSED. How to proceed?`, options: ["reopen: reopen it and continue",
      w.issues.length > 1 && "remove: remove it from ## Issues and continue", "abort: abort the session"].filter(Boolean) }),
    answers: {
      reopen: (c, w, n) => rerun(c, COMPLETION, [step(`Run: gh issue reopen ${issueArgs(w, n)}`)]),
      remove: (c, w, n) => rerun(c, COMPLETION, [DELETE(w.intent, `the line of #${n}`)]),
      abort: () => stop(ABORT),
    },
  },
  SCAN_BLOCKED: {
    id: "clarify-intent.scan-blocked",
    ask: () => ({ question: "The outbound scan blocked the tracking-issue body. How to proceed?", options: ["retry: fix the intent and retry", "abort: abort the session"] }),
    body: (c) => [line("SCAN_REPORT", controlPath(c.sid, "intent-scan-block.txt")), step("Before the dialog: read SCAN_REPORT and show its reason.")],
    answers: { retry: (c, w) => rerun(c, COMPLETION, [step(`Fix ${w.intent} by the reason in the scan report.`)]), abort: () => stop(ABORT) },
  },
  RC2: {
    id: "clarify-intent.rc2",
    ask: () => ({ question: "Setting the WIP state failed with exit 2. How to proceed?", options: ["skip: skip it and continue", "abort: abort the session"] }),
    answers: {
      skip: (c, w) => rerun(c, GUARD, [step(`Add \`intent:clarified-wip-failed: #<N>\` to the constraints of ${w.intent}, with the issue whose WIP state is missing.`)]),
      abort: () => stop(ABORT),
    },
  },
  RETRY_EXHAUSTED: {
    id: "clarify-intent.retry-exhausted",
    ask: () => ({ question: "The tracking-issue guard failed twice, and this session still has no issue. How should we recover?",
      options: ["retry: run /issue-create again", "manual: recover by hand", "abort: abort the workflow"] }),
    answers: {
      retry: (c, w) => rerun(c, GUARD, createIssue(w)),
      manual: () => stop("the user recovers the tracking issue by hand"),
      abort: (c) => reset(c, "tracking-issue guard exhausted"),
    },
  },
  CLOSED_ENTRY: {
    id: "clarify-intent.closed-entry",
    ask: () => ({ question: "The tracking-issue guard detected a CLOSED entry. How should we recover?", options: ["reopen: reopen the closed entry and retry", "abort: abort the session"] }),
    answers: {
      reopen: (c) => rerun(c, COMPLETION, [step("Find the closed issue of `## Issues` and run gh issue reopen for it.")]),
      abort: (c) => reset(c, "closed tracking entry"),
    },
  },
};

const createIssue = (w) => [step("Run /issue-create for the intent."), BACKFILL(w.intent, "#<its number>")];

function askOpen(c, w) {
  const { token, arg } = w.s.question;
  const def = QUESTIONS[token];
  const { question, options } = def.ask(c, w, arg);
  return c.ask(def.id, { question, options }, [def.body ? def.body(c) : [], c.then("completion", `--result <${options.map((o) => o.split(":")[0]).join("|")}>`)]);
}

function proceed(c) {
  const invalid = invalidSurveys(c);
  return c.answer("judge", [run('echo "<<WORKFLOW_CLARIFY_INTENT_COMPLETE>>"'),
    step("Follow skills/_shared/complexity-and-outline-skip.md to its end."),
    invalid.length === 0 ? run('echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: surveys already complete via workflow-init>>"')
      : invalid.map((kind) => step(`Run /survey-${kind}: its artifact is missing or invalid.`)),
    step("When the plan needs outside knowledge, run /deep-research."),
    step("Run /make-outline-plan, unless the outline was judged skippable.")]);
}

const TOKENS = {
  PROCEED: proceed,
  UNAPPROVED: (c, w) => present(c, w),
  APPROVAL_UNKNOWN: () => stop("the approval of the intent could not be confirmed"),
  CREATED: (c, w, n) => rerun(c, GUARD, [BACKFILL(w.intent, `#${n}`)]),
  NEED_ISSUE: (c, w) => rerun(c, GUARD, createIssue(w)),
};
const NUMBERED = new Set(["CREATED", "CLOSED"]);

function token(c, w) {
  const m = /^([A-Z][A-Z0-9_]*)(?::(\d+))?\s*$/.exec(c.input) || [];
  const known = (table) => Object.prototype.hasOwnProperty.call(table, m[1] || "");
  if (!(known(TOKENS) || known(QUESTIONS)) || NUMBERED.has(m[1]) !== (m[2] !== undefined)) {
    return c.answer("stop", quoted(c.input, "OUTPUT"), { reason: "the completion script printed no known token", hint: F.HALT_HINT });
  }
  const s = { ...w.s, question: known(QUESTIONS) ? { token: m[1], arg: m[2] } : null };
  c.save(s);
  return s.question ? askOpen(c, { ...w, s }) : TOKENS[m[1]](c, w, m[2]);
}

function answer(c, w) {
  const def = w.s.question ? QUESTIONS[w.s.question.token] : null;
  need(def && Object.prototype.hasOwnProperty.call(def.answers, c.result), `no open question takes the answer ${c.result}`);
  need(c.result !== "remove" || w.issues.length > 1, "the only issue of the intent cannot be removed");
  c.save({ ...w.s, question: null });
  return def.answers[c.result](c, w, w.s.question.arg);
}

// begin(c, w): closes what the approved intent leaves undone, then the first completion script.
function begin(c, w) {
  const primary = primaryRepo();
  const listed = w.issues.map((e) => fullRef(`${e.repo || ""}#${e.number}`, primary));
  const lines = (c.input || "").split(/\r?\n/).map((l) => l.trim().replace(/^- /, "")).filter(Boolean);
  const drop = [...new Set(lines.map((l) => {
    const m = new RegExp(`^(${REF})(?::.*)?$`).exec(l);
    const ref = m && fullRef(m[1], primary);
    need(ref && listed.includes(ref), `not an issue of the intent: ${l}`);
    return ref;
  }))];
  const closes = drop.map(split).map(({ repo, number }) => {
    need(!repo || repo.includes("/"), `the owner of ${repo} is unknown; write owner/repo#${number} in the intent`);
    const close = tool("bin/github-issues/close-not-planned.sh", "--type", "cancelled", number);
    return [run(repo ? `env GH_REPO=${repo} ${close}` : close), run(tool("bin/github-issues/wip-state.sh", "clear", number, { "--repo": repo || undefined }))];
  });
  if (listed.length > 0 && drop.length === new Set(listed).size) {
    return c.answer("stop", closes, { reason: "no issue is left in this session", hint: "Then tell the user in one line to run /workflow-abort-accepted, and end the turn." });
  }
  return rerun(c, COMPLETION, [closes, drop.length > 0 && DELETE(w.intent, `the line of ${drop.join(", ")}`)]);
}

function completion(c) {
  const w = written(c);
  if (c.result === "token") return token(c, w);
  if (c.result === "failed") {
    return c.answer("stop", quoted(c.input, "STDERR"), { reason: "the completion script failed; its stderr is shown", hint: F.HALT_HINT });
  }
  if (c.result !== undefined) return answer(c, w);
  return w.s.question && c.input === undefined ? askOpen(c, w) : begin(c, w);
}

module.exports = { completion };
