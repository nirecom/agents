"use strict";
// The contact of the assigned PM (#3331) before the PR, for a plan audit and before USER_VERIFIED:
// start -> [choose | gate -> gate-choice] -> peer -> [probed] -> [append] -> sent -> ack -> remarks.
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { step, run, line, quoted, tool, cli, whyOf, parseKv, need, stop, blocked } = require("./lib/core");
const P = require("./lib/peer");
const D = require("./pm-pre-pr-contact/destination");

const WAIT_SECONDS = 600;
const CAP_EXIT = 6;
const ACKED = "PM ack received";

function requestOf(s) {
  if (s.kind === "plan") return `plan-review:${s.run}`;
  if (s.kind === "user-verified") return `pr-review:${s.pr}-r${s.round}`;
  try {
    return `pre-pr:${execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim()}`;
  } catch (e) {
    return blocked(`git rev-parse HEAD failed: ${e.message}`);
  }
}

function bodyOf(s) {
  if (s.kind === "plan") {
    return `a pointer-only body: the issue number whose \`## Changes\` section the PM reads itself, the trigger (plan confirmation), the audit run id ${s.run}, the plan file path from \`bin/plan-link --step ${s.step || "<step>"}\` and this session's transcript path`;
  }
  if (s.kind === "user-verified") {
    return `a pointer-only body: the issue number whose \`## Changes\` section the PM reads itself, the trigger (before user verification), the URL of PR #${s.pr}, round ${s.round} and the HEAD SHA that row recorded`;
  }
  return "the PR summary";
}

function send(c, s) {
  c.save(s);
  return c.go("sent", [...P.messageLines(s),
    step(`SendMessage to DESTINATION, in this order: the HEADER value${s.notice ? ", the NOTICE value" : ""}, the ACK_COMMAND value on its own line, then ${bodyOf(s)}.`)]);
}

function prepareAndSend(c, s) {
  if (!s.header) {
    s.request = requestOf(s);
    const why = P.makeHeader(s, s.request);
    if (why) stop(why);
  }
  return send(c, s);
}

function askMissing(c, s, reason) {
  c.save({ ...s, missing: true });
  return c.ask(`${D.NAME}.pm-missing`, "missing", { question: `The assigned PM cannot be reached (${reason}). Contact another PM?`, options: ["Contact another PM", "Stop"] },
    [line("REASON", reason)], "Show REASON: the PM may not have been started again by hand. When the user starts it again, write a new ListAgents output and go back to --at peer. Pass pick with the PM the user names, or stop.");
}

function reached(c, s, r) {
  if (r.probes) {
    c.save(s);
    return c.go("probed", r.probes);
  }
  if (r.gone) return askMissing(c, s, r.gone);
  if (r.fail) stop(r.fail);
  if (s.kind !== "user-verified" || s.header) return prepareAndSend(c, s);
  c.save(s);
  return c.go("append", [run(tool("bin/review-rounds", "append", { "--session": c.sid, "--format": "pm-review", "--request": true, "--pm-sid": s.pm, "--pr": s.pr }))],
    "Pass its exit code and its whole output, whatever the exit code is.");
}

const open = (c, key, what) => {
  const s = c.load();
  need(s[key], `${what}; begin again at --at start`);
  return s;
};

function accepted(c, s, ackFile) {
  if (s.kind !== "pre-pr") {
    c.save({ ...s, answered: true });
    const again = [step("No verdict recorded yet: rerun next-step --gate within the running timer; when the timer ends first, call this procedure with --at ack --result timeout."),
      step("Once the verdict is recorded, before acting on it: call --at ack --result verdict with the same reply file.")];
    const round = s.kind === "user-verified" && [
      step("On the PM's NOT_OK: fix, commit, then request a new round from --at start --result user-verified."),
      step("When HEAD changes after the PM's OK: first run `bin/pr-link`; request a new round only when it asks for a PM review.")];
    return c.done([P.resume(ACKED), D.gateCommand(c), again, round]);
  }
  const text = c.ok(P.MSG, "remarks", { "--ack-file": ackFile });
  c.save({ ...s, answered: true });
  return c.go("remarks", [quoted(text, "REMARKS"), step("Read the REMARKS lines: nothing there, or neither an objection nor a condition: none."),
    step("A condition this issue's scope can meet: meet it, then met."), step("An objection, or a condition it cannot meet: unmet.")]);
}

function askUnanswered(c, s, reason) {
  c.save({ ...s, unanswered: true });
  const body = [P.resume("PM ack wait ended without an ack"), line("REASON", reason)];
  if (s.kind === "pre-pr") {
    return c.ask(`${D.NAME}.ack-failed`, "unanswered", { question: `The PM did not acknowledge the message (${reason}). Go on without the ack?`, options: ["Go on without the ack", "Stop"] }, body, "Pass continue or stop.");
  }
  return c.ask(D.NO_ANSWER, "unanswered", { question: `The PM gave no answer (${reason}). Which PM is asked next?`, options: ["Request the assigned PM again", "Request another PM", "Stop"] },
    [...body, step("On the same screen ask a second, separate question: whether this one audit is the conventional audit (no: the PM reviews it | yes).")],
    "Send nothing more before the answer. Pass continue, pick, conventional (with the PM the user picked in the input) or stop.");
}

function decided(c, s, ackFile) {
  const r = cli(P.MSG, ["resend-decision", { "--request": s.request, "--msg-id": s.msg, "--expect-session": s.pm, "--ack-file": ackFile, "--agents-file": s.agents }]);
  const kv = parseKv(r.out);
  if (kv.DECISION === "resend") {
    need(kv.HEADER && kv.MSG_ID && kv.ACK_COMMAND, "peer-msg printed a resend without HEADER, MSG_ID or ACK_COMMAND");
    return send(c, { ...s, header: kv.HEADER, msg: kv.MSG_ID, ack: kv.ACK_COMMAND, notice: kv.NOTICE });
  }
  if (kv.DECISION !== "ok") return askUnanswered(c, s, kv.REASON || whyOf(P.MSG, r));
  if (c.result !== "verdict") return accepted(c, s, ackFile);
  return c.done([step("Stop the running timer with TaskStop."), D.gateCommand(c)], "Act on the recorded verdict.");
}

module.exports = { points: {
  ...D.points,
  peer: {
    input: "text", inputNote: P.LIST_NOTE,
    run(c) {
      const s = open(c, "pm", "no PM is decided");
      const r = cli("bin/pm-state", ["role", { "--session": s.pm }]);
      const { ROLE } = parseKv(r.out);
      if (!ROLE) stop(whyOf("bin/pm-state role", r));
      if (ROLE !== "pml1" && ROLE !== "pml2") return askMissing(c, { ...s, agents: c.inputPath }, `the PM session is not in office: ROLE ${ROLE}`);
      return reached(c, s, P.find(s, s.pm, c.inputPath));
    },
  },
  probed: {
    input: "text", inputNote: `${P.LIST_NOTE} after the probes`,
    run(c) {
      const s = open(c, "pm", "no PM is decided");
      return reached(c, s, P.find(s, s.pm, c.inputPath, true));
    },
  },
  append: {
    results: /^\d{1,3}$/, resultNote: "the exit code of review-rounds append", input: "text", inputNote: "its stdout and stderr",
    run(c) {
      const s = open(c, "dest", "no destination is decided");
      need(s.kind === "user-verified", "only a user-verified contact records a round");
      if (Number(c.result) === 0) {
        const round = (/^counter_round=(\d+)\s*$/m.exec(c.input) || [])[1];
        need(round, "review-rounds printed no counter_round");
        return prepareAndSend(c, { ...s, round: Number(round) });
      }
      if (/\bpm-not-candidate\b/.test(c.input)) return D.contact(c, s);
      if (Number(c.result) !== CAP_EXIT) return c.halt("stop", `review-rounds append exit ${c.result}: ${c.input.trim() || "no output"}`);
      c.save({ ...s, cap: true });
      return c.ask("pm-review.cap-reached", "cap", { question: "The PM review reached its round cap. How does this PR go on?", options: ["The conventional audit for this PR", "Stop and rethink the approach"] },
        quoted(c.input, "CAP"), "Show the non-OK rounds counted toward the cap, the current round as a separate item, and the last findings. Offer only these two choices; pass conventional or stop.");
    },
  },
  cap: {
    results: ["conventional", "stop"], input: "json?", inputNote: "JSON {reason}, conventional only",
    run(c) {
      const s = open(c, "cap", "the round cap was not reached");
      if (c.result === "stop") stop("the PM review reached its round cap; the user chose to rethink the approach");
      return D.conventional(c, s, c.input);
    },
  },
  sent: {
    results: ["ok", "failed"],
    run(c) {
      const s = open(c, "header", "no message is prepared");
      if (c.result === "failed") return reached(c, s, P.failover(s, s.pm));
      return c.go("ack", P.wait(s, s.kind === "pre-pr" ? "waiting for PM ack before PR creation" : "waiting for PM ack of a review request", WAIT_SECONDS),
        `End the turn and wait: when the PM's reply arrives, Write it to ack-${s.msg}.txt in the session scratchpad and pass received; when the timer ends first, pass timeout.`);
    },
  },
  ack: {
    results: ["received", "timeout", "verdict"], input: "text?", inputNote: "the reply, received and verdict only",
    run(c) {
      const s = open(c, "msg", "no message was sent");
      need(c.result === "timeout" || c.inputPath !== undefined, `${c.result} needs the --input file of the reply`);
      need(c.result !== "verdict" || (s.kind !== "pre-pr" && s.answered), "verdict follows a verified ack of a review request");
      if (c.result === "received" && P.verify(s, s.pm, c.inputPath)) return accepted(c, s, c.inputPath);
      // Without a reply the CLI reads a file that does not exist as no answer.
      return decided(c, s, c.inputPath || path.join(path.dirname(s.agents), `ack-${s.msg}.txt`));
    },
  },
  remarks: {
    results: ["none", "met", "unmet"],
    run(c) {
      const s = open(c, "answered", "no ack was accepted");
      need(s.kind === "pre-pr", "only the contact before the PR has remarks");
      return c.done([P.resume(ACKED), c.result === "unmet" && [
        step("Go on without stopping: put the REMARKS text under a `## PM remarks` section of the PR body, unchanged but for the next replacements; never paste the raw reply there."),
        step("Read the text first: replace each remaining local path, or a user name that belonged to one, with `<path>`; drop closing keywords; wrap each mention and HTML comment in backticks or remove it; turn each `## ` heading into plain text."),
        step("Tell the user of the objection or condition in the final report.")]]);
    },
  },
  unanswered: {
    results: ["continue", "pick", "conventional", "stop"], input: "json?", inputNote: "JSON {pm | pm_session} for pick, {reason, pm | pm_session} for conventional",
    run(c) {
      const s = open(c, "unanswered", "no question about a missing answer is open");
      if (c.result === "stop") stop("the PM gave no answer and the user stopped");
      if (s.kind === "pre-pr") {
        need(c.result === "continue", `${c.result} is not offered before the PR`);
        return c.done([], "The user goes on without the PM's ack.");
      }
      if (c.result === "conventional") return D.conventional(c, s, c.input);
      if (c.result === "pick") return D.repick(c, s, D.pickOf(c.input));
      return s.kind === "plan" ? D.toGate(c, s, "pm") : D.contact(c, s);
    },
  },
  missing: {
    results: ["pick", "stop"], input: "json?", inputNote: "JSON {pm: <PM id>} or {pm_session: <session id>}, pick only",
    run(c) {
      const s = open(c, "missing", "no question about a missing PM is open");
      if (c.result === "stop") stop("the assigned PM cannot be reached and the user stopped");
      return D.repick(c, s, D.pickOf(c.input));
    },
  },
} };
