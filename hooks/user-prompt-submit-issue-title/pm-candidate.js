"use strict";
// The names that carry a PM level head: a PM / retired session's own name, and the retired form of a head a session
// without `pm` still shows. o is title.run's context ({own, seen, copied, judge(candidate), refused(), userBase}); the
// CLI passes none and judges nothing. o.userBase is set to the user's name when the returned name was made from it.

const SN = require("../lib/session-name");
const TJ = require("./title-judge");
const { parts, stripWait } = require("./wait-name");
const { retiredUserName } = require("./user-name");
const { refDisplay } = require("../lib/issue-identity");
const { HOME_UNRESOLVED } = require("../lib/home-repo");

const PM_NAME_RE = /^\S+:(?:\s+|$)/;
// One word cut in the middle of a ref ("o/repo#1…"), left over when the refs alone filled the name.
const CUT_REF_RE = /^\S*[#/]\S*…$/;

// titleInForce(rec, d, transcriptPath, o) -> the title the session shows now, or null (none, or a /clear copy).
function titleInForce(rec, d, transcriptPath, o) {
  if (o) return TJ.titleInForce(o);
  if (!transcriptPath || (d && d.copiedName)) return null;
  // A scratch record: this peek leaves rec's manual cache as it was.
  return require("./custom-title").latestCustomTitleCached({ manual: rec.manual }, transcriptPath);
}

// bodyOf({title, adopted}, first, home) -> what a hook-side title says beside its wait decoration, sid, head, PM name and
// leading refs, or null. Only a title about the same first issue, or one without refs the LLM gave (adopted), counts: a
// name without refs that the hook made is a repo name or a PM name.
function bodyOf({ title, adopted }, first, home) {
  const bare = stripWait(title).replace(SN.SESSION_NAME_SUFFIX_RE, "").trim();
  const { refs, rest } = parts(SN.parseHead(bare) ? SN.stripHead(bare).replace(PM_NAME_RE, "") : bare);
  const usable = refs.length > 0 ? refDisplay(refs[0], home) === refDisplay(first, home) : adopted;
  return usable && rest && !CUT_REF_RE.test(rest) ? rest : null;
}

// pmCandidate(...candidateFor's arguments) -> the PM / retired name, or null. A name the user gave stays (#3283),
// and gets the retired head once on retiring; a hand-made "-obsolete" head stays. Neither holds a refused title back.
// d.hookTitle ({title, adopted}, ./inherited-title.js only) is the hook-side title to take the body from without o.
function pmCandidate(target, rec, d, cwd, now, sid, transcriptPath, home, o) {
  if (home === HOME_UNRESOLVED) return null;
  const retired = target.kind === "retired";
  const refused = Boolean(o) && o.refused();
  const done = Boolean(o) && retired && o.own.retired_done;
  if (done && !refused) return null;
  if (o && retired) o.own.retired_done = true;
  const last = titleInForce(rec, d, transcriptPath, o);
  const shown = SN.parseHead(last);
  if (shown && shown.state === "obsolete" && !refused) return null;
  const first = target.refs[0];
  const fetched = first ? require("./title").titleFor(first, rec, d, cwd, now) : null;
  const compose = (title) => SN.composeSessionName({ kind: "pm", retired, name: target.name, level: target.level, refs: target.refs, title, sessionId: sid, home });
  // No title for #A (none, or given up): the body of the hook-side title speaks for it, then the objective (#3203).
  const withBody = (from) => compose(fetched || (first && from && bodyOf(from, first, home)) || target.objective || null);
  if (!o) return withBody(d && d.hookTitle);
  // Judged against the name without a body, since the body comes from the title being judged.
  const cand = withBody(null);
  if (last === null) return cand;
  const judged = o.judge(cand);
  if (judged.kind === "hook") return withBody(judged);
  if (judged.kind !== "user") return cand;
  const name = retired ? retiredUserName(judged.base, target.level) : null;
  if (name) o.userBase = judged.base;
  return name;
}

// staleHeadName(target, sid, o) -> for a session without `pm` (state says workflow), its last custom-title with an
// active level head moved to that level's retired head (#3056 p3 S3 (f)); null for any other name. Display only.
// A name ending in another session's sid- suffix was copied over (/clear) and speaks for that session: left alone.
function staleHeadName(target, sid, o) {
  if (target.kind !== "none" && target.kind !== "work") return null;
  const last = o.copied ? null : o.seen.title;
  const m = typeof last === "string" ? last.match(SN.SESSION_NAME_SUFFIX_RE) : null;
  const name = m && m[1] !== sid.slice(0, 8) ? null : SN.retireHead(last);
  if (name && o.judge(null).kind === "user") o.userBase = name;
  return name;
}

module.exports = { pmCandidate, staleHeadName };
