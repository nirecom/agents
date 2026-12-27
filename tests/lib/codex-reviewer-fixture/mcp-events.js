"use strict";
// mcp-events.js <argv-file> — plays the events of $CXF_MCP for the fake codex: prints the block codex writes for
// each MCP call and keeps the read record a real server would have kept, in the file the recorded command
// line hands to the server. An event is `name` or `name=<path relative to the repo root>`.
// A reviewer that is handed a review manifest also reads every diff of its group (`diff-ok`), unless its
// events name what it does with them; those events are in review-input-events.js. $CXF_MCP_<n> replaces
// $CXF_MCP for the n-th review.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parse, serverOf } = require("./argv");
const { reviewInput } = require("./review-input-events");
const { callServer } = require("./serve");

// The one place that knows how a line of the read record is written.
const servedLine = (rel, bytes) => ({ kind: "served", path: rel, sha256: crypto.createHash("sha256").update(bytes).digest("hex") });
const unservedLine = (rel, scope, reason) => ({ kind: "unserved", path: rel, scope, reason });

const server = serverOf(parse(process.argv[2]));
const log = (server.env || {}).MCP_FS_READ_LOG;
const root = (server.env || {}).REPO_ROOT || process.cwd();
const record = (line) => { if (log) fs.appendFileSync(log, `${JSON.stringify(line)}\n`); };

const say = (text) => process.stdout.write(text);
const completed = (tool) => say(`mcp: fs/${tool} started\nmcp: fs/${tool} (completed)\n`);
const failed = (tool, reason) => say(`mcp: fs/${tool} started\nmcp: fs/${tool} (failed)\n`
  + `tool call error: tool call failed for \`fs/${tool}\`\n\nCaused by:\n    ${reason}\n`);
const notServed = (rel, reason) => {
  record(unservedLine(rel, "target", reason));
  failed("read_file", `Mcp error: -32001: ${reason}`);
};
const duringSearch = (rel, reason) => { record(unservedLine(rel, "search", reason)); completed("search_text"); };

const EVENTS = {
  // Completed calls; only `read` leaves a record.
  ok: () => completed("read_file"),
  read: (rel) => { record(servedLine(rel, fs.readFileSync(path.join(root, rel)))); completed("read_file"); },
  search: () => completed("search_text"),
  cg: () => completed("codegraph_explore"),
  refused: () => failed("read_file", "Mcp error: -32000: the path is refused"),
  // -32001: recorded, except `unrecorded`; `vanish` deletes the file first.
  missing: (rel) => notServed(rel, "missing"),
  vanish: (rel) => { fs.rmSync(path.join(root, rel), { recursive: true, force: true }); notServed(rel, "missing"); },
  large: (rel) => notServed(rel, "too-large"),
  binary: (rel) => notServed(rel, "binary"),
  unrecorded: () => failed("read_file", "Mcp error: -32001: missing"),
  // A completed search that met a file it could not return.
  "search-missing": (rel) => duringSearch(rel, "missing"),
  "search-large": (rel) => duringSearch(rel, "too-large"),
  "search-unreadable": (rel) => duringSearch(rel, "unreadable"),
  // The server or the call broke.
  approval: () => failed("read_file", "MCP tool call requires approval"),
  closed: () => failed("read_file", "Transport closed"),
  internal: () => failed("read_file", "Mcp error: -32603: EIO: i/o error"),
  timeout: () => failed("search_text", "timed out awaiting tools/call after 60s"),
  // Asks the server of the command line, which keeps its own record.
  real: (rel) => {
    const [answer] = callServer(server, [{ name: "read_file", arguments: { path: rel } }]);
    if (answer.result) completed("read_file");
    else failed("read_file", `Mcp error: ${answer.error.code}: ${answer.error.message}`);
  },
  // The author edits a file while the review runs; a record line of a kind no reader knows.
  edit: (rel) => fs.appendFileSync(path.join(root, rel), "edited during the review\n"),
  "unknown-record": () => record({ kind: "served-by-a-later-version", path: "x" }),
};

const input = reviewInput({ server, record, completed, failed });
Object.assign(EVENTS, input ? input.events : {});
const nth = process.env[`CXF_MCP_${process.env.CXF_CALL || (input ? input.group : 1)}`];
const events = (nth === undefined ? process.env.CXF_MCP || "" : nth).split(/\s+/).filter(Boolean);
if (input && !events.some((e) => e.startsWith("diff"))) events.unshift("diff-ok");

for (const event of events) {
  const [name, rel] = event.split(/=(.*)/s);
  if (!EVENTS[name]) throw new Error(`unknown CXF_MCP event: ${event}`);
  EVENTS[name](rel);
}
if (log && process.env.CXF_READ_LOG === "removed") fs.rmSync(log, { force: true });
if (log && process.env.CXF_READ_LOG === "directory") { fs.rmSync(log, { force: true }); fs.mkdirSync(log); }
