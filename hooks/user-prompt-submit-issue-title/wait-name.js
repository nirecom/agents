"use strict";
// The session wait decoration of a work / none session name (#3228): `-#A wait #B, #C +K <rest>`, or
// `-wait <refs> <name>` without a leading ref; the " sid-xxxxxxxx" suffix stays. The record keeps the base name
// (wait_base) to restore on clear and the user's own /rename (work_user_name). Form: docs/architecture/claude-code/session-wait.md.

const SN = require("../lib/session-name");
const { refDisplay } = require("../lib/issue-identity");

const SHOWN_REFS = 2;
const WAIT_RE = /^wait [^\s,]*#\d+(?:, [^\s,]*#\d+)*(?: \+\d+)?(?:\s+|$)/;
const MORE_RE = /^\+\d+(?=\s|$)/;

// parts(name) -> {refs, lead, rest, suffix}: the leading refs parsed and as written (a "+N" right after them is part of
// them), the remainder, and the sid- suffix.
function parts(name) {
  const s = String(name || "");
  const m = s.match(SN.SESSION_NAME_SUFFIX_RE);
  const body = (m ? s.slice(0, m.index) : s).trim();
  const { refs, rest } = SN.splitLeadingRefs(body);
  const more = refs.length > 0 && MORE_RE.exec(rest);
  const text = more ? rest.slice(more[0].length).trim() : rest;
  return { refs, lead: body.slice(0, body.length - text.length).trim(), rest: text, suffix: m ? m[0] : "" };
}

const joined = (xs) => xs.filter(Boolean).join(" ");

// stripWait(name) -> name without one wait decoration (the leading "-" and the `wait <refs>[ +K]` after the leading refs).
function stripWait(name) {
  if (typeof name !== "string" || !name.startsWith("-")) return name;
  const p = parts(name.slice(1));
  const m = p.rest.match(WAIT_RE);
  return m ? joined([p.lead, p.rest.slice(m[0].length).trim()]) + p.suffix : name;
}

// leadForms(p) -> the leading refs of parts() p from whole down to the first one: "+N" goes first, then refs from the back.
function leadForms({ refs, lead }) {
  const words = lead.split(/[\s,]+/).slice(0, refs.length);
  return [lead, ...words.map((_, i) => words.slice(0, words.length - i).join(" "))];
}

// decorateWait(name, refs, home) -> the decorated name within NAME_MAX, the sid suffix always kept. The body is cut or
// dropped first, then the leading refs down to one, the second wait ref, the last leading ref; a ref is never cut. The
// name without a decoration when not even one wait ref fits.
function decorateWait(name, refs, home) {
  const plain = stripWait(name);
  const p = parts(plain);
  const labels = (refs || []).map((r) => refDisplay(r, home));
  const waits = (n) => labels.slice(0, n).join(", ") + (labels.length > n ? ` +${labels.length - n}` : "");
  const leads = leadForms(p);
  const heads = [...leads.map((lead) => [lead, waits(SHOWN_REFS)]), [leads.at(-1), waits(1)], ["", waits(1)]].map(([lead, w]) => `-${joined([lead, "wait", w])}`);
  const room = SN.NAME_MAX - p.suffix.length;
  const head = heads.find((h) => h.length <= room);
  if (head === undefined) return plain;
  return joined([head, p.rest && SN.cutTo(p.rest, room - head.length - 1)]) + p.suffix;
}

// moveSid(name, fromSid, toSid) -> name with its sid suffix moved to toSid when it ends in fromSid's; else name.
function moveSid(name, fromSid, toSid) {
  const from = SN.sessionSuffix(fromSid);
  return from && typeof name === "string" && name.endsWith(from) ? name.slice(0, -from.length) + SN.sessionSuffix(toSid) : name;
}

// workUserName(rec, transcriptPath, copied, judged?): judged (./title-judge.js) decides rec.work_user_name. Without it
// the latest custom-title is the user's (decoration stripped) unless it is the hook's own last name or a title Claude
// Code copied over (/clear).
function workUserName(rec, transcriptPath, copied, judged) {
  if (judged) {
    if (judged.kind === "user") rec.work_user_name = judged.base;
    else delete rec.work_user_name;
    return;
  }
  if (copied || !transcriptPath) return;
  // A scratch record: this read leaves rec's manual cache as it was.
  const last = require("./custom-title").latestCustomTitleCached({ manual: rec.manual }, transcriptPath);
  if (last === null) delete rec.work_user_name;
  else if (typeof last === "string" && last !== rec.last_emitted) rec.work_user_name = stripWait(last);
}

// unseenUserName(o) -> the user's name behind the display the hook gave last when no title is visible, or null.
function unseenUserName({ rec, own, judged, copied }) {
  if (judged.kind !== "none" || copied) return null;
  if (own.user_base && own.user_base.shown === own.last_emitted) return own.user_base.name;
  return typeof rec.wait_base === "string" && rec.work_user_name === rec.wait_base ? rec.wait_base : null;
}

// nameFor({target, rec, own, wait, candidate, judged, copied, home, sid, prevSid}) -> {name, keep, userBase}: the name
// a work / none session asks for with the wait considered; keep stops the later fallbacks (resume, stale head),
// userBase is the user's name it was made from, or null. null: not handled. The base of the decoration, in order:
// the user's name, this prompt's candidate (always there for a rejected title), the hook-side title in force, the own
// and the shared last_emitted. A decoration the hook gave may be cut, so rec.wait_base speaks for it.
function nameFor(o) {
  const { target, rec, own, judged } = o;
  if (target.kind !== "work" && target.kind !== "none") return null;
  const move = (name) => moveSid(name, o.prevSid, o.sid);
  const baseOf = (shown) => {
    const plain = stripWait(shown);
    return plain !== shown && shown === rec.last_emitted && !rec.adopted && typeof rec.wait_base === "string" ? rec.wait_base : plain;
  };
  const user = judged.kind === "user" ? judged.base : unseenUserName(o);
  if (user === null) workUserName(rec, null, false, judged);
  else rec.work_user_name = user;
  if (o.wait && Array.isArray(o.wait.refs) && o.wait.refs.length > 0) {
    const shown = judged.kind === "hook" ? judged.title : null;
    const base = SN.oneLine(user || o.candidate || move(baseOf(shown) || baseOf(own.last_emitted) || baseOf(rec.last_emitted)));
    if (!base) return null;
    rec.wait_base = base;
    return { name: decorateWait(base, o.wait.refs, o.home), keep: true, userBase: user === null ? null : base };
  }
  if (judged.kind === "rejected") {
    delete rec.wait_base;
    return { name: o.candidate, keep: true, userBase: null };
  }
  if (typeof rec.wait_base === "string") {
    const name = user === null ? move(rec.wait_base) : user;
    delete rec.wait_base;
    if (user === null || name !== judged.title) return { name, keep: true, userBase: user };
  }
  return user === null ? null : { name: null, keep: false, userBase: null };
}

module.exports = { parts, decorateWait, stripWait, moveSid, workUserName, nameFor };
