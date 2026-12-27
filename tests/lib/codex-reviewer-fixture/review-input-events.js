"use strict";
// review-input-events.js — the events of the two review-input tools (read_review_diff, read_plan_file) that
// mcp-events.js plays. The manifest is the one the recorded command line hands to the server. Nothing in it
// names the group under review, so the k-th codex run that is given the same manifest reviews group k.
const crypto = require("node:crypto");
const fs = require("node:fs");
const { callServer } = require("./serve");

// The one place that knows how the lines of these tools are written.
const diffLine = (path, sha256, from, to, total) => ({ kind: "served-diff", path, sha256, from, to, total });
const planLine = (name, total) => ({ kind: "served-plan", name, from: 1, to: total, total });
const countLines = (text) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

function nextGroup(manifestFile) {
  const counter = `${manifestFile}.cxf-calls`;
  fs.appendFileSync(counter, "x");
  return fs.statSync(counter).size;
}

// reviewInput({ server, record, completed, failed }) — { group, events }; null when the command line carries
// no manifest.
function reviewInput({ server, record, completed, failed }) {
  const manifestFile = (server.env || {}).MCP_FS_REVIEW_MANIFEST;
  if (!manifestFile) return null;
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const group = nextGroup(manifestFile);
  const mine = manifest.files.filter((f) => f.group === group);

  // $CXF_SEEN: <prefix>.manifest is a copy of the manifest; <prefix>.diff collects every byte of a diff the
  // reviewer was given, over all groups that share the prefix.
  const seen = process.env.CXF_SEEN;
  if (seen) {
    fs.copyFileSync(manifestFile, `${seen}.manifest`);
    if (group === 1) fs.writeFileSync(`${seen}.diff`, "");
  }
  const show = (text) => { if (seen) fs.appendFileSync(`${seen}.diff`, text); };

  const entry = (path) => {
    const f = manifest.files.find((e) => e.path === path);
    if (!f || !f.chunk_file) throw new Error(`no diff in the manifest for: ${path}`);
    return f;
  };
  // give(file, to) — lines 1..to of the diff; without `to`, all of it.
  const give = (file, to) => {
    const bytes = fs.readFileSync(file.chunk_file);
    const total = file.lines;
    const last = to === undefined ? total : Math.min(to, total);
    const lines = bytes.toString("utf8").split("\n");
    show(last === total ? bytes : `${lines.slice(0, last).join("\n")}\n`);
    record(diffLine(file.path, crypto.createHash("sha256").update(bytes).digest("hex"), 1, last, total));
    completed("read_review_diff");
  };
  // Pages through the real server of the command line, which keeps its own record.
  const giveReal = (file) => {
    for (let offset = 1; offset !== null;) {
      const [answer] = callServer(server, [{ name: "read_review_diff", arguments: { path: file.path, offset } }]);
      if (!answer.result) { failed("read_review_diff", `Mcp error: ${answer.error.code}: ${answer.error.message}`); return; }
      const text = answer.result.content[0].text;
      show(text);
      completed("read_review_diff");
      const next = /(?:^|\n)offset: (\d+)\s*$/.exec(text);
      offset = next ? Number(next[1]) : null;
    }
  };

  const events = {
    "diff-ok": () => mine.forEach((f) => give(f)),
    "diff-none": () => {},
    "diff-skip-last": () => mine.slice(0, -1).forEach((f) => give(f)),
    "diff-first-line": (path) => give(entry(path), 1),
    diff: (path) => give(entry(path)),
    "diff-real": (path) => (path ? [entry(path)] : mine).forEach(giveReal),
    "plan-read": (name) => manifest.plan_files.filter((p) => !name || p.name === name).forEach((p) => {
      record(planLine(p.name, countLines(fs.readFileSync(p.path, "utf8"))));
      completed("read_plan_file");
    }),
  };
  return { group, events };
}

module.exports = { reviewInput };
