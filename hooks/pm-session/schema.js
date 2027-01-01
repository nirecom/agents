"use strict";
// SSOT of the `pm` state key (#2941): the tag syntax, the two predicates, and issue identity.
// pm = {id, name, issues: [{number, repo?}], objective, current_since, upstream_session_id,
//       assignment_log: [{at, op, issues, reason}], sequence: {updated_at, tables, unverified}, archived_at,
//       meta_children?: {<meta ref>: [child ref]}, seen_notifications?: [id] (last SEEN_NOTIFICATIONS_MAX),
//       legacy_tags?: [tag], repo?: owner/repo or local:<git common dir> of the checkout it was made in (#3383)} (#3205). An unmigrated pm still has tag / retired_tags / rename_pending instead.
// assignment_log[].reason is a non-empty string (REASON_UNSTATED when none was given). sequence.unverified
// is {reason, at} | null, reason one of UNVERIFIED_REASONS; only a passing check clears it.
// hasPmMark: the key exists (archived included); isActivePm: and archived_at is null.
// Issue identity (resolveRepo / repoOf / sameIssue / toRef / refLabel) is hooks/lib/issue-identity.js, re-exported here.
// Dependency-free beyond that module: required by state-io's zombie sweep.

const PM_NAME_RE = /^[A-Za-z0-9-]{1,40}$/;
const PM_TAG_RE = PM_NAME_RE;
const PM_ID_RE = /^pm-[a-z2-7]{10}$/;
const PM_OPS = Object.freeze(["init", "add", "remove", "inherit"]);
const REASON_UNSTATED = "reason not stated";
const UNVERIFIED_REASONS = Object.freeze(["gh_exec_failed", "timeout", "budget-exhausted", "spawn-failed", "parse_failed", "removed"]);
const SEEN_NOTIFICATIONS_MAX = 200;
// pm.pml2?: {repos: [{repo, at}], all: {at, excluded} | null} and pm.pml2_notices?: [{id, at, kind, repos, all, by_id,
// by_name}] are the PM level record and its unread notices (#3056); ./pml2.js owns the rule over them.

function isValidPmName(name) {
  return typeof name === "string" && PM_NAME_RE.test(name);
}

// nameOf(pm) -> the PM name; an unmigrated pm shows its tag.
function nameOf(pm) {
  if (pm && typeof pm.name === "string") return pm.name;
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (pm && typeof pm.tag === "string") return pm.tag;
  // --- END temporary: pm.tag → pm.id migration ---
  return null;
}

// pmKeyOf(pm) -> the generation key: the PM id, or legacy:<lower tag> before the migration.
function pmKeyOf(pm) {
  if (!pm || typeof pm !== "object") return null;
  if (typeof pm.id === "string" && pm.id) return pm.id;
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (typeof pm.tag === "string" && pm.tag) return `legacy:${pm.tag.toLowerCase()}`;
  // --- END temporary: pm.tag → pm.id migration ---
  return null;
}

function hasPmMark(state) {
  return Boolean(state) && typeof state === "object" && Boolean(state.pm) && typeof state.pm === "object" && !Array.isArray(state.pm);
}

function isActivePm(state) {
  return hasPmMark(state) && !state.pm.archived_at;
}

const sameTag = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

const { resolveRepo, repoOf, sameIssue, toRef, refLabel } = require("../lib/issue-identity");

module.exports = {
  PM_NAME_RE, PM_TAG_RE, PM_ID_RE, PM_OPS, REASON_UNSTATED, UNVERIFIED_REASONS, SEEN_NOTIFICATIONS_MAX, isValidPmName, nameOf, pmKeyOf, hasPmMark, isActivePm, sameTag, resolveRepo, repoOf, sameIssue, toRef, refLabel,
};
