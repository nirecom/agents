"use strict";
// The session names find-peer looks up (#2668): work "#A[ #B …] <title> sid-xxxxxxxx",
// pm "[PM] <PM name>: [#A …] <title of #A | objective> sid-xxxxxxxx" (#2941; "[PML2]" for a PML2, #3056), none "<repo> sid-xxxxxxxx". The suffix is the first 8
// hex digits of a UUID session id, lower-cased; a non-UUID id gets none. Matching reads the suffix
// through SESSION_NAME_SUFFIX_RE only. Design: docs/architecture/cross-session-messaging.md.

const { parseIssueToken } = require("./parse-closes-issues");
const { refDisplay } = require("./issue-identity");

const TITLE_MAX = 200;
// NAME_MAX counts .length (UTF-16 code units, never fewer than code points), so the name fits either count.
const NAME_MAX = 200;
const ELLIPSIS = "…";
const SESSION_NAME_SUFFIX_RE = /\ssid-([0-9a-f]{8})$/;
// The PM session name's head per PM level (#3056); an unknown or missing level heads "[PM]".
const LEVEL_HEAD = Object.freeze({ pml1: "[PM]", pml2: "[PML2]" });
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// PM_HEAD_SOURCE: a RegExp source matching exactly one head of LEVEL_HEAD (bin/peer-msg.d/remarks.js builds on it).
const PM_HEAD_SOURCE = [...new Set(Object.values(LEVEL_HEAD))].map(escapeRe).join("|");
const PM_NAME_PREFIX_RE = new RegExp(`^(?:${PM_HEAD_SOURCE})\\s`);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = Object.freeze(["work", "pm", "none"]);

// cleanTitle(raw) -> control characters and space runs collapsed, cut at TITLE_MAX code points; null when empty.
function cleanTitle(raw) {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const t = Array.from(raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, TITLE_MAX).join("").trim();
  return t || null;
}

// sessionSuffix(sessionId) -> " sid-xxxxxxxx", or "" when the id is not a UUID.
function sessionSuffix(sessionId) {
  return typeof sessionId === "string" && UUID_RE.test(sessionId) ? ` sid-${sessionId.slice(0, 8).toLowerCase()}` : "";
}

// cutTo(text, budget) -> text within budget code units: whole, or cut on a code point with a trailing "…";
// null when not even one code point and the "…" fit.
function cutTo(text, budget) {
  if (text.length <= budget) return text;
  let out = "";
  for (const cp of text) {
    if (out.length + cp.length + ELLIPSIS.length > budget) break;
    out += cp;
  }
  return out ? out + ELLIPSIS : null;
}

const joined = (parts) => parts.filter(Boolean).join(" ");

// fitRefs(head, labels, room) -> head and the labels that fit from the start, the rest as "+N" (all "+N" at worst).
function fitRefs(head, labels, room) {
  const n = labels.length;
  for (let k = n - 1; k > 0; k--) {
    const s = joined([...head, ...labels.slice(0, k), `+${n - k}`]);
    if (s.length <= room) return s;
  }
  return joined([...head, `+${n}`]);
}

// composeSessionName({kind, level, name, refs, title, repo, sessionId, home}) -> the name within NAME_MAX; pure.
// Cut order: the title (code point cut, "…"), then the title dropped, then the refs past the first that fit
// as "+N". The level head (LEVEL_HEAD), the PM name and the suffix always stay; a ref is shown through refDisplay against home.
function composeSessionName(o) {
  const { kind, level, name, refs, title, repo, sessionId, home } = o || {};
  if (!KINDS.includes(kind)) throw new Error(`session-name: unknown kind ${JSON.stringify(kind)}`);
  const suffix = sessionSuffix(sessionId);
  const room = NAME_MAX - suffix.length;
  if (kind === "none") {
    const r = cleanTitle(repo);
    return (r ? cutTo(r, room) || "" : "") + suffix;
  }
  const head = kind === "pm" ? [Object.hasOwn(LEVEL_HEAD, level) ? LEVEL_HEAD[level] : LEVEL_HEAD.pml1, typeof name === "string" && name ? `${name}:` : null] : [];
  const labels = (Array.isArray(refs) ? refs : []).map((ref) => refDisplay(ref, home));
  const base = joined([...head, ...labels]);
  const t = cleanTitle(title);
  if (t) {
    const cut = cutTo(t, room - base.length - (base ? 1 : 0));
    if (cut) return joined([base, cut]) + suffix;
  }
  return (base.length <= room ? base : fitRefs(head, labels, room)) + suffix;
}

const isRefWord = (w) => w.includes("#") && Boolean(parseIssueToken(w));
const textOf = (args) => (Array.isArray(args) ? args.join(" ") : String(args || ""));

// splitLeadingRefs(text) -> {refs, rest}: the refs at the head (split on spaces / commas), and the
// verbatim remainder from the first non-ref word, ends trimmed ("" when none); a #N in rest is no ref.
function splitLeadingRefs(text) {
  const s = String(text || "");
  const refs = [];
  const re = /[^\s,]+/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (!isRefWord(m[0])) return { refs, rest: s.slice(m.index).trim() };
    refs.push(parseIssueToken(m[0]));
  }
  return { refs, rest: "" };
}

// parsePmInitArgs(args) -> {name, refs, objective} for `<name> [#A…] [theme]`: the first word is the
// PM name unless it is an issue ref (null then; validity is schema.isValidPmName), then the leading refs,
// and the verbatim rest as the objective (null when empty).
function parsePmInitArgs(args) {
  const text = textOf(args);
  const m = text.match(/[^\s,]+/);
  const name = m && !isRefWord(m[0]) ? m[0] : null;
  const { refs, rest } = splitLeadingRefs(name ? text.slice(m.index + m[0].length) : text);
  return { name, refs, objective: rest || null };
}

// parsePmAssignArgs(args) -> {refs, reason} for `/pm-add|/pm-remove #A… [reason]` (reason null when empty).
function parsePmAssignArgs(args) {
  const { refs, rest } = splitLeadingRefs(textOf(args));
  return { refs, reason: rest || null };
}

// repoNameOf(originUrl) -> the repo part of an origin URL ("o/r.git" -> "r"), or null.
function repoNameOf(url) {
  if (typeof url !== "string") return null;
  const seg = url.trim().replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).pop();
  return cleanTitle(seg);
}

// The resume mark: SessionStart (source resume) arms it in the session's control dir, and the first
// UserPromptSubmit after it takes it to give the name again. Both fail-open.
const RESUME_MARK_FILE = "session-name-resume";

function armResumeMark(sid) {
  try {
    const fs = require("fs");
    const { controlPath } = require("../workflow-state/state-io/control-dir");
    fs.writeFileSync(controlPath(sid, RESUME_MARK_FILE, { forWrite: true }), "");
    return true;
  } catch (_) {
    return false;
  }
}

// takeResumeMark(sid) -> true when the mark was there; it is removed either way.
function takeResumeMark(sid) {
  try {
    const fs = require("fs");
    const { controlPath } = require("../workflow-state/state-io/control-dir");
    fs.unlinkSync(controlPath(sid, RESUME_MARK_FILE));
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = {
  TITLE_MAX, NAME_MAX, SESSION_NAME_SUFFIX_RE, PM_NAME_PREFIX_RE, PM_HEAD_SOURCE, LEVEL_HEAD, KINDS, RESUME_MARK_FILE,
  cleanTitle, sessionSuffix, composeSessionName, splitLeadingRefs, parsePmInitArgs, parsePmAssignArgs, repoNameOf,
  armResumeMark, takeResumeMark,
};
