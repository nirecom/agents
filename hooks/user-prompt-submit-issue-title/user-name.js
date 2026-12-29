"use strict";
// The retired form of a name the user gave a PM session (#3283); whose name a title is: ./title-judge.js. Pure.
// Heads go through session-name.js only (parseHead / retireHead / retiredHead); none is spelled here.

const SN = require("../lib/session-name");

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

module.exports = { retiredUserName };
