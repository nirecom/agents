"use strict";
// hooks/lib/final-report-schema/segments.js — cuts report text into [{text, translate}] (#3382). Headings, labels,
// numbers, URLs, paths, branches, state values and commands are fixed; every other sentence is translated.

const fixed = (text) => ({ text: String(text), translate: false });
const flat = (text) => String(text).replace(/[\r\n]+/g, " ");

const STATE_WORDS = new Set(["yes", "no", "none", "true", "false", "required", "not_required", "open", "closed",
  "merged", "pending", "complete", "skipped", "error", "warning", "notice"]);
const COMMANDS = new Set(["bash", "bun", "cargo", "cat", "cd", "chmod", "claude", "cp", "curl", "docker", "echo", "export",
  "gh", "git", "go", "grep", "ls", "make", "mkdir", "mv", "node", "npm", "npx", "pip", "pnpm", "pwsh", "pytest",
  "python", "python3", "rg", "rm", "sed", "sh", "shellcheck", "ssh", "sudo", "uv", "yarn"]);
// A command line that reads as a sentence is translated: the list tells the translator to keep the command words.
const SENTENCE_WORD = /^(?:a|an|the|is|are|was|were|be|has|have|had|does|did|not|no|to|of|for|and|or|but|when|while|if|that|this|it|with|after|before|because|should|must|will|can|cannot|fails?|failed|stops?|waits?)$/i;

// A path or a PowerShell Verb-Noun can also open a sentence, so it counts as a command only with command arguments.
const COMMAND_PATH = /^(?:[A-Za-z]:)?[\w.@~$-]*[\\/][\w.@~$\\/-]*\w$/;
const VERB_NOUN = /^[A-Z][a-z]+-[A-Z][A-Za-z]+$/;
const FLAG = /^--?[A-Za-z][\w-]*(?:[=:]\S*)?$/;
const ARGUMENT = /^(?:Q|\d+|[|&]+|(?=.*(?:[\\/=$<>*]|\.\w)).*[^,;:])$/;
const ENV_PREFIX = /^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/;

// takesArguments(args) -> every word is a flag, an argument-like word, or one plain word right after a flag or a pipe.
const takesArguments = (args) => args.every((w, i) => FLAG.test(w) || ARGUMENT.test(w) || VERB_NOUN.test(w)
  || (i > 0 && /^[\w-]+$/.test(w) && (FLAG.test(args[i - 1]) || /^[|&]+$/.test(args[i - 1]))));

// readsAsSentence(command, fenced) -> stop, wait and fail are subcommand names in a fence, verbs elsewhere.
function readsAsSentence(command, fenced) {
  if (/[A-Za-z0-9][.!?]$/.test(command)) return true;
  if ((fenced ? /[^\P{L}A-Za-z]/u : /[^\x20-\x7e]/).test(command)) return true;
  return command.split(/\s+/).some((w) => SENTENCE_WORD.test(w) && !(fenced && /^(?:stop|wait|fail)$/.test(w)));
}

// isLiteral(line, fenced) -> the whole line is a command, path, URL, branch, number or state value. In a code fence
// a command name at the head is enough; outside, a path or Verb-Noun head also needs command arguments.
function isLiteral(line, fenced = false) {
  const text = line.trim();
  if (text === "(none)" || !/\p{L}/u.test(text)) return true;
  if (/^`[^`]+`$/.test(text)) return true;
  const command = text.replace(/^(?:\$|PS [^>]*>)\s+/, "").replace(ENV_PREFIX, "");
  const words = command.split(/\s+/);
  if (words.length === 1) return STATE_WORDS.has(text) || /^[A-Z][A-Z0-9_]+$/.test(text) || /^[\x21-\x7e]*[\\/._:=#@-][\x21-\x7e]*[A-Za-z0-9/]$/.test(text);
  const outsideQuotes = command.replace(/"[^"]*"|'[^']*'/g, "Q");
  if (!COMMANDS.has(words[0]) && !/^\.{0,2}\/\S+$/.test(words[0])) {
    if (!COMMAND_PATH.test(words[0]) && !VERB_NOUN.test(words[0])) return false;
    if (!fenced && !takesArguments(outsideQuotes.split(/\s+/).slice(1))) return false;
  }
  return !readsAsSentence(outsideQuotes, fenced);
}

// sentence(text) -> the segment of a value that is always prose, such as a PR title.
const sentence = (text) => (text === "(none)" || text.trim() === "" ? fixed(text) : { text: flat(text).trim(), translate: true });

function lineSegments(line, fenced = false) {
  const omitted = /^(\s*- \()(.*)(; full text: .*\))$/.exec(line);
  if (omitted) return [fixed(omitted[1]), sentence(omitted[2]), fixed(omitted[3])];
  if (/^\s*(?:```|~~~)/.test(line)) return [fixed(line)];
  const comment = fenced && /^(\s*#+\s+)(.*)$/.exec(line);
  if (comment) return [fixed(comment[1]), ...lineSegments(comment[2], true)];
  if (/^\s*#{1,6}\s/.test(line)) return [fixed(line)];
  const [, lead, body, tail] = /^(\s*(?:(?:[-*+]|\d+[.)]|>)\s+)*(?:(?:#\d+ )+|\[issue-TBD\] )?)([\s\S]*?)(\s*)$/.exec(line);
  return isLiteral(body, fenced) ? [fixed(line)] : [fixed(lead), sentence(body), fixed(tail)];
}

// blockSegments(text) -> the segments of all lines. A fence cut off before its closing line ends with its list item:
// at the first line indented less than the line that opened it.
function blockSegments(text) {
  let fence = null;
  return String(text).split(/\r?\n/).flatMap((line, i) => {
    const indent = /^\s*/.exec(line)[0].length;
    if (fence && line.trim() !== "" && indent < fence.indent) fence = null;
    const fenced = fence !== null;
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark && !fenced) fence = { indent, mark: mark[1] };
    else if (mark && mark[1].startsWith(fence.mark) && mark[2].trim() === "") fence = null;
    return [...(i === 0 ? [] : [fixed("\n")]), ...lineSegments(line, fenced)];
  });
}

// labelledSegments(text) -> the segments of "- <label>: <text>" lines written by a CLI; the label stays English.
function labelledSegments(text) {
  return String(text).split(/\r?\n/).flatMap((line, i) => {
    const m = /^(- [^:]+: )(.*)$/.exec(line);
    return [...(i === 0 ? [] : [fixed("\n")]), ...(m ? [fixed(m[1]), sentence(m[2])] : lineSegments(line))];
  });
}

// fillTemplate(template, values) -> segments. One pass over the template, so a <TOKEN> inside a value stays as text.
function fillTemplate(template, values) {
  return template.split(/(<[A-Z][A-Z0-9_]+>)/).flatMap((part) => {
    const value = values[part];
    if (value === undefined) return part === "" ? [] : [fixed(part)];
    return Array.isArray(value) ? value : [fixed(value)];
  });
}

const textOf = (segments) => segments.map((s) => s.text).join("");

module.exports = { fixed, flat, sentence, lineSegments, blockSegments, labelledSegments, fillTemplate, textOf, isLiteral };
