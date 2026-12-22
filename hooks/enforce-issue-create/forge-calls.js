"use strict";
// The direct forge calls that file an issue: `gh|glab issue create|new` and an `api` POST to an
// issues collection or a GraphQL createIssue. A type:incident label is the one sanctioned direct
// form (rules/github-issues.md); anything the hook cannot read is judged as a create.
const { ghSubWords, graphqlBodyReadable } = require("../confirm-forge-target-ownership/detect");
const { scanGhApiFlags, PAYLOAD_FIELD_FLAGS } = require("../lib/gh-api-argv");

const INCIDENT = "type:incident";
const CREATE_VERBS = new Set(["create", "new"]);
const METHOD_FLAGS = new Set(["-X", "--method"]);
const NON_LITERAL_RE = /[$`]/;

const hasIncident = (list) => String(list).split(",").some((x) => x.trim() === INCIDENT);

function hasIncidentLabel(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].value;
    let v = null;
    if (t === "--label" || t === "-l") v = tokens[i + 1] ? tokens[i + 1].value : null;
    else if (t.startsWith("--label=")) v = t.slice("--label=".length);
    else if (/^-l./.test(t)) v = t.slice(2);
    if (v !== null && hasIncident(v)) return true;
  }
  return false;
}

function payloadValues(flags) {
  return flags.filter((f) => f && PAYLOAD_FIELD_FLAGS.has(f.flag) && typeof f.value === "string").map((f) => f.value);
}

function restIncident(flags) {
  if (flags.some((f) => f && f.flag === "--input")) return false;
  return payloadValues(flags).some((v) => /^labels\[\]=/.test(v) && hasIncident(v.slice(v.indexOf("=") + 1)));
}

function endpointSegments(endpoint) {
  const p = String(endpoint).replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*/, "").replace(/^\/+/, "").split(/[?#]/)[0];
  return p.split("/").filter(Boolean);
}

function judgeGraphql(tool, flags) {
  if (!graphqlBodyReadable(flags)) return { reason: `\`${tool} api graphql\` with a query the hook cannot read (--input, @file or a $VAR value)` };
  if (payloadValues(flags).some((v) => /\bcreateIssue\b/.test(v))) return { reason: `\`${tool} api graphql\` createIssue mutation` };
  return null;
}

function judgeApi(tool, argv, argvRaw) {
  const scan = scanGhApiFlags(argv, argvRaw);
  const flags = scan.flags;
  const segs = scan.endpoint === null ? [] : endpointSegments(scan.endpoint);
  if (segs.length > 0 && segs.length <= 2 && segs[segs.length - 1] === "graphql") return judgeGraphql(tool, flags);
  const methodFlag = flags.filter((f) => METHOD_FLAGS.has(f.flag)).pop();
  const hasPayload = flags.some((f) => PAYLOAD_FIELD_FLAGS.has(f.flag) || f.flag === "--input");
  let method = methodFlag ? String(methodFlag.value || "").toUpperCase() : hasPayload ? "POST" : "GET";
  if (methodFlag && NON_LITERAL_RE.test(String(methodFlag.raw || methodFlag.value))) method = "POST";
  if (method !== "POST" && !scan.ambiguous) return null;
  const last = segs.length > 0 ? segs[segs.length - 1] : "";
  if (scan.endpoint !== null && !NON_LITERAL_RE.test(last) && last !== "issues") return null;
  if (restIncident(flags)) return null;
  return { reason: `\`${tool} api\` POST to an issues collection (${scan.endpoint === null ? "no endpoint" : scan.endpoint})` };
}

// tokens: the {value, raw} tokens after the `gh` / `glab` word.
function judgeForgeCall(tool, tokens) {
  const values = tokens.map((t) => t.value);
  const words = ghSubWords(values);
  if (words[0] === "issue" && CREATE_VERBS.has(words[1])) {
    return hasIncidentLabel(tokens) ? null : { reason: `raw \`${tool} issue ${words[1]}\`` };
  }
  if (words[0] !== "api") return null;
  const at = values.indexOf("api");
  return judgeApi(tool, values.slice(at + 1), tokens.slice(at + 1).map((t) => t.raw));
}

module.exports = { judgeForgeCall, hasIncidentLabel };
