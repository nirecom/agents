"use strict";
// bin/lib/mcp-fs-server/search.js — search_text: a literal, per-line search below one path (#2929 Step 20-2).
// Denied names, links that lead outside, binaries and node_modules are passed over in silence. A file or directory
// that could not be read is counted and named, so that "no match" is never mistaken for "not searched".

const fs = require("node:fs");
const { statTarget, readTarget } = require("./access");

const MAX_MATCHES = 200;
const MAX_LINE_CHARS = 300;
const MAX_UNREAD_SHOWN = 20;

const inNodeModules = (rel) => rel.split("/").some((name) => name.toLowerCase() === "node_modules");
// eslint-disable-next-line no-control-regex
const oneLine = (rel) => rel.replace(/[\u0000-\u001f\u007f]/g, "?");

// searchFile — adds the matches of one file; sets state.full on the first match past the cap.
function searchFile(state, rel, bytes) {
  if (!bytes.includes(state.needle)) return;
  for (const [index, raw] of bytes.toString("utf8").split("\n").entries()) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line.includes(state.query)) continue;
    if (state.matches.length === MAX_MATCHES) {
      state.full = true;
      return;
    }
    if (line.length > MAX_LINE_CHARS) state.lineCut = true;
    state.matches.push(`${oneLine(rel)}:${index + 1}: ${line.slice(0, MAX_LINE_CHARS)}`);
  }
}

function visit(state, asked) {
  const target = statTarget(state.root, asked);
  if (target.status === "denied") return;
  if (target.status !== "ok") {
    state.unread.push({ rel: target.rel, reason: target.status });
    return;
  }
  if (state.seen.has(target.real) || (!state.enterNodeModules && inNodeModules(target.rel))) return;
  state.seen.add(target.real);
  if (target.kind === "directory") {
    const err = walk(state, target);
    if (err) state.unread.push({ rel: target.rel, reason: err.code === "ENOENT" || err.code === "ENOTDIR" ? "missing" : "unreadable" });
  } else if (target.kind === "file") {
    const read = readTarget(target);
    if (read.status === "ok") searchFile(state, read.rel, read.bytes);
    else if (read.status !== "binary" && read.status !== "denied") state.unread.push({ rel: read.rel, reason: read.status });
  }
}

// walk(state, dir) — visits what dir holds; returns the error when dir itself cannot be listed, else null.
function walk(state, dir) {
  let names;
  try {
    names = fs.readdirSync(dir.real).sort();
  } catch (err) {
    return err;
  }
  for (const name of names) {
    if (state.full) break;
    visit(state, dir.rel === "" ? name : `${dir.rel}/${name}`);
  }
  return null;
}

// render — match lines, then what was not searched, then the cut-off line. No notice line has the match form.
function render({ matches, unread, full, lineCut }) {
  const lines = [...matches];
  const none = matches.length === 0 ? "No match." : "";
  if (unread.length > 0) {
    lines.push(`${none && `${none} `}Could not search ${unread.length} item(s) (at most ${MAX_UNREAD_SHOWN} paths shown)`);
    for (const { rel } of unread.slice(0, MAX_UNREAD_SHOWN)) lines.push(`  - ${oneLine(rel)}`);
  } else if (none) lines.push(none);
  if (full || lineCut) lines.push(`Results cut off. At most ${MAX_MATCHES} matches, and ${MAX_LINE_CHARS} characters per line`);
  return `${lines.join("\n")}\n`;
}

// searchText(root, { query, path }) — { status: "ok", text, unread: [{ rel, reason }] }, or, when the start path
// itself cannot be used, the same result access.js gives read_file.
function searchText(root, { query, path: asked }) {
  if (typeof query !== "string" || query === "") return { status: "denied", message: "query argument required" };
  if (/[\r\n]/.test(query)) return { status: "denied", message: "query must be a single line" };
  if (asked !== undefined && typeof asked !== "string") return { status: "denied", message: "path must be a string" };
  const start = statTarget(root, asked || ".");
  if (start.status !== "ok") return start;
  const state = {
    root, query, needle: Buffer.from(query), enterNodeModules: inNodeModules(start.rel),
    seen: new Set([start.real]), matches: [], unread: [], full: false, lineCut: false,
  };
  if (start.kind === "directory") {
    const err = walk(state, start);
    if (err) return { status: "unreadable", rel: start.rel, message: `cannot list the start directory: ${err.code || "unknown error"}` };
  } else {
    const read = readTarget(start);
    if (read.status !== "ok") return read;
    searchFile(state, read.rel, read.bytes);
  }
  return { status: "ok", text: render(state), unread: state.unread };
}

module.exports = { searchText };
