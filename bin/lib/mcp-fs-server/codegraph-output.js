"use strict";
// bin/lib/mcp-fs-server/codegraph-output.js — is a codegraph result safe to show whole? (#2929 Step 20-4)
// A result is returned whole or not at all. Outside the fences, a path in a place where codegraph writes paths is judged
// whether or not it exists (a stale index names deleted files); any other word only when it names something on
// disk, since "process.env" is code far more often than a file. A fence is attributed to the heading above it.

const { resolveRoot, judgePath, judgeIfPresent } = require("./access");

const REFUSED_PATH = "the result holds a path that cannot be returned";
const UNKNOWN_FORM = "the form of the result is not recognized";

const EXPLORATION = /^\*\*Exploration: .*\*\*$/;
const HEADING = /^\*\*`([^`]+)`\*\*(?!\s*\()/;
const ANY_HEADING = /^\*\*`[^`]+`\*\*/;
const FENCE = /^\s*```/;
const FENCE_END = /^\s*```\s*$/;
const NUMBERED = /^\s*\d+\t/;
const LIST_ITEM = /^\s*- (.+)$/;
const LINE_SUFFIX = /:\d+(?:-\d+)?$/;
const URL_START = /^[a-z][a-z0-9+.-]+:\/\//i;

// A path that starts a list item.
const ITEM_PATHS = [/^\s*- ([^`]+?):(?=\s|$)/, /^\s*- (.+?) \(edited\b/, /^\s*- `([^`]+)`(?!\s*\()/];
// A path with a line number; the lookaheads try every "(" and "`" of the line as the start.
const NUMBERED_PATHS = [/(?=\(([^(`]+?):\d+)/g, /(?=`([^`]+?):\d+(?:-\d+)?`)/g, /@([^\s`()@]+?):\d+/g];
const ONE_IN_PARENS = /\(`([^`]+)`\)/g;

// codegraph's wording ahead of paths without line numbers. take: "list" — every backticked item up to the end of the
// clause; "first" — one backticked item; "bare" — comma-separated, no backticks; "items" — the list lines below.
const PHRASES = [
  { at: /\bcallers? in\b/g, take: "list" },
  { at: /\bviews?:/g, take: "list" },
  { at: /\btests:/g, take: "list" },
  { at: /\btested via callers:/g, take: "list" },
  { at: /\bImported or re-exported in\b/g, take: "list" },
  { at: /\bcopybook\b.*?\bsource\b/g, take: "first" },
  { at: /\bAlready sent earlier\b/g, take: "first" },
  { at: /\bTrimmed for size:/g, take: "list" },
  { at: /\bNot pinned:/g, take: "list" },
  { at: /\bChanged on disk after the last index sync:/g, take: "bare" },
  { at: /\bThese files changed\b/g, take: "items" },
  { at: /\bFreshness could not be verified\b/g, take: "items" },
];

const TAKE = {
  list: (rest) => (/^(?:`[^`]*`|\.(?!\s|$)|[^`;.])*/.exec(rest)[0].match(/`[^`]+`/g) || []).map((item) => item.slice(1, -1)),
  first: (rest) => (rest.match(/`[^`]+`/) || []).map((item) => item.slice(1, -1)),
  bare: (rest) => rest.split(/\.(?=\s|$)/)[0].split(/,\s+/).map((item) => item.trim()),
  items: () => [],
};

const trimWord = (word) => word.replace(/^[[{<>*,;:]+/, "").replace(/[\]}<>*,;:.!?]+$/, "");
const wordsOf = (text) => text.split(/[\s"'`()]+/).filter(Boolean);

function numberedPaths(line) {
  const found = [];
  for (const pattern of NUMBERED_PATHS) {
    for (const [, text] of line.matchAll(pattern)) {
      if (URL_START.test(text)) continue;
      const words = text.split(/\s+/).map(trimWord).filter(Boolean);
      if (words.length > 0) found.push(words[0], words[words.length - 1]);
    }
  }
  return found;
}

// placedPaths(line) — every path the line holds in a place where codegraph writes one.
function placedPaths(line) {
  const heading = HEADING.exec(line);
  const found = heading ? [heading[1]] : [];
  for (const pattern of ITEM_PATHS) {
    const item = pattern.exec(line);
    if (item) found.push(item[1]);
  }
  for (const { at, take } of PHRASES) {
    for (const hit of line.matchAll(at)) found.push(...TAKE[take](line.slice(hit.index + hit[0].length)));
  }
  for (const [, text] of line.matchAll(ONE_IN_PARENS)) found.push(text);
  return [...found, ...numberedPaths(line)].map((text) => text.trim().replace(LINE_SUFFIX, "")).filter(Boolean);
}

// looseWords(line) — everything else that could be a path: the words, and the backticked and parenthesised texts.
function looseWords(line) {
  const texts = [...line.matchAll(/(?=`([^`]+)`)/g), ...line.matchAll(/(?=\(([^()]+)\))/g)].map((hit) => hit[1].trim());
  const found = new Set();
  for (const text of [...wordsOf(line), ...texts]) {
    for (const form of [text, trimWord(text)]) {
      found.add(form);
      found.add(form.replace(LINE_SUFFIX, ""));
    }
  }
  return found;
}

// makeJudge(root) — may(path) for a placed path, mayWord(word) for a loose one; each asks access.js once per text.
function makeJudge(root) {
  const memo = (judge) => {
    const known = new Map();
    return (text) => {
      if (!known.has(text)) known.set(text, judge(text));
      return known.get(text);
    };
  };
  const statusOf = memo((text) => judgePath(root, text).status);
  const wordStatusOf = memo((text) => (judgeIfPresent(root, text) || { status: "missing" }).status);
  const passes = (status) => status === "ok" || status === "missing";
  return { may: (text) => passes(statusOf(text)), exists: (text) => statusOf(text) === "ok", mayWord: (text) => passes(wordStatusOf(text)) };
}

// checkCodegraphOutput(root, stdout) — { ok: true, text } or { ok: false, reason }; root is the repository directory.
// The leading Exploration line repeats the reviewer's own query, so it is dropped unread.
function checkCodegraphOutput(root, stdout) {
  const judge = makeJudge(resolveRoot(root));
  const refuse = (reason) => ({ ok: false, reason });
  const firstEnd = stdout.indexOf("\n");
  const first = (firstEnd === -1 ? stdout : stdout.slice(0, firstEnd)).replace(/\r$/, "");
  const text = EXPLORATION.test(first) ? stdout.slice(first.length).replace(/^\r?\n/, "") : stdout;

  let heading = null;
  let fence = null;
  let inPathList = false;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      if (FENCE_END.test(line)) {
        if (fence.lines === 0) return refuse(UNKNOWN_FORM);
        fence = null;
      } else {
        if (fence.lines === 0 && !NUMBERED.test(line)) return refuse(UNKNOWN_FORM);
        fence.lines += 1;
      }
      continue;
    }
    if (FENCE.test(line)) {
      if (heading === null || !judge.exists(heading)) return refuse(UNKNOWN_FORM);
      heading = null;
      fence = { lines: 0 };
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (inPathList && item && !judge.may(item[1].trim())) return refuse(REFUSED_PATH);
    if (!placedPaths(line).every(judge.may) || ![...looseWords(line)].every(judge.mayWord)) return refuse(REFUSED_PATH);
    if (ANY_HEADING.test(line)) heading = (HEADING.exec(line) || [null, null])[1];
    inPathList = (inPathList && item !== null) || PHRASES.some(({ at, take }) => take === "items" && line.search(at) !== -1);
  }
  return fence ? refuse(UNKNOWN_FORM) : { ok: true, text };
}

module.exports = { checkCodegraphOutput };
