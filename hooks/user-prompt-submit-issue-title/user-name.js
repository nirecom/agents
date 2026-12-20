"use strict";
// Whether a PM / retired session's custom-title is a name the user gave it (#3283), and the retired form of
// such a name. Pure: the caller reads the records and the transcript. Heads go through session-name.js only
// (parseHead / retireHead / retiredHead); none is spelled here.

const SN = require("../lib/session-name");

// userNameOf(last, o) -> last when it is the user's name, else null. last is the latest custom-title that was not
// copied over by a /clear; o = {own, prevLast(), sharedLast}. With an own record only its last_emitted is the
// hook's; without one the previous session's own name (read lazily) and the shared last_emitted are too.
function userNameOf(last, o) {
  if (typeof last !== "string") return null;
  const own = o && o.own;
  if (own && own.exists) return last === own.last_emitted ? null : last;
  if (o && typeof o.prevLast === "function" && last === o.prevLast()) return null;
  if (o && last === o.sharedLast) return null;
  return last;
}

// retiredUserName(name, level) -> the user's name under the level's retired head, or null when it already
// carries a retired or obsolete head. An active head is swapped; a head-less name gets the retired head in
// front, its sid- suffix kept and its body cut to fit NAME_MAX.
function retiredUserName(name, level) {
  if (typeof name !== "string") return null;
  const shown = SN.parseHead(name);
  if (shown) return shown.state === "active" ? SN.retireHead(name) : null;
  const head = SN.retiredHead(level === "pml2" ? "pml2" : "pml1");
  const m = name.match(SN.SESSION_NAME_SUFFIX_RE);
  const suffix = m ? name.slice(m.index) : "";
  const body = (m ? name.slice(0, m.index) : name).trim();
  if (!body) return head + suffix;
  const cut = SN.cutTo(body, SN.NAME_MAX - head.length - 1 - suffix.length);
  return cut ? `${head} ${cut}${suffix}` : head + suffix;
}

module.exports = { userNameOf, retiredUserName };
