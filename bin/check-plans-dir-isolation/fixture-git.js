"use strict";

// Fixture git call axes (#2450). A call is found on `execCode` (quoted text, heredocs and
// comments blanked) and its words are read from `text` at the same offset.
//   G-unguarded-git-C       a write whose -C argument holds `$` but is not `"${NAME:?…`
//   G-no-verify-without-C   a hook-skipping commit/merge/am/rebase with no -C

const { isWrite } = require("./fixture-git-verbs");

const GIT_RE = /(?:^|[\s;&|(`{!])git(?=[ \t]|\\\n|$)/gm;
const VALUE_GLOBALS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
const VALUE_GLOBAL_EQ = /^--(?:git-dir|work-tree|namespace|config-env|exec-path)=/;
const FLAG_GLOBALS = new Set(["--no-pager", "-p", "-P", "--paginate", "--bare", "--no-replace-objects",
  "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs",
  "--no-optional-locks", "--no-advice", "--exec-path"]);
const GUARDED_RE = /^"?\$\{[A-Za-z0-9_]+:\?/;
const COMMIT_VALUE_SHORT = new Set(["m", "F", "C", "c", "t"]);
const NO_VERIFY_SUBS = new Set(["merge", "am", "rebase"]);

// words(text, from) → the raw shell words from `from` up to the end of the simple command.
function words(text, from) {
  const out = [];
  let cur = null;
  const stack = [];
  const add = (s) => { cur = (cur ?? "") + s; };
  for (let j = from; j < text.length; j++) {
    const c = text[j];
    const top = stack[stack.length - 1];
    if (top === "'") {
      if (c === "'") stack.pop();
      add(c);
    } else if (top === '"' || top === "$(") {
      if (c === "\\") { add(text.slice(j, j + 2)); j++; continue; }
      if (c === "$" && text[j + 1] === "(") {
        stack.push("$(");
        add("$(");
        j++;
        continue;
      }
      if (top === '"' && c === '"') stack.pop();
      else if (top === "$(" && c === ")") stack.pop();
      else if (top === "$(" && (c === "'" || c === '"')) stack.push(c);
      add(c);
    } else if (c === "\\" && text[j + 1] === "\n") {
      j++;
      if (cur !== null) { out.push(cur); cur = null; }
    } else if (c === "\\") {
      add(text.slice(j, j + 2));
      j++;
    } else if (c === "'" || c === '"') {
      stack.push(c);
      add(c);
    } else if (c === "$" && text[j + 1] === "(") {
      stack.push("$(");
      add("$(");
      j++;
    } else if (/[;&|)<>`\n]/.test(c)) {
      break;
    } else if (/\s/.test(c)) {
      if (cur !== null) { out.push(cur); cur = null; }
    } else {
      add(c);
    }
  }
  if (cur !== null) out.push(cur);
  return out;
}

const unquote = (w) => w.replace(/["']/g, "");

// splitCall(ws) → { cdirs, sub, args }; sub is null when the subcommand cannot be read.
function splitCall(ws) {
  const cdirs = [];
  let i = 0;
  while (i < ws.length) {
    const t = ws[i];
    if (VALUE_GLOBALS.has(t)) {
      if (t === "-C") cdirs.push(ws[i + 1] ?? "");
      i += 2;
    } else if (VALUE_GLOBAL_EQ.test(t) || FLAG_GLOBALS.has(t)) {
      i++;
    } else if (t.startsWith("-")) {
      return { cdirs, sub: null, args: ws.slice(i + 1).map(unquote) };
    } else {
      break;
    }
  }
  const raw = ws[i];
  const sub = raw === undefined || /[$"'`\\]/.test(raw) ? null : raw;
  return { cdirs, sub, args: ws.slice(i + 1).map(unquote) };
}

function skipsHooks(sub, args) {
  if (NO_VERIFY_SUBS.has(sub)) {
    const end = args.indexOf("--");
    return (end < 0 ? args : args.slice(0, end)).includes("--no-verify");
  }
  if (sub !== "commit") return false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") return false;
    if (a === "--no-verify") return true;
    if (!/^-[^-]/.test(a)) continue;
    for (let k = 1; k < a.length; k++) {
      if (a[k] === "n") return true;
      if (COMMIT_VALUE_SHORT.has(a[k])) {
        if (k === a.length - 1) i++;
        break;
      }
    }
  }
  return false;
}

const unguarded = (dir) => dir.includes("$") && !GUARDED_RE.test(dir);

// gitCalls(lines) → [{ line, code, write, hasC, axis }] for every git call on the logical lines.
function gitCalls(lines) {
  const calls = [];
  for (const l of lines) {
    if (l.heredoc || l.comment || !l.execCode) continue;
    const code = l.text.trim().replace(/\s*\n\s*/g, " ");
    GIT_RE.lastIndex = 0;
    let m;
    while ((m = GIT_RE.exec(l.execCode)) !== null) {
      const at = m.index + m[0].length;
      const { cdirs, sub, args } = splitCall(words(l.text, at));
      const write = isWrite(sub, args);
      let axis = null;
      if (write && cdirs.some(unguarded)) axis = "G-unguarded-git-C";
      else if (cdirs.length === 0 && skipsHooks(sub, args)) axis = "G-no-verify-without-C";
      const line = l.line + (l.text.slice(0, m.index).match(/\n/g) || []).length;
      calls.push({ line, code, write, hasC: cdirs.length > 0, axis });
    }
  }
  return calls;
}

// callAxisLines(shown, calls) → output lines of the two call axes.
const callAxisLines = (shown, calls) =>
  calls.filter((c) => c.axis).map((c) => `${c.axis}: ${shown}:${c.line}: ${c.code}`);

module.exports = { gitCalls, callAxisLines };
