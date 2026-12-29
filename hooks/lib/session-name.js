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
// A retired PM's head: the level head with the postfix inside the bracket ("[PML2-retired]", #3056 p3 S3).
const RETIRED_POSTFIX = "-retired";
// A hand-made postfix after the bracket ("[PML2]-obsolete") that the title hook leaves alone.
const OBSOLETE_POSTFIX = "-obsolete";
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const retiredHead = (level) => `${LEVEL_HEAD[level].slice(0, -1)}${RETIRED_POSTFIX}]`;
// levelHead(level, retired) -> the head of a PM session at level.
function levelHead(level, retired) {
  const lv = Object.hasOwn(LEVEL_HEAD, level) ? level : "pml1";
  return retired ? retiredHead(lv) : LEVEL_HEAD[lv];
}
// HEAD_FORMS: [head, {level, state}] for the 6 display heads (active, retired, obsolete per level).
const HEAD_FORMS = Object.keys(LEVEL_HEAD).flatMap((level) => [
  [LEVEL_HEAD[level], { level, state: "active" }],
  [retiredHead(level), { level, state: "retired" }],
  [LEVEL_HEAD[level] + OBSOLETE_POSTFIX, { level, state: "obsolete" }],
]).sort((a, b) => b[0].length - a[0].length);
// HEAD_DISPLAY_SOURCE: a RegExp source matching one whole head of HEAD_FORMS. Display only: no role is judged by it.
const HEAD_DISPLAY_SOURCE = HEAD_FORMS.map(([h]) => escapeRe(h)).join("|");
const HEAD_RE = new RegExp(`^(${HEAD_DISPLAY_SOURCE})(?=\\s|$)`);

// parseHead(name) -> {level, state: "active"|"retired"|"obsolete"} of the name's head, or null. Display use only.
function parseHead(name) {
  const m = typeof name === "string" ? HEAD_RE.exec(name) : null;
  const f = m && HEAD_FORMS.find(([h]) => h === m[1]);
  return f ? Object.assign({}, f[1]) : null;
}
// retireHead(name) -> name with its active level head swapped for that level's retired head, the rest kept; null otherwise.
function retireHead(name) {
  const h = parseHead(name);
  return h && h.state === "active" ? retiredHead(h.level) + name.slice(LEVEL_HEAD[h.level].length) : null;
}
// stripHead(name) -> name without its level head (any HEAD_FORMS) and the space after it.
const stripHead = (name) => name.replace(HEAD_RE, "").trim();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = Object.freeze(["work", "pm", "none"]);

// oneLine(raw) -> control characters and space runs collapsed, never cut; "" for a non-string.
function oneLine(raw) {
  // eslint-disable-next-line no-control-regex
  return typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
}

// cleanTitle(raw) -> oneLine cut at TITLE_MAX code points; null when empty.
function cleanTitle(raw) {
  return Array.from(oneLine(raw)).slice(0, TITLE_MAX).join("").trim() || null;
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

// fitName(name) -> name within NAME_MAX: whole, or its body cut with a trailing "…" and its sid suffix kept.
function fitName(name) {
  if (name.length <= NAME_MAX) return name;
  const m = SESSION_NAME_SUFFIX_RE.exec(name);
  const suffix = m ? m[0] : "";
  return (cutTo(name.slice(0, name.length - suffix.length), NAME_MAX - suffix.length) || "") + suffix;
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

// composeSessionName({kind, level, retired, name, refs, title, repo, sessionId, home}) -> the name within NAME_MAX; pure.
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
  const head = kind === "pm" ? [levelHead(level, o.retired), typeof name === "string" && name ? `${name}:` : null] : [];
  const labels = (Array.isArray(refs) ? refs : []).map((ref) => refDisplay(ref, home));
  const base = joined([...head, ...labels]);
  const t = cleanTitle(title);
  if (t) {
    const cut = cutTo(t, room - base.length - (base ? 1 : 0));
    if (cut) return joined([base, cut]) + suffix;
  }
  return (base.length <= room ? base : fitRefs(head, labels, room)) + suffix;
}

const isRefWord =(w) => w.includes("#") && Boolean(parseIssueToken(w));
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

// The resume mark: SessionStart (source resume or clear) arms it in the session's control dir with the source, and
// the first UserPromptSubmit after it takes it to give the name again. Both fail-open.
const RESUME_MARK_FILE = "session-name-resume";
const MARK_SOURCES = ["resume", "clear"];

function armResumeMark(sid, source) {
  try {
    const fs = require("fs");
    const { controlPath } = require("../workflow-state/state-io/control-dir");
    fs.writeFileSync(controlPath(sid, RESUME_MARK_FILE, { forWrite: true }), MARK_SOURCES.includes(source) ? source : "resume");
    return true;
  } catch (_) {
    return false;
  }
}

// takeResumeMark(sid) -> the mark's source ("resume" | "clear"; an empty mark reads "resume"), or null when there
// was none; it is removed either way.
function takeResumeMark(sid) {
  try {
    const fs = require("fs");
    const { controlPath } = require("../workflow-state/state-io/control-dir");
    const p = controlPath(sid, RESUME_MARK_FILE);
    let source = "resume";
    try { source = fs.readFileSync(p, "utf8").trim() || "resume"; } catch (_) { /* unlink decides */ }
    fs.unlinkSync(p);
    return MARK_SOURCES.includes(source) ? source : "resume";
  } catch (_) {
    return null;
  }
}

module.exports = {
  TITLE_MAX, NAME_MAX, SESSION_NAME_SUFFIX_RE, LEVEL_HEAD, RETIRED_POSTFIX, HEAD_DISPLAY_SOURCE, KINDS, RESUME_MARK_FILE,
  parseHead, retireHead, retiredHead, levelHead, stripHead, cutTo, oneLine, cleanTitle, fitName, sessionSuffix, composeSessionName, splitLeadingRefs, parsePmInitArgs, parsePmAssignArgs, repoNameOf,
  armResumeMark, takeResumeMark,
};
