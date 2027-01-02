"use strict";
// One review of the filing (#3342): the open request, the Anthropic reviewer and the settling of any answer.
// s.request names the files of the one open request; they hold issue bodies, so they go once it is settled or replaced.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const peer = require("../../../../bin/lib/procedure-steps/lib/peer");
const { readFinal } = require("../../../../bin/lib/filing-claim");
const { sessionModelOf, reviewerModelFor } = require("../../../../bin/lib/session-model");
const { load, dropRequest } = require("./common");
const { afterReview, isReviewed } = require("./review");

const { step, line } = F;
const CLI = "bin/github-issues/issue-review";
const DISPATCH_DIRECTIVE = (root) => `Read \`${root}/rules/shell-commands.md\` before Bash or file writes; end with \`Command-form deviations\` counting every blocked or rejected command (or \`0\`), unless your reply format is fixed.`;

// openRequest(c, s) -> true with s.request set, after the files of the request before it are gone.
function openRequest(c, s) {
  dropRequest(s);
  const r = c.cli(CLI, F.words(["request", { "--artifact": s.survey, "--session": c.sid, "--manifest": s.manifest }]));
  const kv = F.parseKv(r.out);
  s.request = r.code === 0 ? { id: kv.REQUEST_ID, material: kv.MATERIAL_PATH, reply: kv.REPLY_PATH } : undefined;
  return s.request !== undefined;
}

// settle(c, s, reviewer, reply): writes the final artifact; without a reply it says that no review was completed.
function settle(c, s, reviewer, reply) {
  fs.rmSync(s.files.final, { force: true });
  const { family, source } = sessionModelOf(c.sid);
  c.cli(CLI, F.words(["settle", { "--artifact": s.survey, "--out": s.files.final, "--request-id": s.request && s.request.id, "--reply": reply,
    "--body-file": s.rows === undefined ? s.files.body : undefined, "--manifest": s.manifest, ...reviewer,
    "--session-model": family, "--session-model-source": source }, ...s.switched.flatMap((why) => ["--switched", why])]));
  dropRequest(s);
  s.request = undefined;
}

const modelFor = (c) => reviewerModelFor(sessionModelOf(c.sid).family);

function settleAgent(c, s, reply) {
  settle(c, s, { "--reviewer-kind": "anthropic", "--model": modelFor(c) }, reply);
  return afterReview(c, s);
}

// resumed(s) -> the line that ends the wait for the PM, when one is running.
const resumed = (s) => (s.waiting ? [peer.resume("the wait for the PM's review of the filing is over")] : []);

// toAgent(c, given, reason): the one Anthropic reviewer; reason says why the PM does not review.
function toAgent(c, given, reason) {
  const s = { ...given, pm: null, waiting: false, switched: reason ? [reason] : [] };
  const lead = [resumed(given), reason ? line("NOTICE", `No PM reviews this filing (${reason}). An Anthropic model reviews it instead. Tell the user.`) : []];
  if (!openRequest(c, s)) return settleAgent(leading(c, lead), s);
  c.save({ ...s, phase: "review-agent" });
  const prompt = { material_path: s.request.material, reply_path: s.request.reply, dispatch_directive: DISPATCH_DIRECTIVE(F.ROOT.replace(/\\/g, "/")) };
  return c.answer("launch-worker", [lead, line("WORKER", "issue-create-reviewer"), line("MODEL", modelFor(c)), line("WORKER_PROMPT", JSON.stringify(prompt)),
    step("Launch WORKER (Agent tool, subagent_type) with model MODEL and WORKER_PROMPT as its whole prompt."),
    c.then("review-agent", "--result <done when its status is complete, else failed>")]);
}

// leading(c, lead) -> c whose next answer starts with lead.
const leading = (c, lead) => Object.create(c, { answer: { value: (action, body = [], o = {}) => c.answer(action, [lead, body], o) } });

function reviewAgent(c) {
  const s = load(c, "review-agent");
  return settleAgent(c, s, c.result === "done" ? s.request.reply : undefined);
}

// settlePm(c, s): the PM's answer is taken, or the Anthropic reviewer starts when it cannot be used.
function settlePm(c, s) {
  settle(c, s, { "--reviewer-kind": "pm", "--pm-id": s.pm.id }, s.request.reply);
  const final = readFinal(s.files.final);
  if (!isReviewed(final)) return toAgent(c, s, `the PM's answer could not be used: ${F.oneLine((final && final.review && final.review.detail) || "no review result was written")}`);
  return afterReview(leading(c, resumed(s)), { ...s, waiting: false });
}

module.exports = { openRequest, toAgent, settlePm, settleAgent, reviewAgent };
