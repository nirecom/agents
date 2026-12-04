"use strict";
// Fake gh of tests/bin/feature-3205-tracker-pm-field-retire.js (#3205). No case markers.
// Every call appends its argv (and a stdin query) as one JSON line to FAKE_GH_LOG. The board o/5 (PVT_b) has the
// fields Content Date, Status and session-id, plus pm (PVTF_pm) when FAKE_GH_PM=1. A field read is answered under
// data.node, data.user.projectV2 and data.organization.projectV2 at once, so any of the three query shapes reads it.
const fs = require("fs");

const argv = process.argv.slice(2);
let stdin = "";
if (argv.includes("--input")) { try { stdin = fs.readFileSync(0, "utf8"); } catch (_) { stdin = ""; } }
if (process.env.FAKE_GH_LOG) fs.appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify({ argv, stdin })}\n`);

const withPm = process.env.FAKE_GH_PM === "1";
const STATUS = { id: "PVTSSF_st", name: "Status", dataType: "SINGLE_SELECT", options: [{ id: "o1", name: "Todo" }, { id: "o2", name: "In Progress" }, { id: "o3", name: "Done" }] };
const NODES = [{ id: "PVTF_cd", name: "Content Date", dataType: "DATE" }, STATUS, { id: "PVTF_sid", name: "session-id", dataType: "TEXT" }]
  .concat(withPm ? [{ id: "PVTF_pm", name: "pm", dataType: "TEXT" }] : [])
  .map((f) => Object.assign({ __typename: f.options ? "ProjectV2SingleSelectField" : "ProjectV2Field" }, f));
const fields = { nodes: NODES, totalCount: NODES.length, pageInfo: { hasNextPage: false, endCursor: null } };
const out = (o) => { process.stdout.write(`${JSON.stringify(o)}\n`); process.exit(0); };
const verb = `${argv[0] || ""} ${argv[1] || ""}`;

if (verb === "auth status") out({});
if (verb === "project view") out({ id: "PVT_b", number: 5, owner: { login: "o", type: "User" }, title: "board" });
if (verb === "project field-list") out({ fields: NODES.map((f) => ({ id: f.id, name: f.name, type: f.__typename })), totalCount: NODES.length });
if (verb === "project field-delete") out({ id: argv[argv.indexOf("--id") + 1] || null });
if (verb === "api graphql") {
  const q = argv.map(String).filter((a) => a.startsWith("query=")).map((a) => a.slice(6)).join(" ") + stdin;
  if (/deleteProjectV2Field/.test(q)) out({ data: { deleteProjectV2Field: { projectV2Field: { id: "PVTF_pm" } } } });
  const project = { id: "PVT_b", number: 5, fields };
  if (/fields\s*\(|projectV2\s*\(/.test(q)) out({ data: { node: { id: "PVT_b", fields }, user: { projectV2: project }, organization: { projectV2: project } } });
  if (/viewer/.test(q)) out({ data: { viewer: { login: "o", id: "U_o" } } });
  out({ data: {} });
}
process.stderr.write(`fake gh (3205): unhandled: ${argv.join(" ")}\n`);
process.exit(2);
