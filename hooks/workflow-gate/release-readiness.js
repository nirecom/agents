"use strict";
// hooks/workflow-gate/release-readiness.js — may the release PR be presented for approval (#2935)? The PM
// review first, then the TR5 audit; shared by bin/pr-link and the USER_VERIFIED check. No side effect.

// judgeReleaseReadiness(sid, cwd) -> {ready: true} | {ready: false, reason} (the PM review is open)
// | {ready: false, audit}: the judgeUserVerifiedAudit answer that is not settled.
function judgeReleaseReadiness(sid, cwd) {
  const review = require("./user-verified-pm-review").checkUserVerifiedPmReview(sid, cwd);
  if (!review.ok) return { ready: false, reason: review.reason };
  const audit = require("./user-verified-audit").judgeUserVerifiedAudit(sid, cwd);
  return audit.action === "approve" || audit.action === "none" ? { ready: true } : { ready: false, audit };
}

module.exports = { judgeReleaseReadiness };
