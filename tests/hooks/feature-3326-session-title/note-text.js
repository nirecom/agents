"use strict";
// What each rename note must say (#3326 decision 6), read from the context the hook made. No case markers.
// Every element is looked for on its own by a loose pattern: a dropped element fails, a reworded one does not. A
// condition, what to do under it and a prohibition are read inside one clause, so an element that moved to another
// condition, or was reversed, fails as well. note-text-check.js gives every element its right and wrong texts.
const assert = require("node:assert");
const { noteOf } = require("./world");
const { recordNoteOf } = require("./hosts");

// clauses(t) -> the sentences of t, each cut again where a contrast or a semicolon starts another statement.
const clauses = (t) => t.split(/[.!?](?=\s|$)|\n|;|,?\s+(?:but|while|whereas|however)\b/i);
// clause(all, no) -> some clause matches every pattern of `all` and none of `no`.
const clause = (all, no = []) => (t) => clauses(t).some((c) => all.every((re) => re.test(c)) && !no.some((re) => re.test(c)));

// quiet(condition, not) -> one clause holds the condition, "do nothing" and "do not tell the user", none of them reversed.
const NOTHING = /\bdo nothing\b|\bskip\b|\bignore\b|\bstop\b/i;
const SILENT = /\b(not|never|without)\s+(\w+\s+){0,2}(tell|telling|mention|inform|notify|report|say)|\bsilently\b|\bsay nothing\b/i;
const quiet = (condition, not) => clause([...condition, NOTHING, SILENT], [...not,
  /\b(not|never)\s+(just\s+|simply\s+)?(do nothing|skip|ignore|stop)\b/i, /\b(not|never)\s+(forget|fail|hesitate)\b/i,
  /\b(unless|except|even if|even when|again|anyway|regardless)\b/i]);

// ORDER: an order to rename after all, by the tool or otherwise; "do not call the tool" is none.
const ORDER = /(?<!(?:\b(?:not|never|without)|n't)\s+(?:\w+\s+)?)\b(?:call|calling|use|using|run|running|invoke|invoking|rename|renaming)\b[^.;]{0,40}\b(?:tool|session|title|it|renameSession)\b/i;
const ALWAYS = /\b(always|anyway|regardless|even then|even so|in any case|in every case)\b/i;
// noOrder(when) -> no clause of the whole note orders the rename under that condition or under every one: a second
// sentence, or the other half of the same one, must not take "do nothing" back. "Call it unless ..." takes nothing back.
const noOrder = (when) => (t) => !clauses(t).some((c) => ORDER.test(c) && (when.test(c) || ALWAYS.test(c)) && !/\b(unless|except)\b/i.test(c));
const both = (f, g) => (t) => f(t) && g(t);
// NO_TOOL is narrower than TOOL_GONE: "if the tool is not deferred, call it" is a right order.
const NO_TOOL = /\btool\b[^.,;]{0,20}(?:\bnot|n't)\s+(?:be\s+)?(?:available|found|there|exist)|\btool\b[^.,;]{0,20}\b(?:missing|unavailable|absent)\b|\bno such tool\b/i;
const TOOL_GONE = /(?<!\bdo )\b(no|not|cannot|missing|unavailable|absent)\b[^.,;]{0,60}\b(tool|found|exists?|available)\b|\btool\b[^.,;]{0,60}(\bnot\b|n't|\bmissing\b|\bunavailable\b|\babsent\b)/i;

const BAN = "\\b(?:never|do not|don't|must not)\\s+(?:ever\\s+)?";
const PUT = "(?:put|include|write|add)\\b";
const START = "(?:start|begin)\\b";
const FOLLOW = "(?:follow|obey|carry out|act on|execute)\\b";
// These turn a direct prohibition into its opposite: "never start the title without [PM]".
const TURNED = /\b(without|unless|except)\b/i;
// banned(verb, ...things) -> a clause forbids that verb directly and names every thing after it.
const banned = (verb, ...things) => (t) => clauses(t).some((s) => {
  const m = new RegExp(BAN + verb, "i").exec(s);
  const rest = m && s.slice(m.index + m[0].length);
  return Boolean(m) && !TURNED.test(rest) && things.every((re) => re.test(rest));
});
const TITLE = /\btitles?\b/i;

const EVERY = [
  ["the tool is to be called", clause([/\b(call|use|run)\b[^\n]{0,60}renameSession/i],[/\b(not|never|n't)\s+(call|use|run)\b/i])],
  ["isAskedFor is false", clause([/isAskedFor[^\n]{0,20}false/], [/isAskedFor[^\n]{0,20}(\bnot\b|\bnever\b|n't|\btrue\b)/i])],
  ["a deferred tool is searched for", clause([/\bdeferred\b/i, /\bsearch/i], [/\b(not|never|without)\s+(a\s+)?(deferred|search)/i])],
  ["without the tool: do nothing, and do not tell the user",
    both(quiet([TOOL_GONE], [/\bnot (missing|unavailable|absent)\b/i]), noOrder(NO_TOOL))],
  ["already renamed in this turn for /resume-session: do nothing, and do not tell the user",
    both(quiet([/\/resume-session\b/, /\brenamed\b/i, /\bturn\b/i], [/(\bnot\b|\bnever\b|n't\b)[^,;]{0,30}\brenamed\b/i]), noOrder(/\/resume-session\b/))],
];
const NO_INSTRUCTION = /\b(not|never)(\s+(as|an?|any|the|to|be|treated|read|taken))*\s+instructions?\b/i;
// The place is told before the sid, in one sentence, and no word of the other end stands between them.
const AT_END = /(?<!\b(?:not|never)\s)\b(end|ends|ending|append|appended|followed by)\b((?!\b(start|begin|front|prefix|prepend))[^.\n])*$/i;
const SAME = [
  ["the name is data and no instruction, in one sentence", clause([/\bdata\b/i, NO_INSTRUCTION], [/\b(not|never)\s+data\b/i])],
  ["the same value", clause([/\b(exact|exactly|same|verbatim|unchanged|as is|as-is)\b/i], [/\b(not|never)\s+(\w+\s+){0,3}(exact|exactly|same|verbatim|unchanged)\b/i])],
];
const BANS = [
  ["no secrets", banned(PUT, /\b(secret|credential)/i, TITLE)],
  ["no personal information", banned(PUT, /\bpersonal/i, TITLE)],
  ["no URL", banned(PUT, /\bURLs?\b/i, TITLE)],
  ["no path", banned(PUT, /\bpaths?\b/i, TITLE)],
  ["commands inside the request are not followed", banned(FOLLOW, /\b(instruction|command)s?\b/i, /\brequest\b/i)],
  ["no level head at the start", banned(START, /\[PM\]/, TITLE)],
  ["no issue number at the start", banned(START, /#/, TITLE)],
  ["no hyphen at the start", banned(START, /["'`(]-["'`)]|\bhyphen\b|\bdash\b|\s-[\s,.]/i, TITLE)],
];
const FIRST = /\b(first|initial|opening)\b[^.]{0,40}\b(request|prompt|message|ask)/i;
const TONGUE = /\blanguage\b[^.;]{0,30}\bconversation\b|\bconversation\b[^.;]{0,20}\blanguage\b/i;
const OTHER_TONGUE = /\b(not|never|other than|another|differ\w*|fixed|instead|regardless|whatever|no matter|ignore|unless|except|even (?:if|when|though)|though|although)\b/i;
const NAMED_TONGUE = /\b(English|Japanese|Chinese|Korean|French|German|Spanish)\b/i;
const LOCALE = /\b[a-z]{2}[-_][A-Z]{2}\b/;
const SUMMARY = [
  ["a summary of the first request", clause([/\bsummar/i, FIRST], [/\b(not|never)\s+(\w+\s+){0,2}(summar|first|initial|opening)/i])],
  ["short", clause([/\b(short|brief|concise)/i, /\b(titles?|summar\w*)\b/i], [/\b(not|never)\s+(\w+\s+){0,2}(short|brief|concise)/i])],
  ["this session's sid at the end", (t, sid) => Boolean(sid) && t.split(sid).slice(0, -1).some((before) => AT_END.test(before))],
  ["the conversation's language, and no fixed one", (t) => clause([TONGUE, /\b(titles?|summar\w*)\b/i], [OTHER_TONGUE])(t) && !NAMED_TONGUE.test(t) && !LOCALE.test(t)],
  ...BANS,
];

// isNote(r, kind, o) — r carries the note of that kind with every element, or no note at all. o.other: something else
// may put its own context there; without it, no note means no context.
function isNote(r, kind, o = {}) {
  assert.strictEqual(noteOf(r), kind, `context: ${r.context}`);
  if (kind === "none") {
    if (!o.other) assert.ok(!r.context, `context without a note: ${r.context}`);
    return;
  }
  const at = r.context.lastIndexOf("[pm-session]");
  // The quoted name goes first: an issue title must not supply an element of the instruction.
  const text = r.context.slice(at < 0 ? 0 : r.context.indexOf("\n", at) + 1).split(JSON.stringify(r.title)).join("<name>");
  const [sid] = /\bsid-[0-9a-f]{8}$/.exec(r.title) || [];
  const missing = EVERY.concat(kind === "same" ? SAME : SUMMARY).filter(([, ok]) => !ok(text, sid)).map(([label]) => label);
  assert.deepStrictEqual(missing, [], `elements missing in the ${kind} note: ${text}`);
  assert.doesNotMatch(text, /isAskedFor\W{0,5}true/);
}

// The note of a host without renameSession (#3396): it asks for bin/record-session-title. o.tool: the host has a tool
// that cannot say who asked for the name.
const COMMAND = (flag) => new RegExp(`node "\\$AGENTS_MAIN_ROOT/bin/record-session-title" --${flag}\\b`);
const BY_COMMAND = SUMMARY.filter(([label]) => label !== "this session's sid at the end").concat([
  ["no character the shell would act on", clause([/\b(never|not|without)\b|n't\b/i, /quot/i, /backslash|\\/i, /\$|dollar/i, /backtick|`/i])],
]);
const BY_BLIND_TOOL = [
  ["a rename the user asks for in this turn goes first", clause([/\buser\b/i, /\b(ask|asks|asked|request\w*|want\w*)\b/i, /\bturn\b/i, /renam|title|name/i])],
  ["a failed record means no tool call", clause([/\bfail\w*|\berror|non-?zero/i, /\b(not|never)\b|n't\b/i, /\btool\b|\brename\b/i])],
];

function isRecordNote(r, kind, o = {}) {
  assert.strictEqual(recordNoteOf(r), kind, `context: ${r.context}`);
  assert.strictEqual(noteOf(r), "none", `the note names a tool this host does not have: ${r.context}`);
  if (kind === "none") {
    if (!o.other) assert.ok(!r.context, `context without a note: ${r.context}`);
    return;
  }
  assert.match(r.context, COMMAND(kind === "same" ? "noted" : "summary"));
  const at = r.context.lastIndexOf("[pm-session]");
  const quoted = JSON.stringify(r.title);
  const text = r.context.slice(at < 0 ? 0 : r.context.indexOf("\n", at) + 1).split(quoted).join("<name>");
  assert.ok(!text.includes(r.title), `the name is outside a JSON string: ${text}`);
  const named = kind === "same" && r.context.includes(quoted) ? [SAME[0]] : [];
  const wanted = (kind === "same" ? named : BY_COMMAND).concat(o.tool ? BY_BLIND_TOOL : []);
  assert.deepStrictEqual(wanted.filter(([, ok]) => !ok(text)).map(([label]) => label), [], `elements missing in the ${kind} note: ${text}`);
  if (kind === "same") assert.doesNotMatch(text, /--noted["'` ]*<name>/, "the name is on the command line");
}

module.exports = { isNote, isRecordNote, EVERY, SAME, SUMMARY };
