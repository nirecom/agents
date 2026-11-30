#!/usr/bin/env node
"use strict";
// upstream-b-source.js — the metadata.source payload grammar v1 of the upstream-inconsistency dialog
// (#3170 S4-2): <DIALOG_ID>~v1;f=<format>;c=<cycle>;e=<reentry>;r=<round>;q=<kind>:<id>><step>[,...].
// decode reads all of it or nothing (null). CLI: encode <format> <cycle> <reentry> <round> <kind:id>step>...

const DIALOG_ID = "codex-review-loop.upstream-inconsistency";
const FORMATS = Object.freeze(["detail-plan", "outline-plan", "security-plan", "test-review"]);
const KINDS = Object.freeze(["reviewer", "planner-objection"]);
const STEPS = Object.freeze(["clarify_intent", "outline", "detail", "write_tests"]);
const MAX_ITEMS = 4;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const INT_RE = /^\d+$/;
const ITEM_RE = /^([a-z-]+):([^>]*)>(.*)$/;

const isCount = (n) => Number.isInteger(n) && n >= 0;
const itemOk = (i) => !!i && KINDS.includes(i.kind) && typeof i.id === "string" && ID_RE.test(i.id) && STEPS.includes(i.step);

// encode({format, cycle, reentry, round, items}) -> the v1 string, or null when any part is outside the grammar.
function encode(o) {
  if (!o || typeof o !== "object" || !FORMATS.includes(o.format)) return null;
  if (![o.cycle, o.reentry, o.round].every(isCount)) return null;
  const items = o.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS || !items.every(itemOk)) return null;
  const q = items.map((i) => `${i.kind}:${i.id}>${i.step}`).join(",");
  return `${DIALOG_ID}~v1;f=${o.format};c=${o.cycle};e=${o.reentry};r=${o.round};q=${q}`;
}

function parseItem(text) {
  const m = ITEM_RE.exec(text);
  if (!m) return null;
  const item = { kind: m[1], id: m[2], step: m[3] };
  return itemOk(item) ? item : null;
}

// decode(value) -> {format, cycle, reentry, round, items:[{kind,id,step}]}, or null.
function decode(value) {
  if (typeof value !== "string") return null;
  const prefix = `${DIALOG_ID}~`;
  if (!value.startsWith(prefix)) return null;
  const parts = value.slice(prefix.length).split(";");
  const KEYS = ["f", "c", "e", "r", "q"];
  if (parts.length !== KEYS.length + 1 || parts[0] !== "v1") return null;
  const f = {};
  for (let i = 0; i < KEYS.length; i++) {
    const p = parts[i + 1];
    if (!p.startsWith(`${KEYS[i]}=`)) return null;
    f[KEYS[i]] = p.slice(2);
  }
  if (!FORMATS.includes(f.f) || ![f.c, f.e, f.r].every((s) => INT_RE.test(s))) return null;
  const raw = f.q.split(",");
  if (raw.length < 1 || raw.length > MAX_ITEMS) return null;
  const items = raw.map(parseItem);
  if (items.some((i) => i === null)) return null;
  return { format: f.f, cycle: Number(f.c), reentry: Number(f.e), round: Number(f.r), items };
}

function cli(argv) {
  if (argv[0] !== "encode" || argv.length < 6) {
    process.stderr.write("usage: upstream-b-source.js encode <format> <cycle> <reentry> <round> <kind:id>step>...\n");
    return 2;
  }
  const num = (s) => (INT_RE.test(String(s)) ? Number(s) : NaN);
  const items = argv.slice(5).map(parseItem);
  const v = items.some((i) => i === null) ? null
    : encode({ format: argv[1], cycle: num(argv[2]), reentry: num(argv[3]), round: num(argv[4]), items });
  if (v === null) return 1;
  process.stdout.write(v + "\n");
  return 0;
}

if (require.main === module) process.exitCode = cli(process.argv.slice(2));

module.exports = { DIALOG_ID, FORMATS, KINDS, STEPS, encode, decode };
