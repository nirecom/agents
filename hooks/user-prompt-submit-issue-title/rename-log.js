"use strict";
// The runs of a rename tool (./rename-means.js) a transcript records (#3326), read row by row from ./custom-title.js:
// {done:[{name, asked, at, off?}], pending:[{id, name, asked}], turns, typed?:{name|null, at}}.
// done: the runs that succeeded (at: ms of the result row), oldest first, the newest KEEP; off: a custom-title of
// another name or a typed /rename came after it, so it no longer tells where the title came from. pending: runs
// whose result row has not come. asked is null for a tool that cannot tell whether the user asked. turns: how often the
// custom-title changed its name. typed: the last typed /rename; its name is null until the title row when no argument
// was given.

const { TOOLS, toolNamed } = require("./rename-means");

const TYPED_RENAME = "<command-name>/rename</command-name>";
const ARGS_RE = /<command-args>([\s\S]*?)<\/command-args>/;
const TYPED_TAGS = [TYPED_RENAME, /<command-message>[^<]*<\/command-message>/, ARGS_RE];
const NEEDLES = ["custom-title", ...TOOLS.map((m) => m.tool), TYPED_RENAME];
const KEEP = 20;

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isRun = (v) => isObj(v) && typeof v.name === "string" && (v.asked === null || typeof v.asked === "boolean");
const isTyped = (v) => isObj(v) && (v.name === null || typeof v.name === "string") && Number.isFinite(v.at);

const emptyLog = () => ({ done: [], pending: [], turns: 0 });

// isLog(v) -> whether v has the shape above.
function isLog(v) {
  return isObj(v) && Array.isArray(v.done) && v.done.every((d) => isRun(d) && Number.isFinite(d.at))
    && Array.isArray(v.pending) && v.pending.every((p) => isRun(p) && typeof p.id === "string")
    && Number.isInteger(v.turns) && (v.typed === undefined || isTyped(v.typed));
}

const cloneLog = (log) => JSON.parse(JSON.stringify(log));

// wants(log, line) -> whether the row in line (a Buffer) may change log.
const wants = (log, line) => NEEDLES.some((n) => line.includes(n)) || log.pending.some((p) => line.includes(p.id));

const blocksOf = (row) => (isObj(row.message) && Array.isArray(row.message.content) ? row.message.content.filter(isObj) : []);
const timeOf = (row) => Date.parse(row.timestamp) || 0;

function takeUse(log, block) {
  if (block.type !== "tool_use" || typeof block.id !== "string" || !block.id) return;
  const means = toolNamed(block.name);
  const input = block.input;
  if (!means || !isObj(input) || typeof input[means.nameKey] !== "string") return;
  const asked = means.askedKey ? input[means.askedKey] !== false : null;
  log.pending = [...log.pending.filter((p) => p.id !== block.id), { id: block.id, name: input[means.nameKey], asked }].slice(-KEEP);
}

function takeResult(log, block, at) {
  if (block.type !== "tool_result") return;
  const run = log.pending.find((p) => p.id === block.tool_use_id);
  if (!run) return;
  log.pending = log.pending.filter((p) => p !== run);
  if (block.is_error !== true) log.done = [...log.done, { name: run.name, asked: run.asked, at }].slice(-KEEP);
}

const leave = (log, test) => log.done.forEach((d) => { if (test(d)) d.off = true; });

// typedArgs(row) -> the arguments of a typed /rename ("" for none), or null when the row is no such record: its content
// is one string of nothing but the three command tags. A prompt that only quotes the tags is therefore none.
function typedArgs(row) {
  const content = isObj(row.message) ? row.message.content : null;
  if (typeof content !== "string") return null;
  let rest = content;
  for (const tag of TYPED_TAGS) {
    const cut = rest.replace(tag, "");
    if (cut === rest) return null;
    rest = cut;
  }
  return rest.trim() === "" ? ARGS_RE.exec(content)[1].trim() : null;
}

// apply(log, row, shown) — takes one parsed transcript row into log; shown is the custom-title before it, or null.
function apply(log, row, shown) {
  if (!isObj(row) || row.isSidechain === true) return;
  if (row.type === "custom-title" && typeof row.customTitle === "string") {
    if (row.customTitle !== shown) log.turns += 1;
    leave(log, (d) => d.name !== row.customTitle);
    if (log.typed && log.typed.name === null) log.typed.name = row.customTitle;
  } else if (row.type === "assistant") {
    for (const b of blocksOf(row)) takeUse(log, b);
  } else if (row.type === "user") {
    for (const b of blocksOf(row)) takeResult(log, b, timeOf(row));
    const args = typedArgs(row);
    if (args === null) return;
    leave(log, () => true);
    log.typed = { name: args || null, at: timeOf(row) };
  }
}

// boundRun(log, title, after) -> the last run still bound to title and later than after (ms), or null; none counts
// without an after.
const boundRun = (log, title, after) => (Number.isFinite(after) && log.done.filter((d) => !d.off && d.name === title && d.at > after).pop()) || null;

// given(log, title) -> whether this transcript itself gave title, by a run or a typed /rename.
const given = (log, title) => log.done.some((d) => d.name === title) || Boolean(log.typed) && log.typed.name === title;

// askedOf(run, own) -> whether the user asked for the run's name. A run that cannot tell is the user's unless own.given
// (./pending-name.js bindRun) ties a record to this very run.
function askedOf(run, own) {
  if (run.asked !== null) return run.asked;
  const g = own.given;
  return g && g.run_at === run.at && g.name === run.name ? g.asked : true;
}

module.exports = { emptyLog, isLog, cloneLog, wants, apply, boundRun, given, askedOf };
