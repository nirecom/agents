"use strict";
// QCD-KPI source registry: a set row's `source` names one entry here; each entry's measure(ctx) returns
// {value, components?, reason?, baseline?, track?} or {unmeasured: reason}.
// ctx = {now, window, formula, gh, git, roots, env, prev, deadline}; prev = the last measured row of the same definition.
const gh = require("./gh-issues");

module.exports = {
  "gh-open-issues": { measure: gh.openIssues },
  "gh-pr-rework": { measure: gh.prRework },
  "gh-reopen-rate": { measure: gh.reopenRate },
  "gh-incident-lead-time": { measure: gh.incidentLeadTime },
  "gh-pr-lead-time": { measure: gh.prLeadTime },
  "test-debt-xfail": require("./test-debt"),
  "merge-review": require("./merge-review"),
  "user-waits": require("./user-waits"),
  "token-share": require("./token-share"),
  "test-token-share": require("./test-token-share"),
  "step-reentry": require("./step-reentry"),
  "gh-pr-test-code-ratio": require("./test-code-ratio"),
  "prompt-size": require("./prompt-size"),
};
