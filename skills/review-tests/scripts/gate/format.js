"use strict";
// The gate's directive output (#3275): the contract lines, then one line per finding.

const { formatContract, formatLines, percentEncode, withMeaning } = require("../../../../bin/workflow/lib/directive-output");

const ASK_ID = "review-tests.unsupported-language";
const OPTIONS = "write the test in a supported language | do not test these paths | abort";
const noQuote = (s) => String(s).replace(/'/g, "’").replace(/[\r\n]+/g, " ");
const flat = (row) => String(row).replace(/\t/g, " | ");
const NEXT = "The gate step is settled; go to RT-0a.";
const COUNT = "Count HIGH_COUNT in RT-5c and never feed the HIGH rows into the RT-3 codex input. " +
  "Judge each JUDGE row by its pointer file and count it only when that file makes it a gap. Report ADVISORY and NOTE rows; never count them.";

function findingLines(r) {
  const lines = [];
  const all = [r.append.high, r.markers.high, r.heavy.high, r.coverage.high];
  const count = all.reduce((n, l) => n + l.length, 0);
  lines.push("HIGH_COUNT=" + count);
  for (const list of all) for (const e of list) lines.push("HIGH=" + e.kind + " " + flat(e.row));
  for (const e of r.append.judge) lines.push("JUDGE=" + e.kind + " pointer=" + e.pointer + " row=" + flat(e.row));
  for (const e of r.heavy.advisory) lines.push("ADVISORY=" + e.kind + " " + e.row);
  for (const e of r.accepted || []) lines.push("ADVISORY=" + e.kind + " " + flat(e.row));
  for (const n of r.heavy.notes || []) lines.push("NOTE=" + n);
  return lines;
}

// formatGate({append, heavy, coverage, markers?, accepted?, worktree?, session?}) -> directive text.
// accepted: HIGH entries the session accepted (#3267), printed as ADVISORY and never counted.
function formatGate(res) {
  const r = Object.assign({ markers: { high: [] } }, res);
  r.heavy = Object.assign({ high: [], advisory: [], notes: [] }, r.heavy);
  const head = [];
  if (r.worktree !== undefined) head.push("WORKTREE=" + r.worktree);
  if (r.session !== undefined) head.push("SESSION=" + r.session);
  const body = head.concat(findingLines(r));
  const unsupported = r.append.judge.filter((e) => e.kind === "unsupported-language");
  if (unsupported.length > 0) {
    const paths = unsupported.map((e) => e.row.split("\t")[2].replace(/^unsupported-language:/, "")).join(", ");
    const hint = "Ask with AskUserQuestion (QUESTION and OPTIONS_DISPLAY are percent-encoded) per the unsupported-language stop of the JUDGE pointer file before judging any other row; then act on the rest of this output. " + COUNT;
    return formatLines([["ACTION", "ask_user"], ["ASK_ID", ASK_ID],
      ["QUESTION", percentEncode("No supported test language takes " + paths + ". How should review-tests treat these paths?")],
      ["OPTIONS_DISPLAY", percentEncode(OPTIONS)], ["NEXT_HINT", "'" + noQuote(hint) + "'"], ["REASON", "'unsupported-language'"]]) +
      body.join("\n") + "\n";
  }
  return formatContract({ action: "done", hint: noQuote(NEXT + " " + COUNT), reason: "gate-checked", extraLines: body });
}

// formatHalt(reason, detail) -> blocked directive: HALT, surface the detail, emit no sentinel.
function formatHalt(reason, detail) {
  return formatContract({ action: "blocked", reason,
    hint: noQuote(withMeaning("blocked", "HALT, surface this to the user and emit no sentinel: " + detail)) });
}

// formatUnresolved(worktree) -> the staged listing exited 3: no linked worktree, so no check ran.
function formatUnresolved(worktree, session) {
  return formatContract({ action: "done", reason: "worktree-unresolvable",
    hint: "No linked worktree resolved, so the gate ran no check. Take the exit 3 branch of RT-1 (manual files).",
    extraLines: ["WORKTREE=" + worktree, "SESSION=" + session, "HIGH_COUNT=0"] });
}

module.exports = { ASK_ID, flat, formatGate, formatHalt, formatUnresolved };
