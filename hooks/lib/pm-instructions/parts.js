"use strict";
// The parts 1..n of the PM duties (#3056 p3 S1): the QCD-KPI lines outside the minimal form and the PM session body,
// packed on line bounds. The body hook (part 0 + queue), the slot hooks and the drain all use it, and it reads no PM
// record of this PC, which the hooks of one event may change. The same md, KPI ledger, spike result, cron-jobs files
// (../cron-jobs/files.js), RUN_QCD_KPI, conversation language and now give the same parts in every process.
//   partsOf({timing, now}) -> {set, parts: [{k, n, text, digest}]}; throws SectionError on a broken md.

const crypto = require("crypto");
const { loadSections, sectionsFor } = require("./sections");
const { HOOK_OUTPUT_MAX_BYTES } = require("../hook-output-budget");

// The hook budget less room for the other reinject payloads (1024) and the JSON framing (512): one part per output.
const SLOT_PART_MAX_BYTES = HOOK_OUTPUT_MAX_BYTES - 1024 - 512;
// Room kept for the head line of a part.
const HEAD_RESERVE = 240;
const PART_HEAD_RE = /^[[]PM duties part (\d+)\/(\d+) set=([0-9a-f]{12})[\]]/;

const bytes = (s) => Buffer.byteLength(s, "utf8");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

const headOf = (k, n, set) => `[PM duties part ${k}/${n} set=${set}] Valid only with part 0 of set=${set} (the [pm-instructions] block that announces it, in this turn or an earlier one); without that part 0, ignore this part.`;
const noticeOf = (set, n) => `PM duties parts 1..${n} (set=${set}) come in separate outputs: in this event, or with a later tool run or prompt.`;

// qcdRest(now) -> the level-free QCD-KPI body lines that the minimal form (every HARD line) does not carry.
function qcdRest(now) {
  let full = null;
  let min = null;
  try {
    const q = require("../qcd-kpi/inject");
    const shared = { pmState: false, censusHolder: {} };
    full = q.renderQcdKpiBlock(now, shared);
    min = q.renderQcdKpiBlock(now, { ...shared, maxBytes: 0, keepHard: true });
  } catch (_) {
    return [];
  }
  if (!full) return [];
  const shown = new Set(String(min || "").split("\n"));
  return full.split("\n").slice(1).filter((l) => l.trim() !== "" && !shown.has(l));
}

// pmLines() -> the PM session section with its h2 and h3 lines, trailing blank lines dropped.
function pmLines() {
  const lines = [];
  let h2 = null;
  for (const s of sectionsFor(["pm"], "session-start", loadSections())) {
    if (s.entry.h2 !== h2) lines.push(`## ${s.entry.h2}`, "");
    h2 = s.entry.h2;
    lines.push(`### ${s.entry.h3}`, "", ...s.body.split("\n"), "");
  }
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  return lines;
}

// packLines(lines, max) -> bodies of at most max bytes each, cut on line bounds; a longer line is cut on code points.
function packLines(lines, max) {
  const out = [];
  let cur = null;
  const push = () => { if (cur !== null && cur.trim() !== "") out.push(cur); cur = null; };
  for (const line of lines) {
    if (bytes(line) > max) {
      push();
      let piece = "";
      for (const ch of line) { if (bytes(piece + ch) > max) { out.push(piece); piece = ""; } piece += ch; }
      cur = piece;
      continue;
    }
    if (cur !== null && bytes(cur) + 1 + bytes(line) <= max) cur += `\n${line}`;
    else { push(); cur = line; }
  }
  push();
  return out;
}

function partsOf(o) {
  const now = o && o.now instanceof Date ? o.now : new Date();
  const bodies = packLines(qcdRest(now).concat(pmLines()), SLOT_PART_MAX_BYTES - HEAD_RESERVE);
  const digests = bodies.map(sha);
  const set = sha(digests.join("")).slice(0, 12);
  const n = bodies.length;
  return { set, parts: bodies.map((b, i) => ({ k: i + 1, n, text: `${headOf(i + 1, n, set)}\n${b}`, digest: digests[i] })) };
}

// digestOfChunk(chunk) -> the digest of a part chunk (its body after the head line), or null for any other chunk.
function digestOfChunk(chunk) {
  const s = String(chunk);
  const i = s.indexOf("\n");
  if (i < 0 || !PART_HEAD_RE.test(s.slice(0, i))) return null;
  return sha(s.slice(i + 1));
}

module.exports = { SLOT_PART_MAX_BYTES, PART_HEAD_RE, partsOf, noticeOf, digestOfChunk };
