"use strict";

// Reply side of `consult` (#3198): the message template, the statement parser shared by the PM reply
// and the session's own SELF_FILE, and the closed exclusion-basis table.
// Statements: `exclude <key> basis=<code>`, `group <key>+<key>... class=<slug> [into=<N>|parent=<N>]`,
// `single <key>`. Per sender, a key counts only in the first statement that names it.

const { KEY_RE, BUNDLE_MAX_KEYS } = require("../../../hooks/lib/finding-approval");

const DUTY_FILE = "skills/_shared/pm-supervisor-duties.md";
const DUTY_HEADING = "### Follow-up consultation";
// basis code -> the English phrase reasonLine uses. LOW codes: skills/_shared/severity.md.
const BASIS = Object.freeze({
  "low-rescued": "LOW, rescued by a later step",
  "low-prompt-misread": "LOW, prompt misread",
  "low-cosmetic": "LOW, cosmetic",
  "not-defect": "not a defect",
});
const VERBS = Object.freeze(["exclude", "group", "single"]);
const CLASS_RE = /^[a-z0-9-]{1,32}$/;
const NUM_RE = /^[1-9][0-9]{0,9}$/;
const HEX_RE = /^[0-9a-f]{8}$/;

function messageText(candidates) {
  return [
    `Follow-up consultation: read ${DUTY_FILE}, heading \`${DUTY_HEADING}\`, before you answer.`,
    "The session wants to file the findings below as follow-up issues. Judge which to drop and which to file together.",
    "Reply with line 1 `[peer-ack v1] ack-of=<msg-id of this message> session=<your session id>`, then only these lines:",
    `- \`exclude <key> basis=<code>\` with <code> one of ${Object.keys(BASIS).join(", ")} (never a HIGH)`,
    `- \`group <key>+<key>... class=<slug>\` (2..${BUNDLE_MAX_KEYS} keys, slug [a-z0-9-]{1,32}), optionally \`into=<N>\` or \`parent=<N>\``,
    "- `single <key>`",
    "A key you leave out keeps the session's own judgment.",
    "",
    "Candidates (key | severity | section | title):",
    ...candidates.map((c) => `- ${c.key} | ${c.severity || "unknown"} | ${c.section} | ${c.sent}`),
    "",
  ].join("\n");
}

// Every non-empty line that is not the ack header, split into tokens.
function statements(text) {
  return String(text || "").split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("[peer-ack")).map((l) => l.split(/\s+/));
}

const keysOf = (tokens) => String(tokens[1] || "").split("+").filter((k) => HEX_RE.test(k));

// The sent keys a recognized statement names: what the SELF_FILE completeness check counts.
function handledKeys(text, sent) {
  const out = new Set();
  for (const t of statements(text)) {
    if (VERBS.includes(t[0])) for (const k of keysOf(t)) if (sent.has(k)) out.add(k);
  }
  return out;
}

// One statement -> { verb, keys, basis?, cls?, placement? } or { error }.
function shape(t) {
  const verb = t[0];
  if (!VERBS.includes(verb)) return { error: "unknown statement" };
  const raw = String(t[1] || "").split("+");
  if (raw.length === 0 || !raw.every((k) => KEY_RE.test(k))) return { error: "malformed key" };
  if (new Set(raw).size !== raw.length) return { error: "a key repeats" };
  if (verb === "single") return t.length === 2 && raw.length === 1 ? { verb, keys: raw } : { error: "malformed single" };
  if (verb === "exclude") {
    const m = t.length === 3 && raw.length === 1 ? /^basis=(.+)$/.exec(t[2]) : null;
    if (!m || !Object.prototype.hasOwnProperty.call(BASIS, m[1])) return { error: "exclude without a table basis" };
    return { verb, keys: raw, basis: m[1] };
  }
  const opts = {};
  for (const tok of t.slice(2)) {
    const m = /^(class|into|parent)=(.*)$/.exec(tok);
    if (!m || opts[m[1]] !== undefined) return { error: "malformed group option" };
    opts[m[1]] = m[2];
  }
  if (!CLASS_RE.test(opts.class || "")) return { error: "group without a valid class" };
  if (raw.length < 2 || raw.length > BUNDLE_MAX_KEYS) return { error: `group needs 2..${BUNDLE_MAX_KEYS} keys` };
  if (opts.into !== undefined && opts.parent !== undefined) return { error: "group names both into and parent" };
  const kind = opts.into !== undefined ? "into" : opts.parent !== undefined ? "parent" : null;
  if (kind && !NUM_RE.test(opts[kind])) return { error: "malformed placement" };
  return { verb, keys: raw, cls: opts.class, placement: kind ? { kind, number: opts[kind] } : null };
}

const placementId = (p) => (p ? `${p.kind}=${p.number}` : "");

// interpret(text, by, ctx) -> { accepted, ignored }; ctx: { sent:Set, severityOf(k), checkPlacement(kind, n) }.
function interpret(text, by, ctx) {
  const used = new Set();
  const accepted = [];
  const ignored = [];
  const drop = (verb, keys, reason) => ignored.push({ by, verb, keys, reason });
  for (const t of statements(text)) {
    const named = keysOf(t);
    const verb = VERBS.includes(t[0]) ? t[0] : "unknown";
    if (named.some((k) => !ctx.sent.has(k))) { drop(verb, named, "names a key that was not sent"); continue; }
    const reused = named.some((k) => used.has(k));
    for (const k of named) used.add(k);
    if (reused) { drop(verb, named, "a key already decided by an earlier statement"); continue; }
    const s = shape(t);
    if (s.error) { drop(verb, named, s.error); continue; }
    if (s.verb === "exclude" && String(ctx.severityOf(s.keys[0]) || "").toLowerCase() === "high") {
      drop(verb, named, "a HIGH is never excluded");
      continue;
    }
    if (s.placement) {
      const r = ctx.checkPlacement(s.placement.kind, s.placement.number);
      if (!r.eligible) {
        drop("placement", s.keys, `placement ${placementId(s.placement)} dropped: ${r.reason}`);
        s.placement = null;
      }
    }
    const twin = s.verb === "group" && accepted.find((a) => a.verb === "group" && a.cls === s.cls
      && placementId(a.placement) === placementId(s.placement) && a.keys.length + s.keys.length <= BUNDLE_MAX_KEYS);
    if (twin) twin.keys = twin.keys.concat(s.keys);
    else accepted.push(Object.assign({ by }, s));
  }
  return { accepted, ignored };
}

module.exports = { BASIS, DUTY_FILE, DUTY_HEADING, messageText, handledKeys, interpret };
