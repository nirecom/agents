"use strict";
// How an instance reads files: whole or by range, again and why, and through cat.
// actOf() reduces a tool_use to what the tracker needs; the tracker counts when the result arrives.

const path = require("node:path");
const { normalizeCwd } = require("../../../hooks/lib/path-normalize");

const LARGE_CHARS = 20000;
const LEADING_CD = /^\s*cd\s+(?:"([^"]*)"|'([^']*)'|([^\s;&|]+))\s*(?:&&|;)\s*/;
const ARGUMENT = /[ \t]*(?:"([^"]*)"|'([^']*)'|([^\s|;&<>"']+))/y;

const slashed = (p) => (normalizeCwd(p) || "").replace(/\\/g, "/");
const fileKey = (file, dir) => path.resolve(slashed(dir), slashed(file)).replace(/\\/g, "/").toLowerCase();

// The files a command shows with cat, or null when it is no cat or its output goes to a file.
function catFiles(command, cwd) {
  const cd = LEADING_CD.exec(command);
  const dir = cd ? path.resolve(slashed(cwd), slashed(cd[1] || cd[2] || cd[3])) : cwd;
  const rest = (cd ? command.slice(cd[0].length) : command).trimStart();
  if (!/^cat(?=\s|$)/.test(rest)) return null;
  const args = [];
  let at = 3;
  for (;;) {
    ARGUMENT.lastIndex = at;
    const match = ARGUMENT.exec(rest);
    if (match === null) break;
    args.push(match[1] || match[2] || match[3] || "");
    at = ARGUMENT.lastIndex;
  }
  // In `2>file` the digit is the redirected stream, not an argument.
  const stream = rest[at] === ">" && /\s\d$/.test(rest.slice(0, at)) ? args.pop() : "1";
  if (stream === "1" && /^[ \t]*>/.test(rest.slice(at))) return null;
  const files = args.filter((arg) => arg !== "" && !arg.startsWith("-"));
  return files.length > 0 ? files.map((file) => fileKey(file, dir)) : null;
}

function rangeOf({ offset, limit }) {
  const from = Math.max(1, Number(offset) || 1);
  return [from, limit == null ? Infinity : from + Number(limit) - 1];
}

// actOf(name, input, cwd) -> { kind: "read" | "edit" | "cat", ... } or null for any other tool call.
function actOf(name, input, cwd) {
  if (typeof input.file_path === "string") {
    const key = fileKey(input.file_path, cwd);
    if (name === "Read") return { kind: "read", key, range: rangeOf(input), whole: input.offset == null && input.limit == null };
    if (name === "Edit" || name === "Write") return { kind: "edit", key };
  }
  if (name === "Bash" && typeof input.command === "string") {
    const keys = catFiles(input.command, cwd);
    if (keys !== null) return { kind: "cat", keys };
  }
  return null;
}

// Ranges are sorted and apart by at least one line, so a covered range lies in a single one.
const covers = (ranges, [from, to]) => ranges.some(([a, b]) => a <= from && to <= b);

function withRange(ranges, [from, to]) {
  const apart = ([a, b]) => b + 1 < from || to + 1 < a;
  const joined = ranges.filter((r) => !apart(r));
  const merged = [Math.min(from, ...joined.map((r) => r[0])), Math.max(to, ...joined.map((r) => r[1]))];
  return [...ranges.filter(apart), merged];
}

const newCounts = () => ({
  reads: 0, reads_whole: 0, read_chars: 0, read_chars_large: 0, result_chars: 0,
  reread_compaction: 0, reread_edit: 0, reread_none: 0, read_new_range: 0, reread_compaction_unedited: 0,
  cat_chars: 0, cat_rereads: 0, cat_reread_chars: 0,
});

// createReadTracker() -> { counts, compacted(), result(act, { name, chars, error }) }, called in transcript order.
function createReadTracker() {
  const counts = newCounts();
  const read = new Map();
  const shown = new Set();
  const edited = new Set();
  let compactions = 0;

  function reasonOf(last, range) {
    if (last.compactions !== compactions) return "reread_compaction";
    if (last.edited) return "reread_edit";
    return covers(last.ranges, range) ? "reread_none" : "read_new_range";
  }

  function addRead({ key, range, whole }, chars) {
    counts.reads++;
    if (whole) counts.reads_whole++;
    counts.read_chars += chars;
    if (chars > LARGE_CHARS) counts.read_chars_large += chars;
    const last = read.get(key);
    let ranges = [];
    if (last !== undefined) {
      const reason = reasonOf(last, range);
      counts[reason]++;
      if (reason === "reread_compaction" && !edited.has(key)) counts.reread_compaction_unedited++;
      if (reason === "reread_none" || reason === "read_new_range") ranges = last.ranges;
    }
    read.set(key, { ranges: withRange(ranges, range), compactions, edited: false });
    shown.add(key);
  }

  function addEdit({ key }) {
    edited.add(key);
    if (read.has(key)) read.get(key).edited = true;
  }

  function addCat({ keys }, chars) {
    counts.cat_chars += chars;
    if (keys.some((key) => shown.has(key))) {
      counts.cat_rereads++;
      counts.cat_reread_chars += chars;
    }
    for (const key of keys) shown.add(key);
  }

  function result(act, { name, chars, error }) {
    if (error && name === "Read") return;
    counts.result_chars += chars;
    if (act === null) return;
    if (act.kind === "read") addRead(act, chars);
    else if (act.kind === "cat") addCat(act, chars);
    else if (!error) addEdit(act);
  }

  return { counts, compacted: () => { compactions++; }, result };
}

module.exports = { actOf, createReadTracker };
