"use strict";
// Reads JSON from gh for the sweep-issues modules (#2708). `--jq` is never used: its quoting breaks
// on Windows. A failure is always told apart from an empty answer.

const { withDefaults } = require("./sweep-io");

const GH_TIMEOUT_MS = 60000;
const NOT_FOUND_RE = /Could not resolve to|HTTP 404/;

// ghJson(args, io, {timeoutMs}) -> {ok:true, value} | {ok:false, reason:"not-found"|"fetch-failed"}
function ghJson(args, io, { timeoutMs = GH_TIMEOUT_MS } = {}) {
  const r = withDefaults(io).run("gh", args, { timeoutMs });
  if (r.error || r.status !== 0) {
    return { ok: false, reason: !r.error && NOT_FOUND_RE.test(r.stderr) ? "not-found" : "fetch-failed" };
  }
  try {
    return { ok: true, value: JSON.parse(r.stdout) };
  } catch {
    return { ok: false, reason: "fetch-failed" };
  }
}

module.exports = { ghJson };
