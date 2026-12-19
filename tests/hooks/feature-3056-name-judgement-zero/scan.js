"use strict";
// Scanner of tests/hooks/feature-3056-name-judgement-zero.js: finds every place that could judge a session by its name.
// P1 PM_NAME_PREFIX_RE (any line, any file); P2 LEVEL_HEAD; P3 PM_HEAD_SOURCE / HEAD_DISPLAY_SOURCE (code lines and
// prompt lines); P4 a quoted head or an escaped-bracket regex ("[PM]", `[PML2]`, "\[PM…") in code lines and prompt lines,
// since a skill document that tells the model to judge the role by a quoted head is a name judgement too.
// Comment-only lines of a code file are not code; a prompt file (.md) has no comments, so every line counts for P1-P4.

const fs = require("node:fs");
const path = require("node:path");

const SCAN_DIRS = ["hooks", "bin", "skills", "rules", "agents"];
const SKIP_DIRS = new Set(["node_modules", ".git", "__pycache__"]);
const PATTERNS = [
  { id: "P1", re: /\bPM_NAME_PREFIX_RE\b/, code: true, prompt: true },
  { id: "P2", re: /\bLEVEL_HEAD\b/, code: true, prompt: true },
  { id: "P3", re: /\b(?:PM_HEAD_SOURCE|HEAD_DISPLAY_SOURCE)\b/, code: true, prompt: true },
  // A quoted head ("[PM]", '[PML2-retired]', `[PM]-obsolete`) or a regex escaping the bracket (/^\[PM/, "\\[PML2").
  { id: "P4", re: /(["'`])\[PM(?:L2)?(?:-retired)?\](?:-obsolete)?|\\\[PM/, code: true, prompt: true },
];

// kindOf(file, text) -> "code" | "prompt" | null (binary or neither).
function kindOf(file, text) {
  if (text.includes("\0")) return null;
  if (/\.md$/i.test(file)) return "prompt";
  if (/\.(?:js|cjs|mjs|sh|py|ps1)$/i.test(file)) return "code";
  if (path.extname(file) === "" && text.startsWith("#!")) return "code";
  return null;
}

// codePart(line) -> the line without a whole-line comment or a trailing " // " / " # " comment ("" for a comment line).
function codePart(line) {
  const t = line.trim();
  if (t === "" || /^(?:\/\/|#|\*|\/\*)/.test(t)) return "";
  return line.replace(/\s(?:\/\/|#)\s.*$/, "");
}

function* walk(dir) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

// scan(root) -> [{file (posix, relative to root), line, id, text}] for every pattern hit under SCAN_DIRS.
function scan(root) {
  const hits = [];
  for (const d of SCAN_DIRS) {
    for (const abs of walk(path.join(root, d))) {
      let text;
      try { text = fs.readFileSync(abs, "utf8"); } catch { continue; }
      const kind = kindOf(abs, text);
      if (!kind) continue;
      const file = path.relative(root, abs).split(path.sep).join("/");
      text.split(/\r?\n/).forEach((raw, i) => {
        const s = kind === "code" ? codePart(raw) : raw;
        if (!s) return;
        for (const p of PATTERNS) if (p[kind] && p.re.test(s)) hits.push({ file, line: i + 1, id: p.id, text: raw.trim().slice(0, 160) });
      });
    }
  }
  return hits;
}

// outside(hits, allow) -> the hits whose file does not allow its pattern id (allow: {file: {ids, reason}}).
const outside = (hits, allow) => hits.filter((h) => !(allow[h.file] && allow[h.file].ids.includes(h.id)));
const brief = (hits) => hits.map((h) => `${h.id} ${h.file}:${h.line} ${h.text}`).join("\n");

module.exports = { SCAN_DIRS, PATTERNS, scan, outside, brief, codePart };
