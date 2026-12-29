"use strict";
// The strict reading of a plan-impact-judge reply (#2929): one verdict line, one REASON line, and
// FIX lines for a return. Anything else is refused, so the plan change stays unjudged.

const { RETURN_STEPS } = require("../../../../hooks/workflow-state/plan-impact/record");

const VERDICT_RE = /^PLAN_IMPACT: key=([0-9a-f]{8}) result=(none|return) return_step=(\S+)$/;
const REASON_RE = /^REASON: (.*\S)$/;
const FIX_RE = /^FIX: (\S+) \| ([^|]*[^|\s]) \| (.*\S)$/;

const refuse = (message) => ({ ok: false, message });

// parseReply(text) -> { ok, verdict: { key, result, return_step, reason, fixes } } | { ok: false, message }.
function parseReply(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  const head = VERDICT_RE.exec(lines[0] || "");
  if (!head) return refuse("the first line is not `PLAN_IMPACT: key=<8 hex> result=<none|return> return_step=<step|->`");
  const reason = REASON_RE.exec(lines[1] || "");
  if (!reason) return refuse("the second line is not `REASON: <one line>`");
  const fixes = [];
  for (const line of lines.slice(2)) {
    const m = FIX_RE.exec(line);
    if (!m) return refuse(`not a \`FIX: <step> | <path> | <what>\` line: ${line.slice(0, 120)}`);
    if (!RETURN_STEPS.includes(m[1])) return refuse(`unknown FIX step ${m[1]}; use one of ${RETURN_STEPS.join(", ")}`);
    fixes.push({ step: m[1], path: m[2], what: m[3] });
  }
  const [, key, result, to] = head;
  if (result === "none") {
    if (to !== "-" || fixes.length > 0) return refuse("result=none takes return_step=- and no FIX line");
    return { ok: true, verdict: { key, result, return_step: null, reason: reason[1], fixes } };
  }
  const upstream = RETURN_STEPS.find((s) => fixes.some((f) => f.step === s));
  if (!upstream) return refuse("result=return needs one FIX line or more");
  if (to !== upstream) return refuse(`return_step=${to} is not the most upstream FIX step (${upstream})`);
  return { ok: true, verdict: { key, result, return_step: to, reason: reason[1], fixes } };
}

module.exports = { parseReply };
