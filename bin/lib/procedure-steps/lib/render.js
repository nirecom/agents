"use strict";
// The body lines of a procedure-steps answer (#3331), and the quoting of the commands in them.
// A body is an ordered list of items; the reader carries them out top-down.

const fs = require("node:fs");
const path = require("node:path");
const { formatRunLine, formatRunContinueLine } = require("../../../workflow/lib/directive-output");

const ROOT = path.resolve(__dirname, "../../../..");
const ownFile = (rel) => path.join(ROOT, rel).replace(/\\/g, "/");

const oneLine = (v) => String(v === undefined || v === null ? "" : v).replace(/[\r\n\u2028\u2029]+/g, " ").trim();
const inHint = (v) => oneLine(v).replace(/'/g, "\u2019");

function q(value) {
  const v = oneLine(value);
  if (/^[A-Za-z0-9_.,:/@%+=-]+$/.test(v)) return v;
  if (!/["$`\\!']/.test(v)) return `"${v}"`;
  return `'${v.replace(/'/g, "'\\''")}'`;
}

// A path is quoted even when q would leave it bare: the command guards read `node "<path>" ...` (#3331).
const quotedPath = (p) => (/["$`!\\]/.test(p) ? q(p) : `"${p}"`);

// The sentinel hooks match `echo "<<NAME: text>>"` with no ">" in the text, so the text is escaped inside double quotes.
function sentinel(name, text) {
  const body = oneLine(text).replace(/>/g, "").replace(/["$`\\]/g, "\\$&");
  return `echo "<<${name}: ${body}>>"`;
}

function isBash(rel) {
  if (/\.sh$/.test(rel)) return true;
  if (/\.js$/.test(rel)) return false;
  const first = fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n", 1)[0];
  return /\b(?:ba)?sh\b/.test(first);
}

// tool("bin/x", "sub", {"--flag": value}, ...) -> the printed command; a flag with `true` stands alone, one with undefined is left out.
function words(args) {
  return args.flatMap((a) => {
    if (a === null || typeof a !== "object") return [a];
    return Object.entries(a).flatMap(([k, v]) => (v === undefined || v === false ? [] : v === true ? [k] : [k, v]));
  });
}
function tool(rel, ...args) {
  return [isBash(rel) ? "bash" : "node", `"$AGENTS_MAIN_ROOT/${rel}"`, ...words(args).map(q)].join(" ");
}

const step = (text) => ({ kind: "step", text: oneLine(text) });
const run = (cmd) => ({ kind: "run", cmd });
const cont = (cmd) => ({ kind: "cont", cmd });
const line = (key, value) => ({ kind: "raw", text: `${key}=${oneLine(value)}` });
// Text of others: a prefix keeps each of its lines from reading as a directive.
const quoted = (text, label = "TEXT") => String(text || "").split(/\r\n|[\r\n\u2028\u2029]/).filter((l) => l.trim() !== "")
  .map((l) => ({ kind: "raw", text: `${label}: ${l}` }));
// Lines of a CLI of this repository, kept as printed; the lines this layer owns are left out.
const relay = (text) => String(text || "").split(/\r?\n/)
  .filter((l) => l.trim() !== "" && !/^(?:ACTION|NEXT_HINT|RUN|RUN_CONTINUE|ASK_ID|STEP)=/.test(l)).map((l) => ({ kind: "raw", text: l }));

function renderBody(body) {
  let n = 0;
  return body.flat(Infinity).filter(Boolean).map((item) => {
    if (item.kind === "step") return `STEP=${++n} ${item.text}\n`;
    if (item.kind === "run") return formatRunLine(item.cmd);
    if (item.kind === "cont") return formatRunContinueLine(item.cmd);
    return `${item.text}\n`;
  }).join("");
}
const kinds = (body) => new Set(body.flat(Infinity).filter(Boolean).map((i) => i.kind));

module.exports = { ROOT, ownFile, oneLine, inHint, q, quotedPath, sentinel, isBash, words, tool, step, run, cont, line, quoted, relay, renderBody, kinds };
