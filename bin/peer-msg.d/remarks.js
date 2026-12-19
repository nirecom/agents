"use strict";
// peer-msg remarks --ack-file <path> — the PM's reply around the [peer-ack v1] line, ready to quote in the
// PR's `## PM remarks` section (#3171): marker lines, message wrapper tags, the PM name, PM id and signature, session
// ids, msg-ids and local paths are removed (ids -> <id>, paths -> <path>). Text above the ack is kept too, so
// an objection written there is not lost. The output run through it again is unchanged.
// Exit 0 (an empty body when the reply holds only markers), 3 with REASON=no-ack, 2 on a usage error.

const path = require("path");
const C = require("./common");
const { HEAD_DISPLAY_SOURCE } = require(path.join(C.HOOKS, "lib", "session-name"));

const MARKER_RE = /^\s*\[peer-(ack|msg)/;
const WRAPPER_RE = /<\/?cross-session-message\b[^>]*>/g;
// The signature and the bare tag take every displayed head: each level, active, retired or obsolete (#3056).
const SIGNATURE_RE = new RegExp(String.raw`(?:\s*[—–]\s*)?(?:${HEAD_DISPLAY_SOURCE})[^\n]*?\bsid-[0-9a-f]{8}\b(?:\s*\[[0-9a-f]{6}\])?`, "g");
const HEAD_TAG_RE = new RegExp(String.raw`(?:${HEAD_DISPLAY_SOURCE})\s*`, "g");
const PATH_START = String.raw`(?:[A-Za-z]:[\\/]|\/(?:mnt|cygdrive)\/[a-zA-Z]\/|\/[a-zA-Z]\/|[\\/](?:home|Users)[\\/]|~\/|\\\\|file:\/\/)`;
const QUOTED_PATH_RE = new RegExp(String.raw`(["'\x60])${PATH_START}[^\n]*?\1`, "g");
const B = String.raw`(?<![A-Za-z0-9_.\/~-])`;
// An unquoted path may hold spaces: until it ends in a file extension, up to three words followed by a
// token with a separator or an extension are still part of it. Removing too much is preferred to leaking a tail.
// A word starting with hiragana is the sentence going on, never part of a path.
// lang-check: ignore -- the hiragana range literal below is the point of this line.
const SP = String.raw`\s+(?![぀-ゟ])`;
const WORD = String.raw`[^\s\\/"']`;
const EXT = String.raw`\.[A-Za-z0-9]{1,8}`;
const TAIL = String.raw`(?:(?!https?:)[^\s"'\\/]*[\\/][^\s"']*|${WORD}*${EXT}(?![A-Za-z0-9]))`;
const SPACED = String.raw`(?:(?<!${EXT}[,.;:)\]]?)(?:${SP}${WORD}+){0,3}?${SP}${TAIL})*`;
// Words left after the path that may be the rest of a spaced name: up to three after a home directory's user
// name, otherwise capitalized ones unless the path ended in a file extension.
const HOME_END = String.raw`(?:[Uu]sers|USERS|home)[\\/]+[^\\/\s"']*[^\\/\s"',.;:)\]]`;
const PLAIN = String.raw`(?![^\s\\/"']*[\\/])`;
const REST = String.raw`(?:(?<=${HOME_END})(?:${SP}${PLAIN}[^\s"']+){0,3}`
  + String.raw`|(?<!${EXT}[,.;:)\]]?)(?:\s+${PLAIN}[A-Z][^\s"']*)*)`;
// Unquoted path tokens, file:// first so its drive letter is not taken as a path of its own.
const PATH_RES = [String.raw`file:\/\/`, String.raw`\\\\`, String.raw`[A-Za-z]:[\\/]`, String.raw`\/(?:mnt|cygdrive)\/[a-zA-Z]\/`,
  String.raw`[\\/](?:home|Users)[\\/]`, String.raw`~\/`, String.raw`\/[a-zA-Z]\/`]
  .map((p) => new RegExp(`${B}${p}\\S*${SPACED}${REST}?`, "g"));
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Neutralize what the PR body would act on: a closing keyword before an issue ref ("#" gets a space after it),
// an HTML comment opener (the issue-close marker shape), a line-leading "#" heading (backslash escape) and an
// @mention (backticks). Each rewrite removes the shape it matches, so a second pass changes nothing.
const CLOSING_RE = /\b(clos(?:e[sd]?|ing)|fix(?:e[sd]|es|ing)?|resolv(?:e[sd]?|ing))(\s*:?\s*(?:[\w.-]+\/[\w.-]+)?)#(?=\d)/gi;
const MENTION_RE = /(?<![\w`@])@([A-Za-z0-9][\w-]*(?:\/[\w-]+)?)(?![\w`])/g;
function neutralize(s) {
  return s.replace(CLOSING_RE, "$1$2# ")
    .replace(/<!--/g, "&lt;!--")
    .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
    .replace(MENTION_RE, "`@$1`");
}

function scrub(line, ack) {
  const indent = /^\s*/.exec(line)[0];
  let s = line.slice(indent.length)
    .replace(SIGNATURE_RE, "")
    .replace(HEAD_TAG_RE, "")
    .replace(/\bPM-[A-Za-z0-9_.-]+/g, "PM")
    .replace(/\bpm-[a-z2-7]{10}\b/g, "PM")
    .replace(QUOTED_PATH_RE, "$1<path>$1");
  for (const re of PATH_RES) s = s.replace(re, "<path>");
  s = s.replace(UUID_RE, "<id>").replace(/\bsid-[0-9a-f]{8}\b/g, "<id>").replace(/\[[0-9a-f]{6}\]/g, "<id>");
  if (ack.session) s = s.split(ack.session).join("<id>");
  for (const id of [ack.ackOf, ack.session]) {
    const p = /^[0-9a-f]{8}/i.exec(id || "");
    if (p) s = s.replace(new RegExp(`(?<![0-9a-fA-F])${escape(p[0])}(?![0-9a-fA-F])`, "g"), "<id>");
  }
  s = neutralize(s.trimStart().trimEnd());
  return s ? indent + s : "";
}

function remarks(argv) {
  const o = C.flags(argv, ["--ack-file"]);
  if (typeof o === "string") return C.usage(o);
  if (!o["--ack-file"]) return C.usage("--ack-file is required");
  const text = C.readText(o["--ack-file"]);
  if (text === null) return C.usage("--ack-file cannot be read");
  const lines = text.replace(/\r/g, "").replace(WRAPPER_RE, "").split("\n");
  const at = lines.findIndex((l) => C.PM.parseAck(l.trim()));
  if (at < 0) {
    process.stdout.write("REASON=no-ack\n");
    return 3;
  }
  const ack = C.PM.parseAck(lines[at].trim());
  const body = lines.filter((l) => !MARKER_RE.test(l)).map((l) => scrub(l, ack));
  while (body.length && body[0] === "") body.shift();
  while (body.length && body[body.length - 1] === "") body.pop();
  if (body.length) process.stdout.write(`${body.join("\n")}\n`);
  return 0;
}

module.exports = { remarks };
