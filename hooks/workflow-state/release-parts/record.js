"use strict";
// hooks/workflow-state/release-parts/record.js — what a release part event must hold (#2581).

const SHA_RE = /^[0-9a-f]{40}$/;
const RELEASE_PART_KINDS = Object.freeze([
  "release_parts_declared", "release_part_delivered", "release_part_set_aside",
  "release_parts_checked", "release_parts_ended", "release_size_choice",
]);

const isSha = (v) => typeof v === "string" && SHA_RE.test(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";
const isCount = (v) => Number.isInteger(v) && v >= 1;

const isPart = (p, i) => Boolean(p) && typeof p === "object" && p.number === i + 1 && isText(p.name)
  && Array.isArray(p.files) && p.files.length > 0 && p.files.every(isText) && typeof p.removes_old_side === "boolean";

// field -> [check, what the field must be], per kind.
const PART = [isCount, "a positive integer"];
const COMMIT = [isSha, "a full commit id"];
const RULES = {
  release_parts_declared: {
    parts: [(v) => Array.isArray(v) && v.every(isPart), "release parts numbered from 1, each with a name, files and removes_old_side"],
    main_commit: COMMIT,
  },
  release_part_delivered: {
    part: PART,
    env: [(v) => Boolean(v) && typeof v === "object" && !Array.isArray(v) && isSha(v.MERGE_SHA), "an object with MERGE_SHA"],
    history_notes: [(v) => typeof v === "string", "a string"],
  },
  release_part_set_aside: {
    part: PART,
    attempt: PART,
    status: [(v) => v === "saved" || v === "done", "saved or done"],
    branch: [isText, "a branch name"],
    commit: COMMIT,
  },
  release_parts_checked: { part: PART, main_commit: COMMIT },
  release_parts_ended: {
    total: [(v) => Number.isInteger(v) && v >= 0, "an integer of 0 or more"],
    close: [(v) => typeof v === "boolean", "a boolean"],
    followup: [(v) => v === null || isCount(v), "null or an issue number"],
  },
  release_size_choice: {
    point: [isText, "a non-empty string"],
    max_lines: [isCount, "a positive integer"],
    part: PART,
    choice: [(v) => v === "split" || v === "single", "split or single"],
  },
};

// eventError(event) -> what is wrong with the event, naming the field and never its value; null when it is sound.
function eventError(event) {
  for (const [field, [check, want]] of Object.entries(RULES[event.kind])) {
    if (!check(event[field])) return `event.${field} must be ${want} (kind=${event.kind})`;
  }
  return null;
}

module.exports = { RELEASE_PART_KINDS, eventError, isSha };
