"use strict";
// --- BEGIN temporary: whole-file outline/detail approval sha -> ## Issues-cut approval sha migration added 2026-11-28 ---
// deletion-condition: no workflow state holds an outline / detail plan_approval recorded before the #3169 merge
// Before #3169 the outline and detail approval range was the whole file, so such a confirm-sentinel
// record still approves while the file hashes to the recorded sha.
const STEPS = Object.freeze(["outline", "detail"]);

// approvesPreIssuesCut(step, artifactPath, recordedSha, computeContentSha) -> boolean.
function approvesPreIssuesCut(step, artifactPath, recordedSha, computeContentSha) {
  if (!STEPS.includes(step) || !artifactPath || !recordedSha) return false;
  return computeContentSha(artifactPath) === recordedSha;
}

module.exports = { approvesPreIssuesCut };
// --- END temporary: whole-file outline/detail approval sha -> ## Issues-cut approval sha migration ---
