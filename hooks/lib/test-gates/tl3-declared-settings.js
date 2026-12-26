"use strict";
// The TL3 declaration check (#3333): the diff-based selection runs a TL3 test only when the diff touches
// what its `Tests:` header names, so a test that reads the checkout's settings.json must name it there.
// Read are the test, its dedicated directory, and the tests/ files those call by a fixed path, one
// step deep. A reference that may be the checkout's or a fixture's needs the declaration too.

const { readHeaders, readTl3Select } = require("./headers");
const { inRange, languageOf } = require("./prose-read/targets");
const SH = require("./tl3-declared-settings/shell");
const JS = require("./tl3-declared-settings/js");

const ENTRY_RE = /^(tests\/(?:[^/]+\/)?TL3-[^/]+)\.(?:sh|js|cjs|mjs)$/;
const DEDICATED_RE = /^(tests\/(?:[^/]+\/)?TL3-[^/]+)\//;

// entriesOf(rels, paths) — the TL3 tests the given files belong to; paths: every tests/ file there is.
function entriesOf(rels, paths) {
  const stems = new Set(rels.filter(inRange).map((rel) => ENTRY_RE.exec(rel) || DEDICATED_RE.exec(rel)).filter(Boolean).map((m) => m[1]));
  return [...paths].filter((p) => ENTRY_RE.test(p) && stems.has(ENTRY_RE.exec(p)[1])).sort();
}

// indexOf(paths) -> { paths, find(p) }: find answers a path written without its extension or index file.
function indexOf(paths) {
  const stems = new Map([...paths].map((p) => [p.replace(/\.\w+$/, ""), p]));
  return { paths, find: (p) => (paths.has(p) ? p : stems.get(p) || stems.get(`${p}/index`) || null) };
}

const readShell = (code, rel, vars, index) => ({ refs: SH.refsOf(vars, code, rel), callees: SH.calleesOf(vars, code, rel, index) });
const READERS = {
  bash: { prepare: (text, rel, vars) => {
    const code = SH.codeOf(text);
    SH.collectVars(vars, code, rel);
    return code;
  }, read: readShell },
  js: { prepare: (text) => text, read: (text, rel, _vars, index) => JS.read(text, rel, index) },
};

// prepare(rels, texts, vars) -> [{ rel, reader, body }] of the files a reader knows.
function prepare(rels, texts, vars) {
  return rels.flatMap((rel) => {
    const text = texts.get(rel);
    const reader = text === undefined ? null : READERS[languageOf(rel, text)];
    return reader ? [{ rel, reader, body: reader.prepare(text, rel, vars) }] : [];
  });
}

const refLines = (r, found) => found.refs.map((line) => ({ rel: r.rel, line }));
const readAll = (files, vars, index) => files.map((f) => ({ rel: f.rel, ...f.reader.read(f.body, f.rel, vars, index) }));

const declares = (text, rel) => readHeaders(text, rel).tests.replace(/^\S+ Tests:/, "").split(",").some((t) => t.trim() === "settings.json");

function linesOf(entry, text, refs) {
  const out = [];
  const select = readTl3Select(text);
  if (select && select.value === "always" && select.reason === "") {
    out.push(`HIGH: ${entry}: \`TL3-select: always\` gives no reason code=TL3_SELECT_NO_REASON`);
  }
  if (refs.length > 0 && !declares(text, entry)) {
    const at = refs.map((r) => `${r.rel} line ${r.line}`).join(", ");
    out.push(`HIGH: ${entry}: reads the checkout's settings.json, or a settings.json that may be it, but its Tests: header does not name settings.json (${at}) code=TL3_SETTINGS_UNDECLARED`);
  }
  return out;
}

// judge(entries, { paths, load }) -> [HIGH line]. load(rels) -> Map rel -> text; it is called once for
// the tests' own files and once for the files they call.
function judge(entries, { paths, load }) {
  const index = indexOf(paths);
  const groups = entries.map((entry) => {
    const dir = `${ENTRY_RE.exec(entry)[1]}/`;
    return { entry, vars: new Map(), own: [entry, ...[...paths].filter((p) => p.startsWith(dir))] };
  });
  const own = load([...new Set(groups.flatMap((g) => g.own))]);
  for (const g of groups) {
    g.files = prepare(g.own, own, g.vars);
    const mine = new Set(g.own);
    g.called = [...new Set(readAll(g.files, g.vars, index).flatMap((r) => r.callees))].filter((p) => !mine.has(p));
  }
  const called = load([...new Set(groups.flatMap((g) => g.called))]);
  return groups.flatMap((g) => {
    if (!own.has(g.entry)) return [];
    // The called files are prepared first: the test's own files read the variables they set.
    const files = [...g.files, ...prepare(g.called, called, g.vars)];
    return linesOf(g.entry, own.get(g.entry), readAll(files, g.vars, index).flatMap((r) => refLines(r, r)));
  });
}

const GUIDANCE = [
  "Commit blocked: a TL3 test runs only when the diff touches what its header names, so an undeclared dependency means it is silently not run.",
  "Add settings.json to the comma-separated `Tests:` header line of each test above; write `TL3-select: always — <reason>` with its reason.",
  "The only other exit is WORKFLOW_OFF (/enforce-workflow-off), with the user's approval.",
];

module.exports = { entriesOf, judge, GUIDANCE };
