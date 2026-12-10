"use strict";
// The inbox lines of the PM level notices (#3056): a `lost` notice (another PM's /pm-promote took this PM's PML2
// record) and a `pm-assign` entry (another PM's /pm-add or /pm-remove on an issue of a repo this PM is PML2 of).
//   isPml2Entry(e) -> whether lineOfPml2 formats e; lineOfPml2(e, homeOf?) -> the one inbox line.
// A lost notice marked level:"pml1" (its PM dropped to PML1) ends with PML1_NOW.
// A pm-assign entry stores its issues in full (owner/repo#N); the line shows a ref of homeOf() as #N (#3026).

const { refDisplay } = require("../../../hooks/lib/issue-identity");
const { PML1_NOW } = require("../../../hooks/pm-session/pml2");

const P = "[pm-inbox]";
const KINDS = new Set(["lost", "pm-assign"]);

const isPml2Entry = (e) => Boolean(e) && KINDS.has(e.kind);
const byOf = (e) => `${e.by_name || "?"} (${e.by_id || "?"})`;
const listOf = (v) => (Array.isArray(v) && v.length ? v.map(String).join(" ") : "(none)");

// shownRef(s, home) -> a stored `repo#N` as the user sees it; any other text as is.
function shownRef(s, home) {
  const m = /^([^#\s]*)#([1-9][0-9]*)$/.exec(String(s));
  if (!m) return String(s);
  return refDisplay(m[1] ? { repo: m[1], number: Number(m[2]) } : { number: Number(m[2]) }, home);
}

function lineOfPml2(e, homeOf) {
  if (e.kind === "lost") {
    const what = e.all ? "all repos" : listOf(e.repos);
    const now = e.level === "pml1" ? ` ${PML1_NOW}` : "";
    return `${P} pml2-lost: ${byOf(e)} became the PML2 of ${what} at=${e.at || "-"}; this PM no longer is. Tell the user; to take it back, the user types /pm-promote.${now}`;
  }
  let home = null;
  try { home = typeof homeOf === "function" ? homeOf() : null; } catch (_) { home = null; }
  const issues = Array.isArray(e.issues) ? e.issues.map((s) => shownRef(s, home)) : e.issues;
  return `${P} pm-assign: ${byOf(e)} ran /pm-${e.op || "?"} ${listOf(issues)} at=${e.at || "-"} (this PM is the PML2 of that repo).`;
}

module.exports = { isPml2Entry, lineOfPml2 };
