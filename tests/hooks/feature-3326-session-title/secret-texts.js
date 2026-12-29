"use strict";
// Titles that look like secrets, and ordinary ones that only share a word with them (#3326 decision 13). No case markers.
// Used by check-cases.js, body-cases.js and tests/bin/feature-2576-from-handoff/rename-title-check.js. Every value is
// made up and joined at run time, so no scan of this file finds one.
const join = (...parts) => parts.join("");
const pem = (edge) => join("-----", edge, " PRIVATE", " KEY-----");

const KEY = join("s", "k-", "ab12".repeat(6));
const SHAPED = {
  "an API key": `Rotate ${KEY}`,
  "a token": `Use ${join("gh", "p_", "Ab12".repeat(6))} here`,
  "a PEM block": `${pem("BEGIN")} abcd ${pem("END")}`,
  "a URL with userinfo": join("Open https:", "//someone:letmein", "@h.example"),
};
// [title, the value the word names]
const WORDED = {
  "a word and a value with a digit": [join("api", "_key=", "abc123"), "abc123"],
  "a word and a value with a symbol": [join("pass", "word: ", "blue-horse"), "blue-horse"],
  "a word and a quoted value with a digit": [join("pass", "word: ", '"horse7"'), "horse7"],
  "an option and its value": [join("run --", "token ", "abc.def"), "abc.def"],
  "an Authorization header": [join("Author", "ization: Bearer ", "abc_def"), "abc_def"],
};
const REFUSED = Object.assign({}, SHAPED, Object.fromEntries(Object.entries(WORDED).map(([k, [t]]) => [k, t])));
const ORDINARY = ["Password: reset flow", "auth: \u30ed\u30b0\u30a4\u30f3\u4fee\u6b63", 'Password: "reset" flow', "Fix login"];

module.exports = { KEY, SHAPED, WORDED, REFUSED, ORDINARY, BAD: REFUSED["a word and a value with a digit"] };
