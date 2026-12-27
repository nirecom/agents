"use strict";
// bin/lib/mcp-fs-server/review-input.js — the diff chunks and plan files one grouped review may read (#3337 Step 12).
// Only an exact path or name of the manifest MCP_FS_REVIEW_MANIFEST names is served; no path is built from an argument.
// Each reply is recorded with its line range (1-based, both ends included), so the caller can tell what was read whole.

const crypto = require("node:crypto");
const fs = require("node:fs");
const { unserved } = require("./read-log");

const MAX_REPLY_CHARS = 60000;
const OFFSET_LINE_ROOM = 32;

const manifest = () => JSON.parse(fs.readFileSync(process.env.MCP_FS_REVIEW_MANIFEST, "utf8"));
const listed = (rows, key, value) => (typeof value === "string" ? rows.find((row) => row[key] === value) : undefined);

// pageOf(text, offset) -> { text, from, to, total } from line <offset> on, or null when there is no such line.
function pageOf(text, offset = 1) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  const total = lines.length;
  if (!Number.isInteger(offset) || offset < 1 || offset > Math.max(total, 1)) return null;
  const rest = lines.slice(offset - 1);
  const whole = rest.join("");
  if (whole.length <= MAX_REPLY_CHARS) return { text: whole, from: offset, to: total, total };
  let count = 1;
  let size = rest[0].length;
  while (count < rest.length && size + rest[count].length <= MAX_REPLY_CHARS - OFFSET_LINE_ROOM) {
    size += rest[count].length;
    count += 1;
  }
  const to = offset + count - 1;
  const more = to < total ? `offset: ${to + 1}` : "";
  return { text: rest.slice(0, count).join("") + more, from: offset, to, total };
}

function readChunk(file) {
  let bytes;
  try { bytes = fs.readFileSync(file.chunk_file); } catch { return null; }
  return crypto.createHash("sha256").update(bytes).digest("hex") === file.sha256 ? bytes.toString("utf8") : null;
}

function reviewInputTools({ REFUSED, NOT_RETURNED }) {
  const refused = (message) => ({ error: { code: REFUSED, message } });

  function readReviewDiff(args) {
    const file = listed(manifest().files, "path", args.path);
    if (!file) return refused("the path is not a changed file of this review");
    if (file.withheld) {
      return { text: `${file.path}: ${file.change}, content withheld`, records: [{ kind: "withheld-diff", path: file.path }] };
    }
    if (file.group === null) return refused("the diff is oversize and not reviewed in this round");
    const text = readChunk(file);
    if (text === null) {
      return { error: { code: NOT_RETURNED, message: "the diff cannot be read" }, records: [unserved(file.path, "target", "unreadable")] };
    }
    const page = pageOf(text, args.offset);
    if (!page) return refused("offset is not a line of the diff");
    const { from, to, total } = page;
    return { text: page.text, records: [{ kind: "served-diff", path: file.path, sha256: file.sha256, from, to, total }] };
  }

  function readPlanFile(args) {
    const plan = listed(manifest().plan_files, "name", args.name);
    if (!plan) return refused("the name is not a plan file of this review");
    const page = pageOf(fs.readFileSync(plan.path, "utf8"), args.offset);
    if (!page) return refused("offset is not a line of the plan file");
    const { from, to, total } = page;
    return { text: page.text, records: [{ kind: "served-plan", name: plan.name, from, to, total }] };
  }

  const schema = (key, description) => ({
    type: "object",
    properties: {
      [key]: { type: "string", description },
      offset: { type: "integer", minimum: 1, description: "The line to start from; the first line when omitted" },
    },
    required: [key],
    additionalProperties: false,
  });
  return [
    {
      name: "read_review_diff",
      description: "Read the diff of one changed file under review; a last line \"offset: <n>\" means more follows from that line",
      run: readReviewDiff,
      inputSchema: schema("path", "The repo-relative path, spelled as listed in the prompt"),
    },
    {
      name: "read_plan_file",
      description: "Read one plan file of the change under review; a last line \"offset: <n>\" means more follows from that line",
      run: readPlanFile,
      inputSchema: schema("name", "The name, spelled as listed in the prompt"),
    },
  ];
}

module.exports = { reviewInputTools };
