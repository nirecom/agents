"use strict";
// verdictOf(sid, key) -> present | absent | unknown: whether the PM verdict of a review request is already
// recorded, read only (#3171). The PR decision comes from these records alone, never from the ack text.
//   plan-review:<run>        -> the supervisor state audit.ledger entry of that run id: terminal with a
//                               verdict = present, armed = absent; no state, no entry or any other outcome = unknown.
//   pr-review:<PR>-r<round>  -> the pm-review rows: a pm row of that round and run pr:<PR> = present, else
//                               absent; an unreadable record = unknown.

const path = require("path");
const C = require("./common");

function planVerdict(sid, runId) {
  const st = require(path.join(C.HOOKS, "lib", "supervisor-state-writer", "append")).readState(sid);
  const ledger = st && st.audit && Array.isArray(st.audit.ledger) ? st.audit.ledger : null;
  const e = ledger ? ledger.filter((x) => x && x.id === runId).pop() : null;
  if (!e) return "unknown";
  if (e.outcome === "terminal" && e.verdict !== null && e.verdict !== undefined) return "present";
  return e.outcome === "armed" ? "absent" : "unknown";
}

function prVerdict(sid, id) {
  const m = /^([1-9][0-9]*)-r([1-9][0-9]*)$/.exec(id);
  if (!m) return "unknown";
  const W = require(path.join(C.HOOKS, "lib", "pm-review-writer"));
  const store = require(path.join(C.HOOKS, "..", "bin", "lib", "codex-review-loop", "review-rounds-store.js"));
  // readPmRows skips a line that is not JSON; a record with such a line cannot say a row is absent.
  let read;
  try { read = store.readRows(sid, "pm-review", { strict: true }); } catch { return "unknown"; }
  if (read.unreadable > 0) return "unknown";
  const rows = read.parsed.filter((r) => r && typeof r === "object");
  const hit = rows.some((r) => r.source === W.SOURCE_PM && r.counter_round === Number(m[2]) && r.run_id === `${W.PR_RUN_PREFIX}${m[1]}`);
  return hit ? "present" : "absent";
}

function verdictOf(sid, key) {
  const i = String(key).indexOf(":");
  const kind = String(key).slice(0, i);
  const id = String(key).slice(i + 1);
  try {
    if (kind === "plan-review") return planVerdict(sid, id);
    if (kind === "pr-review") return prVerdict(sid, id);
  } catch { /* an unreadable source is unknown */ }
  return "unknown";
}

module.exports = { verdictOf };
