"use strict";
// classifyTypedSlashCommand(prompt, names) -> {status: "hit"|"none"|"undecidable", name, args, reason} (#2942);
// typedSlashCommand(prompt, names) -> {name, args} | null, the hit-only view (#2941).
// A typed slash command reaches UserPromptSubmit either wrapped (<command-message>/<command-name>/
// <command-args>) or bare on the first line; both forms are anchored at the prompt start once the leading
// IDE / paste wrappers are read off, so a mention inside prose or a prompt form such as a <cross-session-message>
// or harness <task-notification> is never an invocation. An unclosed wrapper makes the verdict undecidable; an
// unknown leading tag does so only when a caller's name sits at a line head after it, since harness tags carry
// no command otherwise and refusing them all would block every such prompt (#2942 reopen). Never hit there.
// DEPENDENCY-FREE ON PURPOSE: hooks/lib/step-in-flight-policy.js delegates here; leading-wrapper.js is a leaf.

const { stripLeadingWrappers, TERMINAL } = require("./leading-wrapper");

const WRAPPED_RE = /^(?:<command-message>[\s\S]*?<\/command-message>\s*)?<command-name>\/(?:[\w-]+:)?([\w-]+)<\/command-name>/;
const ARGS_RE = /<command-args>([\s\S]*?)<\/command-args>/;
const BARE_RE = /^\/(?:[\w-]+:)?([\w-]+)(?![\w-])(.*)$/;
const LEAD_TAG_RE = /^<([A-Za-z][\w-]*)[\s>]/;
const COMMAND_FORMS = new Set(["command-message", "command-name"]);
const LINE_LEAD_RE = /^(?:\s|<\/?[A-Za-z][\w-]*(?:\s[^>]*)?>)+/;
const UNKNOWN_TAG = "unknown-leading-tag:";

function pick(names, name) {
  const lowered = name.toLowerCase();
  return (names || []).find((n) => String(n).toLowerCase() === lowered) || null;
}

function match(text, names) {
  const lead = text.match(LEAD_TAG_RE);
  if (lead && TERMINAL.has(lead[1]) && !COMMAND_FORMS.has(lead[1])) return null;
  const w = text.match(WRAPPED_RE);
  if (w) {
    const name = pick(names, w[1]);
    if (!name) return null;
    const a = text.slice(w[0].length).match(ARGS_RE);
    return { name, args: a ? a[1].trim() : "" };
  }
  const b = text.split(/\r?\n/)[0].match(BARE_RE);
  if (!b) return null;
  const name = pick(names, b[1]);
  return name ? { name, args: b[2].trim() } : null;
}

// Line head = line start after any whitespace and tag tokens (so `<foo>/pm-add` and the wrapped form count).
function namesAtLineHead(text, names) {
  return String(text).split(/\r?\n/).some((line) => {
    const b = line.replace(LINE_LEAD_RE, "").match(BARE_RE);
    return Boolean(b && pick(names, b[1]));
  });
}

function classifyTypedSlashCommand(prompt, names) {
  const none = { status: "none", name: null, args: null, reason: null };
  if (typeof prompt !== "string") return none;
  const w = stripLeadingWrappers(prompt);
  if (!w.ok) {
    if (w.reason.startsWith(UNKNOWN_TAG) && !namesAtLineHead(w.rest, names)) return none;
    return { status: "undecidable", name: null, args: null, reason: w.reason };
  }
  const hit = match(w.text, names);
  return hit ? { status: "hit", name: hit.name, args: hit.args, reason: null } : none;
}

function typedSlashCommand(prompt, names) {
  const c = classifyTypedSlashCommand(prompt, names);
  return c.status === "hit" ? { name: c.name, args: c.args } : null;
}

// hasLaterLineText(prompt) -> whether a bare command is followed by text on a later line, which its args do not hold
// (#3380). false for the wrapped form, whose args keep their line breaks.
function hasLaterLineText(prompt) {
  if (typeof prompt !== "string") return false;
  const w = stripLeadingWrappers(prompt);
  return w.ok && w.text.startsWith("/") && w.text.split(/\r?\n/).slice(1).some((line) => line.trim() !== "");
}

module.exports = { classifyTypedSlashCommand, typedSlashCommand, hasLaterLineText };
