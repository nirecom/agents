#!/usr/bin/env node
"use strict";
// What /update-infrastructure reads, gathered in one call (#3331); it edits nothing.
//   start
// CLAUDE.local.md is not checked in, so a linked worktree falls back on the main worktree and its siblings.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../bin/lib/skill-driver/frame");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { mainWorktreeOf } = require("../../../hooks/lib/main-worktree");

const { line, need, blocked, oneLine } = F;
const LOCAL = "CLAUDE.local.md";
const REPOS = ["langchain-stack", "open-webui-stack", "portable-llm-server"];
const fwd = (p) => p.replace(/\\/g, "/");

function projectDir() {
  const dir = [process.cwd(), mainWorktreeOf(process.cwd())].find((d) => d && fs.existsSync(path.join(d, LOCAL)));
  return dir || blocked(`the project has no ${LOCAL}`);
}

function infraFile(dir) {
  let text;
  try {
    text = fs.readFileSync(path.join(dir, LOCAL), "utf8");
  } catch (e) {
    return blocked(`${LOCAL} cannot be read: ${e.message}`);
  }
  const named = [...text.matchAll(/`([^`\r\n]*[\\/]infrastructure\.md)`/g)].map((m) => path.resolve(dir, toWindowsPath(m[1])));
  const files = [...new Set(named)];
  need(files.length === 1, `${LOCAL} must name one path of infrastructure.md in backticks; it names ${files.length}`);
  need(fs.existsSync(files[0]), `the infrastructure.md named in ${LOCAL} does not exist`);
  return files[0];
}

function start(c) {
  const dir = projectDir();
  const infra = infraFile(dir);
  const texts = REPOS.map((name) => {
    const r = F.exec("git", ["-C", path.resolve(dir, "..", name), "log", "--oneline", "-20"]);
    need(r.code === 0, `the commits of ${name} cannot be read: ${oneLine(r.err)}`);
    return r.out;
  });
  const logs = REPOS.map((name, i) => {
    const file = `${c.plansDir}/${c.sid}-update-infrastructure-${name}.log`;
    try {
      fs.writeFileSync(file, texts[i]);
    } catch (e) {
      blocked(`the commits of ${name} cannot be stored: ${e.message}`);
    }
    return line("LOG", `${name}\t${file}`);
  });
  const docs = ["architecture.md", "ops.md"].map((f) => line("DESIGN_DOC", fwd(path.join(path.dirname(infra), "langchain", f))));
  return c.answer("judge", [logs, line("INFRA_FILE", fwd(infra)), docs], { hint: "Read the files named below, then go on with UI-3." });
}

F.runDriver({
  name: "update-infrastructure",
  file: "skills/update-infrastructure/scripts/update-infrastructure-driver.js",
  points: { start: { run: start } },
}, process.argv.slice(2));
