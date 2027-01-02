"use strict";
// hooks/workflow-state/state-io/release-parts-fold.js — the one reader of the release part events (#2581).

const RELEASE_PART_REASON = "release-part";

// The events of the current issue: everything after the last boundary that ended an issue.
function eventsOfIssue(events) {
  const list = (Array.isArray(events) ? events : []).filter((e) => e && typeof e === "object");
  const last = list.findLastIndex((e) => e.kind === "cycle_boundary" && e.reason !== RELEASE_PART_REASON);
  return list.slice(last + 1);
}

// foldReleaseParts(events) -> {current, total, parts, main_commit, delivered, set_aside, checked, ended, size_choices},
// or null when the current issue declares no release parts. `checked` is null while the declaration is newer.
function foldReleaseParts(events) {
  const own = eventsOfIssue(events);
  if (!own.some((e) => e.kind === "release_parts_declared")) return null;
  const out = {
    current: 1, total: 0, parts: [], main_commit: null, delivered: [], set_aside: [], checked: null, ended: null, size_choices: [],
  };
  for (const e of own) {
    if (e.kind === "cycle_boundary") out.current += 1;
    else if (e.kind === "release_parts_declared") {
      Object.assign(out, { parts: e.parts, total: e.parts.length, main_commit: e.main_commit, checked: null, ended: null });
    } else if (e.kind === "release_part_delivered") {
      out.delivered.push({ part: e.part, env: e.env, history_notes: e.history_notes });
    } else if (e.kind === "release_part_set_aside") {
      const entry = { part: e.part, attempt: e.attempt, status: e.status, branch: e.branch, commit: e.commit };
      const at = out.set_aside.findIndex((s) => s.part === e.part && s.attempt === e.attempt);
      if (at === -1) out.set_aside.push(entry);
      else out.set_aside[at] = entry;
    } else if (e.kind === "release_parts_checked") {
      out.checked = { part: e.part, main_commit: e.main_commit };
    } else if (e.kind === "release_parts_ended") {
      out.ended = { total: e.total, close: e.close, followup: e.followup };
      out.total = e.total;
    } else if (e.kind === "release_size_choice") {
      out.size_choices.push({ part: e.part, point: e.point, max_lines: e.max_lines, choice: e.choice });
    }
  }
  return out;
}

module.exports = { RELEASE_PART_REASON, eventsOfIssue, foldReleaseParts };
