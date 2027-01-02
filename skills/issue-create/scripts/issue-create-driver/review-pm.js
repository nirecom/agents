"use strict";
// --at review-pm, review-pick, review-sent and review-reply of issue-create-driver.js: the PM reviews the filing (#3342).
// Whatever goes wrong on the way starts the Anthropic reviewer, without a question and never with another PM.

const F = require("../../../../bin/lib/skill-driver/frame");
const peer = require("../../../../bin/lib/procedure-steps/lib/peer");
const { tool } = require("../../../../bin/lib/procedure-steps/lib/render");
const { findReviewPm } =require("../../../../bin/lib/issue-review-pm");
const { load, storeRows, isSessionless } = require("./common");
const { openRequest, toAgent, settlePm, settleAgent } = require("./issue-review");

const { step, line, need, isText } = F;
const WAIT_SECONDS = 600;
const PICK = "issue-create.review-pick";

// toReview(c, given): starts a review of s.survey from nothing, whatever came before it.
function toReview(c, given) {
  const s = { ...storeRows(c, given), switched: [], pm: null, pms: [], peer: {}, waiting: false };
  if (isSessionless(c)) return toAgent(c, s);
  const r = findReviewPm(c.sid, { repo: s.repo });
  if (r.dest === "failed") return toAgent(c, s, `the PM lookup failed: ${F.oneLine(r.reason)}`);
  if (r.dest !== "pm" && r.dest !== "ask") return toAgent(c, s);
  return askList(c, { ...s, pm: r.pm, pms: r.pms || [] }, [peer.LIST_STEP]);
}

function askList(c, s, steps) {
  c.save({ ...s, phase: "review-pm" });
  return c.answer("run", [steps, c.then("review-pm", "--result listed --input <that file>"), c.then("review-pm", "--result failed", "When the list cannot be had, run")]);
}

function askPick(c, s) {
  c.save({ ...s, phase: "review-pick" });
  const names = s.pms.map((p) => (s.pms.filter((q) => q.name === p.name).length > 1 ? p.id : p.name));
  return c.ask(PICK, { question: "Several PMs are in charge. Which one reviews this issue before it is filed?", options: names },
    [c.then("review-pick", "--result answered --input <file with the chosen option, unchanged>")]);
}

function reviewPm(c) {
  const s = load(c, "review-pm");
  if (c.result === "failed") return toAgent(c, s, "the list of running sessions could not be had");
  need(isText(c.input), "listed needs the file with the list as --input");
  if (s.pm) return locate(c, s, c.input);
  s.peer.agents = c.input;
  return askPick(c, s);
}

function reviewPick(c) {
  const s = load(c, "review-pick");
  const r = findReviewPm(c.sid, { repo: s.repo, pick: c.input.trim() });
  if (r.dest === "ask") return askPick(c, { ...s, pms: r.pms || s.pms });
  return r.dest === "pm" ? locate(c, { ...s, pm: r.pm }, s.peer.agents) : toAgent(c, s, `the PM lookup failed: ${F.oneLine(r.reason)}`);
}

// locate(c, s, file): the address of the PM, by one more list after the probes when the first does not settle it.
function locate(c, s, file) {
  const r = peer.find(s.peer, s.pm.session_id, file, s.probed === true);
  if (r.probes) return askList(c, { ...s, probed: true }, r.probes);
  return r.found ? send(c, s) : toAgent(c, s, `the PM cannot be reached: ${F.oneLine(r.gone || r.fail)}`);
}

function send(c, s) {
  const failed = peer.makeHeader(s.peer);
  if (failed) return toAgent(c, s, `the message could not be written: ${failed}`);
  if (!openRequest(c, s)) return settleAgent(c, { ...s, pm: null });
  c.save({ ...s, phase: "review-sent" });
  const text = ["This asks for a review of an issue before it is filed, not for the review of a plan or a PR.",
    `What to review and how to answer is in ${s.request.material}; write the answer to ${s.request.reply} within 10 minutes.`,
    `Then run: ${tool("bin/peer-msg", "ack", { "--msg-id": s.peer.msg })}`,
    "Send its output line, unchanged, to the reply address in the header.",
    "When the file to review no longer exists, the review is over: answer nothing."].join(" ");
  return c.answer("run", [peer.messageLines(s.peer, false), line("MESSAGE", text),
    step("SendMessage to DESTINATION: HEADER as the first line, MESSAGE below it, both unchanged."),
    c.then("review-sent", "--result <ok|failed>")]);
}

const onReply = (c, s) => [
  step(`When a message with msg-id=${s.peer.msg} arrives, write it whole, as it came, into a file with the Write tool. Do not open the answer file itself.`),
  c.then("review-reply", "--result received --input <that file>"),
  c.then("review-reply", "--result timeout", "When the timer ends first, run")];

function reviewSent(c) {
  const s = load(c, "review-sent");
  if (c.result === "failed") return toAgent(c, s, "the message to the PM could not be sent");
  c.save({ ...s, phase: "review-reply", waiting: true });
  return c.answer("run", [peer.wait(s.peer, "waiting for the PM's review of an issue filing", WAIT_SECONDS), onReply(c, s)]);
}

function reviewReply(c) {
  const s = load(c, "review-reply");
  if (c.result === "timeout") return toAgent(c, s, `the PM did not answer within ${WAIT_SECONDS} seconds`);
  need(isText(c.input), "received needs the file with the message as --input");
  if (peer.verify(s.peer, s.pm.session_id, c.input)) return settlePm(c, s);
  return c.answer("run", [step("That message is not the PM's answer to this request. The timer still runs: keep waiting, and start no new one."), onReply(c, s)]);
}

module.exports = { toReview, reviewPm, reviewPick, reviewSent, reviewReply };
