"use strict";
// The arguments of wf-spawn, pm-spawn and a typed /pm-spawn, and the first prompt built from them (#3380).
// A parse gives {ok: true, kind, name, refs, theme, localLlm} or a refusal. firstPrompt is read back through the
// parser of /pm-init before it is accepted, so the started session reads the same PM name, issues and theme.
// Only the terminal form completes a bare number to an issue; a typed /pm-spawn reads its text as /pm-init does.

const { parseIssueFlagValue } = require("../../../hooks/lib/parse-closes-issues");
const { parsePmInitArgs } = require("../../../hooks/lib/session-name");
const { isValidPmName } = require("../../../hooks/pm-session/schema");
const { refLabel } = require("../../../hooks/lib/issue-identity");
const { refuse } = require("./refusal");

const LOCAL_LLM = "--local-llm";
const ARGV_B64 = "--argv-b64";
const THEME_SEPARATOR = ":";

const usage = (problem) => refuse("usage", { problem });

function decodeArgv(value) {
  if (typeof value !== "string" || value === "") return null;
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) return null;
  try {
    const list = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return Array.isArray(list) && list.every((a) => typeof a === "string") ? list : null;
  } catch {
    return null;
  }
}

// plainArgv(argv) -> argv, with the one base64 word of the PowerShell launcher decoded; null when it is not sound.
function plainArgv(argv) {
  if (argv[0] !== ARGV_B64) return argv;
  return argv.length === 2 ? decodeArgv(argv[1]) : null;
}

const isHelp = (argv) => { const a = plainArgv(argv); return a !== null && ["--help", "-h"].includes(a[0]); };

function firstPrompt(parsed) {
  if (parsed.handover) return `/resume-session --from ${parsed.handover.fromSid} --ticket ${parsed.handover.ticketId}`;
  const refs = parsed.refs.map(refLabel);
  if (parsed.kind === "workflow") return ["/wf-init", ...refs].join(" ");
  return ["/pm-init", parsed.name, ...refs, parsed.theme].filter(Boolean).join(" ");
}

function parseWf(raw) {
  const argv = plainArgv(raw);
  if (argv === null) return usage(`The value of ${ARGV_B64} is not usable`);
  const localLlm = argv[0] === LOCAL_LLM;
  const words = localLlm ? argv.slice(1) : argv;
  if (words.length === 0) return usage("No issue is given");
  const refs = words.map(parseIssueFlagValue);
  if (!refs.every(Boolean)) return usage("Every argument must be an issue: N, #N or owner/repo#N");
  return { ok: true, kind: "workflow", name: null, refs, theme: null, localLlm };
}

// pmParsed(parts) -> the accepted form, or a refusal when /pm-init would read another name, issue or theme.
function pmParsed({ name, refs, theme, localLlm }) {
  if (!isValidPmName(name) || name.startsWith("--")) return usage("A PM name is 1 to 40 letters, digits or hyphens, and comes first");
  if (/[\r\n]/.test(theme)) return usage("The theme must be one line");
  const parsed = { ok: true, kind: "pm", name, refs, theme: theme.trim() || null, localLlm };
  const back = parsePmInitArgs(firstPrompt(parsed).slice("/pm-init ".length));
  const labels = (list) => list.map(refLabel).join(" ");
  if (back.name !== name || labels(back.refs) !== labels(refs) || (back.objective || null) !== parsed.theme) {
    return usage("The theme starts with a word /pm-init reads as an issue or drops; put another word first");
  }
  return parsed;
}

function parsePmTerminal(raw) {
  const argv = plainArgv(raw);
  if (argv === null) return usage(`The value of ${ARGV_B64} is not usable`);
  const localLlm = argv[0] === LOCAL_LLM;
  const [name, ...words] = localLlm ? argv.slice(1) : argv;
  if (name === undefined) return usage("No PM name is given");
  const refs = [];
  while (words.length > 0) {
    const ref = parseIssueFlagValue(words[0]);
    if (!ref) break;
    refs.push(ref);
    words.shift();
  }
  if (words[0] === THEME_SEPARATOR) words.shift();
  return pmParsed({ name, refs, theme: words.join(" "), localLlm });
}

function parsePmText(text) {
  if (typeof text !== "string" || /[\r\n]/.test(text)) return usage("The name, the issues and the theme must be on one line");
  const option = /^\s*--local-llm(?=\s|$)/.exec(text);
  let rest = option ? text.slice(option[0].length) : text;
  const take = () => { const m = /^[\s,]*([^\s,]+)/.exec(rest); return m && { word: m[1], length: m[0].length }; };
  const head = take();
  if (!head) return usage("No PM name is given");
  rest = rest.slice(head.length);
  const refs = [];
  for (let next = take(); next && next.word.includes("#"); next = take()) {
    const ref = parseIssueFlagValue(next.word);
    if (!ref) break;
    refs.push(ref);
    rest = rest.slice(next.length);
  }
  return pmParsed({ name: head.word, refs, theme: rest.replace(/^[\s,]+/, ""), localLlm: option !== null });
}

module.exports = { parseWf, parsePmTerminal, parsePmText, firstPrompt, isHelp };
