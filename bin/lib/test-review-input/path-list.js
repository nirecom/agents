"use strict";
// bin/lib/test-review-input/path-list.js — renders the RT-2 input (#2929 Step 19-7): it lists the targets for the
// reviewer to read itself, and a path no reviewer may see is only named. A delta's fallback shows the diffs instead.
const { spawnSync } = require("child_process");
const { resolveRoot, judgePath } = require("../mcp-fs-server/access");
const { resolveMergeBase } = require("../../../hooks/lib/branch-diff");

const H_TARGETS = "## Review targets";
const H_DELETED = "## Deleted tests (paths only, do not Read)";
const H_INVENTORY = "## Test inventory (paths only)";
const FULL_INTRO = "Paths only: read each listed file in full before judging it.";

function gitBytes(wt, args) {
  const r = spawnSync("git", args, { cwd: wt, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${String(r.stderr || r.error || "").trim()}`);
  return r.stdout;
}

// splitRefused(wt, rels) -> {readable, refused}: refused are the paths the MCP server would not serve either.
function splitRefused(wt, rels) {
  const root = resolveRoot(wt);
  const refused = rels.filter((rel) => judgePath(root, rel).status === "denied");
  return { readable: rels.filter((rel) => !refused.includes(rel)), refused };
}

function lineCount(bytes) {
  let n = 0;
  for (const b of bytes) if (b === 10) n++;
  return bytes.length > 0 && bytes[bytes.length - 1] !== 10 ? n + 1 : n;
}

// fullTargets(wt, rels) -> [{rel, lines, bytes, change}] of the index version, change against the merge base.
function fullTargets(wt, rels) {
  if (rels.length === 0) return [];
  const base = resolveMergeBase(wt) || "HEAD";
  const known = spawnSync("git", ["ls-tree", "-r", "--name-only", "-z", base], { cwd: wt, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  const old = new Set(known.status === 0 ? known.stdout.split("\0") : []);
  return rels.map((rel) => {
    const bytes = gitBytes(wt, ["show", `:${rel}`]);
    return { rel, lines: lineCount(bytes), bytes: bytes.length, change: old.has(rel) ? "modified" : "added" };
  });
}

function fenceFor(body) {
  const runs = body.match(/`{3,}/g) || [];
  const longest = runs.reduce((n, r) => Math.max(n, r.length), 2);
  return "`".repeat(longest + 1);
}

function targetLines(t) {
  if (t.body === undefined) return [`- ${t.rel} (${t.lines} lines, ${t.bytes} bytes, ${t.change})`];
  const fence = fenceFor(t.body);
  return [`### ${t.rel}`, "", `${fence}${t.info || ""}`, t.body.replace(/\n$/, ""), fence, ""];
}

// render({targets, refused, deleted, inventory}) — targets of fullTargets (listed) or diffTargets (shown).
function render({ targets, refused, deleted, inventory }) {
  const listed = targets.length > 0 && targets[0].body === undefined;
  const out = [H_TARGETS, "", ...(listed ? [FULL_INTRO, ""] : [])];
  if (targets.length + refused.length === 0) out.push("(none)", "");
  for (const t of targets) out.push(...targetLines(t));
  if (listed && refused.length === 0) out.push("");
  for (const rel of refused) out.push(`- ${rel} (withheld: a denied name or outside the repository; do not read or judge it)`);
  if (refused.length) out.push("");
  const list = (items) => (items.length === 0 ? ["(none)"] : items.map((p) => `- ${p}`));
  out.push(H_DELETED, "", ...list(deleted), "", H_INVENTORY, "", ...list(inventory), "");
  return out.join("\n");
}

// withDiffs(text, targets) -> the rendered list with the line of each target replaced by its diff, for a reviewer
// without the file server.
function withDiffs(text, targets) {
  const byRel = new Map(targets.map((t) => [t.rel, t]));
  const lines = text.replace(`${FULL_INTRO}\n\n`, "").split("\n");
  const end = lines.indexOf(H_DELETED);
  return lines.flatMap((line, i) => {
    const listed = i < end && line.match(/^- (.*) \(\d+ lines, \d+ bytes, (?:added|modified)\)$/);
    return listed && byRel.has(listed[1]) ? targetLines(byRel.get(listed[1])) : [line];
  }).join("\n");
}

module.exports = { splitRefused, fullTargets, render, withDiffs };
