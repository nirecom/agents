"use strict";
// latestCustomTitleCached(rec, transcriptPath, fsDeps) -> the customTitle of the transcript's last custom-title
// record, or null (#3026). rec.manual = {transcript, name, anchor_offset, anchor_hash, end_offset, window_len,
// window_hash} remembers the last check: the anchor line (the custom-title the name came from; offset -1 when
// none), where the read ended and the hash of the window just before it. While the transcript is the same file,
// no shorter than end_offset and both hashes match, only the anchor line, the window and the growth are read;
// otherwise the whole file is read again. A last line without a newline counts when it parses; one that does
// not (half-written) leaves end_offset at its start, so the next prompt reads it again.

const crypto = require("crypto");
const nodeFs = require("fs");

const WINDOW_MAX = 4096;
const CHUNK = 4096;
const NL = 0x0a;

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const isInt = (v) => Number.isInteger(v);

// isManual(m) -> whether m has all 7 fields with their types.
function isManual(m) {
  return Boolean(m) && typeof m === "object" && !Array.isArray(m) && typeof m.transcript === "string"
    && (m.name === null || typeof m.name === "string") && isInt(m.anchor_offset) && typeof m.anchor_hash === "string"
    && isInt(m.end_offset) && m.end_offset >= 0 && isInt(m.window_len) && m.window_len >= 0 && typeof m.window_hash === "string";
}

// titleOf(line) -> {complete, title}: whether the line parses as JSON, and its customTitle when it is a custom-title record.
function titleOf(line) {
  const s = line.toString("utf8");
  try {
    const r = JSON.parse(s);
    return { complete: true, title: r && r.type === "custom-title" && typeof r.customTitle === "string" ? r.customTitle : null };
  } catch (_) {
    return { complete: false, title: null };
  }
}

// scan(buf, base) -> {anchor:{offset, hash, name}|null, end}: the last custom-title among buf's lines (buf starts
// at file offset base) and where the read ends (the start of a half-written last line, else base + buf.length).
function scan(buf, base) {
  let anchor = null;
  let start = 0;
  while (start < buf.length) {
    const nl = buf.indexOf(NL, start);
    const last = nl < 0;
    const line = buf.subarray(start, last ? buf.length : nl);
    if (line.includes("custom-title") || last) {
      const t = line.length > 0 ? titleOf(line) : { complete: true, title: null };
      if (last && !t.complete) return { anchor, end: base + start };
      if (t.title !== null) anchor = { offset: base + start, hash: sha(line), name: t.title };
    }
    if (last) break;
    start = nl + 1;
  }
  return { anchor, end: base + buf.length };
}

function readAt(fsx, fd, pos, len) {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const n = fsx.readSync(fd, buf, got, len - got, pos + got);
    if (n <= 0) break;
    got += n;
  }
  return buf.subarray(0, got);
}

// anchorLine(fsx, fd, m) -> the bytes of the anchor line (up to its newline or end_offset).
function anchorLine(fsx, fd, m) {
  const parts = [];
  for (let pos = m.anchor_offset; pos < m.end_offset;) {
    const chunk = readAt(fsx, fd, pos, Math.min(CHUNK, m.end_offset - pos));
    if (chunk.length === 0) break;
    const nl = chunk.indexOf(NL);
    if (nl >= 0) { parts.push(chunk.subarray(0, nl)); break; }
    parts.push(chunk);
    pos += chunk.length;
  }
  return Buffer.concat(parts);
}

function record(rec, transcript, anchor, end, windowBuf) {
  const w = windowBuf.subarray(Math.max(0, windowBuf.length - Math.min(WINDOW_MAX, end)));
  rec.manual = {
    transcript, name: anchor ? anchor.name : null, anchor_offset: anchor ? anchor.offset : -1, anchor_hash: anchor ? anchor.hash : "",
    end_offset: end, window_len: w.length, window_hash: sha(w),
  };
  return rec.manual.name;
}

// incremental(fsx, rec, p) -> the name, or undefined when the cached check no longer holds.
function incremental(fsx, rec, p) {
  const m = rec.manual;
  if (!isManual(m) || m.transcript !== p || m.window_len !== Math.min(WINDOW_MAX, m.end_offset)) return undefined;
  const fd = fsx.openSync(p, "r");
  try {
    const size = fsx.fstatSync(fd).size;
    if (size < m.end_offset) return undefined;
    if (m.anchor_offset >= 0 && sha(anchorLine(fsx, fd, m)) !== m.anchor_hash) return undefined;
    const win = readAt(fsx, fd, m.end_offset - m.window_len, m.window_len);
    if (win.length !== m.window_len || sha(win) !== m.window_hash) return undefined;
    const growth = readAt(fsx, fd, m.end_offset, size - m.end_offset);
    const s = scan(growth, m.end_offset);
    const anchor = s.anchor || (m.anchor_offset >= 0 ? { offset: m.anchor_offset, hash: m.anchor_hash, name: m.name } : null);
    return record(rec, p, anchor, s.end, Buffer.concat([win, growth.subarray(0, s.end - m.end_offset)]));
  } finally {
    fsx.closeSync(fd);
  }
}

function latestCustomTitleCached(rec, transcriptPath, fsDeps) {
  if (typeof transcriptPath !== "string" || !transcriptPath) return null;
  const fsx = fsDeps || nodeFs;
  try {
    const hit = incremental(fsx, rec, transcriptPath);
    if (hit !== undefined) return hit;
  } catch (_) { /* unreadable: read in full below */ }
  let buf;
  try { buf = fsx.readFileSync(transcriptPath); } catch (_) { delete rec.manual; return null; }
  const s = scan(buf, 0);
  return record(rec, transcriptPath, s.anchor, s.end, buf.subarray(0, s.end));
}

module.exports = { latestCustomTitleCached, isManual, WINDOW_MAX };
