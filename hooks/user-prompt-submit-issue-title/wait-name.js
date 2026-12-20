"use strict";
// The session wait decoration of a work / none session name (#3228): `-#A wait #B, #C +K <rest>`, or
// `-wait <refs> <name>` without a leading ref; the " sid-xxxxxxxx" suffix stays. The record keeps the base name
// (wait_base) to restore on clear and the user's own /rename (work_user_name). Form: docs/architecture/claude-code/session-wait.md.

const SN = require("../lib/session-name");
const { refDisplay } = require("../lib/issue-identity");

const SHOWN_REFS = 2;
const WAIT_RE = /^wait [^\s,]*#\d+(?:, [^\s,]*#\d+)*(?: \+\d+)?(?:\s+|$)/;

// parts(name) -> {lead, rest, suffix}: the leading refs as written, the remainder, and the sid- suffix.
function parts(name) {
  const s = String(name || "");
  const m = s.match(SN.SESSION_NAME_SUFFIX_RE);
  const body = (m ? s.slice(0, m.index) : s).trim();
  const { rest } = SN.splitLeadingRefs(body);
  return { lead: body.slice(0, body.length - rest.length).trim(), rest, suffix: m ? m[0] : "" };
}

const joined = (xs) => xs.filter(Boolean).join(" ");

// stripWait(name) -> name without one wait decoration (the leading "-" and the `wait <refs>[ +K]` after the leading refs).
function stripWait(name) {
  if (typeof name !== "string" || !name.startsWith("-")) return name;
  const p = parts(name.slice(1));
  const m = p.rest.match(WAIT_RE);
  return m ? joined([p.lead, p.rest.slice(m[0].length).trim()]) + p.suffix : name;
}

// decorateWait(name, refs, home) -> the decorated name within NAME_MAX; the body after the decoration is cut first.
function decorateWait(name, refs, home) {
  const p = parts(stripWait(name));
  const labels = (refs || []).map((r) => refDisplay(r, home));
  const more = labels.length > SHOWN_REFS ? ` +${labels.length - SHOWN_REFS}` : "";
  const head = `-${joined([p.lead, "wait", labels.slice(0, SHOWN_REFS).join(", ") + more])}`;
  const room = SN.NAME_MAX - p.suffix.length - head.length - 1;
  const rest = p.rest && room > 0 ? SN.cutTo(p.rest, room) : null;
  return joined([head, rest]) + p.suffix;
}

// workUserName(rec, transcriptPath, copied): the latest custom-title becomes rec.work_user_name (decoration stripped)
// unless it is the hook's own last name or a title Claude Code copied over (/clear).
function workUserName(rec, transcriptPath, copied) {
  if (copied || !transcriptPath) return;
  // A scratch record: this read leaves rec's manual cache as it was.
  const last = require("./custom-title").latestCustomTitleCached({ manual: rec.manual }, transcriptPath);
  if (last === null) delete rec.work_user_name;
  else if (typeof last === "string" && last !== rec.last_emitted) rec.work_user_name = stripWait(last);
}

// nameFor({target, rec, wait, candidate, transcriptPath, copied, home}) -> {name, keep}: the name a work / none session
// asks for with the wait considered; keep stops the later fallbacks (resume, stale head). null: not handled.
function nameFor(o) {
  const { target, rec } = o;
  if (target.kind !== "work" && target.kind !== "none") return null;
  workUserName(rec, o.transcriptPath, o.copied);
  const user = typeof rec.work_user_name === "string" ? rec.work_user_name : null;
  if (o.wait && Array.isArray(o.wait.refs) && o.wait.refs.length > 0) {
    const base = user || o.candidate || stripWait(rec.last_emitted);
    if (!base) return null;
    rec.wait_base = base;
    return { name: decorateWait(base, o.wait.refs, o.home), keep: true };
  }
  if (typeof rec.wait_base === "string") {
    const name = rec.wait_base;
    delete rec.wait_base;
    return { name, keep: true };
  }
  return user ? { name: null, keep: false } : null;
}

module.exports = { decorateWait, stripWait, workUserName, nameFor };
