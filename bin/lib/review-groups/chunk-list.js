"use strict";
// bin/lib/review-groups/chunk-list.js — writes <workdir>/chunks.json for chunks.sh (#3337 Step 11).
// Usage: chunk-list.js code <workdir>                     lists the chunks chunks.sh wrote, one row per path in <workdir>/rows
//        chunk-list.js test <workdir> <repo> <targets>    diffs each target blob against its base, then lists the chunks
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { openRepo, toWindowsPath, run } = require("../review-baseline/git");
const { blobDiff } = require("../review-baseline/diff");
const { CliError, readText, readJson, writeText, printable, runCli } = require("./cli");

// A last line without a newline counts, no bytes are 0 lines.
function countLines(bytes) {
  let lines = 0;
  for (const byte of bytes) if (byte === 10) lines += 1;
  return bytes.length > 0 && bytes.at(-1) !== 10 ? lines + 1 : lines;
}

function chunkRow(rel, change, chunkFile) {
  const bytes = fs.readFileSync(chunkFile);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return { path: rel, lines: countLines(bytes), chunk_file: chunkFile, sha256, withheld: false, change };
}

function codeRows(workdir) {
  const fields = readText(path.join(workdir, "rows"), 1).split("\0").slice(0, -1);
  const rows = [];
  for (let i = 0; i < fields.length; i += 3) {
    const [rel, change, chunk] = fields.slice(i, i + 3);
    rows.push(chunk === "-"
      ? { path: rel, lines: 0, chunk_file: null, sha256: null, withheld: true, change }
      : chunkRow(rel, change, path.join(workdir, "chunks", chunk)));
  }
  return rows;
}

// modeChunk(repoRoot, rel) — the chunk of a target whose content is unchanged: an empty one would count as reviewed
// while its new file mode was never shown. openRepo reads the index of the main worktree, hence run.
function modeChunk(repoRoot, rel) {
  const r = run(["ls-files", "-s", "-z", "--", `:(top,literal)${rel}`], { cwd: repoRoot });
  if (r.status !== 0) throw new CliError(1, `git ls-files failed: ${r.err.trim()}`);
  const name = printable(rel);
  return `diff --git a/${name} b/${name}\ncontent unchanged; file mode now ${r.out.split(" ")[0] || "unknown"}\n`;
}

function testRows(workdir, repoRoot, targetsFile) {
  const targets = readJson(targetsFile, 1);
  const isOid = (v) => typeof v === "string" && /^[0-9a-f]{40,64}$/.test(v);
  const isTarget = (t) => t && typeof t.path === "string" && t.path !== "" && isOid(t.blob) && (t.base === "-" || isOid(t.base));
  if (!Array.isArray(targets) || !targets.every(isTarget)) throw new CliError(1, `not a list of targets: ${printable(targetsFile)}`);
  const repo = openRepo(repoRoot);
  const emptyBlob = () => {
    const r = repo.git(["hash-object", "-w", "--stdin"], { input: "" });
    if (r.status !== 0) throw new CliError(1, `git hash-object failed: ${r.err.trim()}`);
    return r.out.trim();
  };
  return targets.map((t, i) => {
    const chunkFile = path.join(workdir, "chunks", String(i));
    fs.writeFileSync(chunkFile, t.base === t.blob
      ? modeChunk(repoRoot, t.path)
      : blobDiff(repo, t.base === "-" ? emptyBlob() : t.base, t.blob, t.path));
    return chunkRow(t.path, t.base === "-" ? "added" : "modified", chunkFile);
  });
}

function main([mode, work, ...rest]) {
  const workdir = path.resolve(toWindowsPath(work));
  const files = mode === "test" ? testRows(workdir, ...rest) : codeRows(workdir);
  writeText(path.join(workdir, "chunks.json"), `${JSON.stringify({ files }, null, 2)}\n`);
}

runCli("chunk-list.js", main);
