"use strict";
// Delivery of the PM duties on every route that gives a session the PM role (#3056 p3). One output carries the
// minimal form; the cut rest waits in the continuation queue (./continuation.js) and the periodic reinject hands
// out one chunk per event. A route that cannot assemble the duties says so in one [pm-session] line.
//   prepare(sid, {route, timing, deadline, reserveMs, cwd, local}) -> {kind:"pm", face} | {kind:"workflow", text}
//     | {kind:"failed", reason} | {kind:"none"}
//   enqueue(sid, chunks, {mode, tag?}) -> continuation.enqueue's result, the chunks re-split to CHUNK_MAX_BYTES.
//   fallbackNote(reason) -> the one-line note for a PM whose duties could not be assembled.

const { FULL_DUTIES } = require("../hook-output-budget");
const continuation = require("./continuation");
const { SLOT_PART_MAX_BYTES, partsOf, noticeOf } = require("./parts");

// One chunk is one reinject output, the same size as one slot part.
const CHUNK_MAX_BYTES = SLOT_PART_MAX_BYTES;

const bytes = (s) => Buffer.byteLength(s, "utf8");

// splitLine(line, max) -> pieces of at most max bytes each, cut on code point bounds (a surrogate pair stays whole).
function splitLine(line, max) {
  const out = [];
  let cur = "";
  let n = 0;
  for (const ch of line) {
    const b = bytes(ch);
    if (n + b > max && cur) { out.push(cur); cur = ""; n = 0; }
    cur += ch;
    n += b;
  }
  if (cur) out.push(cur);
  return out;
}

// pack(chunks, max) -> each chunk's lines packed into chunks of at most max bytes, cut on line bounds; only a line
// longer than max is cut inside, and its pieces join back with no separator. Chunks are never merged together.
function pack(chunks, max) {
  const out = [];
  for (const c of chunks) {
    let cur = null;
    for (const line of String(c).split("\n")) {
      if (bytes(line) > max) {
        if (cur !== null) { out.push(cur); cur = null; }
        out.push(...splitLine(line, max));
        continue;
      }
      if (cur !== null && bytes(cur) + 1 + bytes(line) <= max) cur += `\n${line}`;
      else { if (cur !== null) out.push(cur); cur = line; }
    }
    if (cur !== null) out.push(cur);
  }
  return out.filter((c) => c.trim() !== "");
}

// pmLevel(sid) -> "pml1" | "pml2" for a session in an active PM role, else null (any failure included).
function pmLevel(sid) {
  try {
    const r = require("../../pm-session/role").roleOf(sid);
    return r === "pml1" || r === "pml2" ? r : null;
  } catch (_) {
    return null;
  }
}

// enqueue(sid, chunks, opts): without opts.tag, a PM's chunks are tagged with the duties of its level now (R2-1).
function enqueue(sid, chunks, opts) {
  const list = Array.isArray(chunks) ? chunks : [chunks];
  const o = Object.assign({}, opts);
  if (!o.tag) {
    const level = pmLevel(sid);
    if (level) o.tag = { kind: "duties", level };
  }
  return continuation.enqueue(sid, pack(list.filter((c) => c !== null && c !== undefined), CHUNK_MAX_BYTES), o);
}

// armRest(sid, lines) -> true when the cut PM lines replace the session's continuation queue; no lines clear it,
// so a stale rest of an earlier output never follows a whole one. False on any failure (fail-closed).
function armRest(sid, lines) {
  try {
    if (lines.length === 0) return continuation.clear(sid);
    return enqueue(sid, [lines.join("\n")], { mode: "replace" }).ok === true;
  } catch (_) {
    return false;
  }
}

// part0Of(face, set, n) -> part 0: the minimal form ending with the parts notice, or with the pointer when set is null.
// A face without part0 gives its pointer-ended minimal form.
function part0Of(face, set, n) {
  if (typeof face.part0 !== "function") return face.renderWithin(face.minimalBytes);
  return face.part0(set ? noticeOf(set, n) : null);
}

// splitDelivery(sid, face, {timing, lead, slotted, deadlineAt}) -> {text, queued} (S1-3): text is part 0; the lead lines (what
// the caller's own output could not hold) and parts 1..n replace the session's queue, so the drain is the backstop
// for a slot that did not print. slotted false (an event no slot prints for) makes the drain the only path.
// A queue that cannot take them turns the notice into the pointer.
function splitDelivery(sid, face, o) {
  const lead = (o && o.lead) || [];
  let p = null;
  try { p = partsOf({ timing: (o && o.timing) || "session-start", now: new Date() }); } catch (_) { p = null; }
  const chunks = (lead.length ? [lead.join("\n")] : []).concat(p ? p.parts.map((x) => x.text) : []);
  const deadlineAt = o ? o.deadlineAt : undefined;
  let queued = false;
  try {
    if (chunks.length) queued = enqueue(sid, chunks, { mode: "replace", slotted: !(o && o.slotted === false), deadlineAt }).ok === true;
    else continuation.clear(sid, { deadlineAt });
  } catch (_) {
    queued = false;
  }
  return { queued, text: queued && p && p.parts.length ? part0Of(face, p.set, p.parts.length) : part0Of(face, null) };
}

function routeIds() {
  return Object.values(require("../../pm-session/routes").ROUTES);
}

// hasActivePm(sid) -> true when the session holds a PM role now (the duties should have come but did not); a
// handed-over PM or an old generation is retired, so it gets no "could not be assembled" note (R2-3).
const hasActivePm = (sid) => pmLevel(sid) !== null;

function prepare(sid, o) {
  const opts = o || {};
  if (opts.route !== undefined && !routeIds().includes(opts.route)) throw new Error(`delivery.prepare: unknown route ${opts.route}`);
  const { preparePmInjection } = require("./inject");
  const r = preparePmInjection(sid, { timing: opts.timing || "session-start", deadline: opts.deadline, reserveMs: opts.reserveMs, cwd: opts.cwd, issues: opts.issues, local: opts.local });
  if (r && typeof r === "object") return { kind: "pm", face: r };
  if (typeof r === "string") return { kind: "workflow", text: r };
  if (opts.pm || hasActivePm(sid)) return { kind: "failed", reason: "the PM duties could not be assembled" };
  return { kind: "none" };
}

function fallbackNote(reason) {
  return `[pm-session] ${reason || "the PM duties could not be assembled"}. ${FULL_DUTIES}.`;
}

// onceText(sid, {lead}) -> the reinject's once payload after a compaction: a PM's duties go whole into the continuation
// queue (the reinject takes the first chunk the same event) and "" is returned; a queue that cannot take them
// gives the pointer-ended block instead. A workflow session gets its duties text; no role gives null.
// lead ({chunk, tag} list, R2-2) is queued first with its own tags, ahead of the duties.
function onceText(sid, o) {
  const p = prepare(sid, { timing: "session-start" });
  if (p.kind === "workflow") return p.text;
  if (p.kind === "failed") return fallbackNote(p.reason);
  if (p.kind !== "pm") return null;
  const parts = p.face.renderParts(CHUNK_MAX_BYTES);
  const rest = (Array.isArray(parts.rest) ? parts.rest : [parts.rest]).filter((l) => typeof l === "string" && l.trim() !== "");
  const chunks = [parts.text].concat(rest.length ? [rest.join("\n")] : []);
  const lead = (o && Array.isArray(o.lead)) ? o.lead : [];
  let mode = "replace";
  for (const l of lead) {
    if (!continuation.enqueue(sid, [l.chunk], { mode, tag: l.tag }).ok) return p.face.renderWithin(CHUNK_MAX_BYTES);
    mode = "append";
  }
  return enqueue(sid, chunks, { mode }).ok ? "" : p.face.renderWithin(CHUNK_MAX_BYTES);
}

module.exports = { CHUNK_MAX_BYTES, SLOT_PART_MAX_BYTES, prepare, enqueue, armRest, fallbackNote, onceText, pack, partsOf, part0Of, splitDelivery };
