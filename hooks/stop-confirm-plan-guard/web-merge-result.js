"use strict";
// stop-confirm-plan-guard/web-merge-result.js — a release merged on the web opens no dialog, so the
// reply that starts the wait is the only place the user reads the reproduction result (#3229). One
// continue asks for the missing line; after that the hook shows it in a notice and lets the turn end.

const fs = require("fs");
const path = require("path");

const NONE = Object.freeze({ kind: "none" });

function progressPath(sid) {
  return path.join(require("../workflow-state").getSessionStateDir(sid), `${sid}.web-merge-result.json`);
}

function readProgress(sid) {
  try {
    const p = JSON.parse(fs.readFileSync(progressPath(sid), "utf8"));
    return p && typeof p === "object" && typeof p.key === "string" ? p : null;
  } catch (_) {
    return null;
  }
}

// writeProgress(sid, key, status) -> whether the whole file was replaced.
function writeProgress(sid, key, status) {
  let tmp = "";
  try {
    const file = progressPath(sid);
    tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ key, status }));
    fs.renameSync(tmp, file);
    return true;
  } catch (_) {
    try { if (tmp) fs.rmSync(tmp, { force: true }); } catch (_e) { /* nothing left to remove */ }
    return false;
  }
}

// showsLine(text, line) -> whether the reply carries the line outside code fences, as a paragraph, a
// list item or one inline code span.
function showsLine(text, line) {
  if (typeof text !== "string") return false;
  const { stripFencedCode } = require("../lib/plan-link-turn-check");
  const wanted = line.trim();
  return stripFencedCode(text).split("\n").some((raw) => {
    const item = raw.trim().replace(/^- /, "").trim();
    return item === wanted || (/^`[^`]*`$/.test(item) && item.slice(1, -1).trim() === wanted);
  });
}

const conv = (text) => require("../lib/conv-lang").withConvLang(text);

function notice(line, why) {
  const text = `[confirm-plan] The PR waits for a merge on the web. Result of the post-fix reproduction run:\n${line}`;
  let shown = text;
  try { shown = conv(text); } catch (_) { /* the bare text still informs */ }
  return { kind: "notice", text: shown, why };
}

// webMergeEnding({sid, text, deadline}) -> {kind: "none"} | {kind: "continue", reason} | {kind: "notice", text, why}.
function webMergeEnding({ sid, text, deadline }) {
  if (!require("../lib/web-merge-poller").pollerIsWaiting(sid)) return NONE;
  const result = require("../lib/reproduction-result").resultOf(sid);
  if (result.kind !== "shown") return NONE;
  try {
    const progress = readProgress(sid);
    const mine = progress && progress.key === result.key ? progress.status : "";
    if (mine === "done") return NONE;
    if (showsLine(text, result.line)) {
      writeProgress(sid, result.key, "done");
      return NONE;
    }
    const why = mine === "asked" ? "the reply still lacks the reproduction result line"
      : require("../lib/presentation-pending").isSuspended(sid) ? "the workflow is suspended"
        : Date.now() >= deadline ? "the time budget of the Stop hook is spent" : "";
    if (why) {
      writeProgress(sid, result.key, "done");
      return notice(result.line, why);
    }
    const reason = conv("[confirm-plan] The PR waits for a merge on the web, and your reply does not show how the bug's " +
      `reproduction ended. Reply once more with the PR URL and this line exactly as it is, outside any code fence:\n${result.line}`);
    return writeProgress(sid, result.key, "asked") ? { kind: "continue", reason }
      : notice(result.line, "the progress file cannot be written");
  } catch (_) {
    return notice(result.line, "the reply check threw");
  }
}

module.exports = { webMergeEnding };
