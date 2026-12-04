"use strict";
// The tracker board's forge judge (#3135): compares a board with EXPECTED_FIELDS.
//   judge({fields, board?}) -> {needed, missing:[name], diagnostics:[{kind, message}]}
//     fields: {ok:true, nodes:[{name, dataType, options?}]} | {ok:false, reason}; board: "<owner>/<number>".
//   A missing field is NEEDED (the board preparation creates it). The retired pm field still on the board (#3205)
//   is deprecated-pm-field, NEEDED until the user chose to keep it on that board (pm-field-kept.js).
//   type-mismatch, option-missing, no-board and undecidable (a forge failure) are diagnostics, never NEEDED.
//   judgeRepo(repo, {timeoutMs?}) -> judge's answer for the repo's board, read from the forge.

const { spawnSync } = require("child_process");
const { buildGhSpawn } = require("../../workflow/lib/workflow-init/spawn-env");
const { EXPECTED_FIELDS, DEPRECATED_PM_FIELD_NAME } = require("./expected");
const { isKept } = require("./pm-field-kept");
const { resolveBoard } = require("../project-board/resolve");

const optName = (o) => (typeof o === "string" ? o : o && o.name);

function fieldDiagnostics(nodes) {
  const missing = [];
  const diagnostics = [];
  for (const want of EXPECTED_FIELDS) {
    const got = nodes.find((f) => f && f.name === want.name);
    if (!got) { missing.push(want.name); continue; }
    if (got.dataType && got.dataType !== want.dataType) {
      diagnostics.push({ kind: "type-mismatch", field: want.name, message: `the board field '${want.name}' is ${got.dataType}, expected ${want.dataType}` });
      continue;
    }
    const have = (Array.isArray(got.options) ? got.options : []).map(optName);
    const lack = (want.options || []).filter((o) => !have.includes(o));
    if (lack.length > 0) diagnostics.push({ kind: "option-missing", field: want.name, message: `the board field '${want.name}' lacks the option(s) ${lack.join(", ")}` });
  }
  return { missing, diagnostics };
}

function judge(input) {
  const o = input || {};
  const f = o.fields;
  if (f && f.noBoard) {
    return { needed: false, missing: [], diagnostics: [{ kind: "no-board", message: `the repo links no open Projects v2 board; run /migrate-tracker in this repo to create one` }] };
  }
  if (!f || !f.ok || !Array.isArray(f.nodes)) {
    return { needed: false, missing: [], diagnostics: [{ kind: "undecidable", message: `the board fields could not be read (${(f && f.reason) || "unknown"})` }] };
  }
  const { missing, diagnostics } = fieldDiagnostics(f.nodes);
  let deprecatedNeeded = false;
  if (f.nodes.some((n) => n && n.name === DEPRECATED_PM_FIELD_NAME)) {
    const kept = isKept(o.board);
    deprecatedNeeded = !kept;
    diagnostics.push({
      kind: "deprecated-pm-field",
      message: kept
        ? `the board keeps the retired '${DEPRECATED_PM_FIELD_NAME}' field (kept by the user); run /migrate-tracker to delete it`
        : `the board still has the retired '${DEPRECATED_PM_FIELD_NAME}' field; run /migrate-tracker to delete or keep it`,
    });
  }
  return { needed: missing.length > 0 || deprecatedNeeded, missing, diagnostics };
}

const FIELDS_QUERY = "query($projectId: ID!, $after: String) { node(id: $projectId) { ... on ProjectV2 { fields(first: 50, after: $after) { nodes { __typename ... on ProjectV2FieldCommon { id name dataType } ... on ProjectV2SingleSelectField { options { id name } } } pageInfo { hasNextPage endCursor } } } } }";

// gh(args, timeoutMs) -> the parsed JSON stdout, or {error}.
function gh(args, timeoutMs) {
  const [cmd, argv, opts] = buildGhSpawn(args);
  const r = spawnSync(cmd, argv, Object.assign({}, opts, { timeout: timeoutMs, killSignal: "SIGKILL" }));
  if (r.error || r.status !== 0) return { error: r.error ? r.error.message : `gh ${args[0]} exited ${r.status}` };
  try { return JSON.parse(r.stdout); } catch { return { error: `gh ${args[0]}: unparsable output` }; }
}

// projectFields(projectId, timeoutMs) -> {ok:true, nodes} | {ok:false, reason}: every field page of the board.
function projectFields(projectId, timeoutMs) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < 20; page++) {
    const args = ["api", "graphql", "-F", `projectId=${projectId}`, "-f", `query=${FIELDS_QUERY}`];
    if (after) args.push("-f", `after=${after}`);
    const r = gh(args, timeoutMs);
    const f = r && r.data && r.data.node && r.data.node.fields;
    if (r.error || !f || !Array.isArray(f.nodes)) return { ok: false, reason: r.error || "field list unreadable" };
    nodes.push(...f.nodes);
    if (!f.pageInfo || !f.pageInfo.hasNextPage || !f.pageInfo.endCursor) break;
    after = f.pageInfo.endCursor;
  }
  return { ok: true, nodes };
}

// boardFields(repo, timeoutMs, {resolveBoard?}) -> {ok:true, nodes, board:"<owner>/<number>"} | {ok:false, reason, noBoard?}.
// The board is the one the resolver names (project-board/resolve.js); no-link is noBoard, ambiguous / fetch-failed a reason.
function boardFields(repo, timeoutMs, opts) {
  const resolve = (opts && opts.resolveBoard) || resolveBoard;
  const board = resolve(repo, { timeoutMs, noCacheRead: true }) || { status: "fetch-failed" };
  if (board.status === "no-link") return { ok: false, noBoard: true, reason: "no-link" };
  if (board.status === "ambiguous") return { ok: false, reason: `ambiguous: ${(board.candidates || []).join(" ")}` };
  if (board.status !== "resolved" || !board.projectId) return { ok: false, reason: board.reason || `board lookup ${board.status}` };
  const r = projectFields(board.projectId, timeoutMs);
  return r.ok ? Object.assign(r, { board: `${board.owner}/${board.number}` }) : r;
}

function judgeRepo(repo, opts) {
  const o = opts || {};
  const timeoutMs = Number.isFinite(o.timeoutMs) ? o.timeoutMs : 15000;
  const fields = boardFields(repo, timeoutMs);
  return judge({ fields, board: fields.board });
}

module.exports = { judge, judgeRepo, boardFields, projectFields, FIELDS_QUERY };
