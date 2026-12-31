#!/usr/bin/env node
"use strict";
// /save-research as printed directives (#3331): where the approved document goes, and its commit.
//   approved --input <json {slug, mode: new|update}>
// my-specs-repo is looked for beside the current directory, then beside its main worktree, for a linked
// worktree that lives elsewhere.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../bin/lib/skill-driver/frame");
const { mainWorktreeOf } = require("../../../hooks/lib/main-worktree");

const { need, blocked, stop, step, line, q } = F;
const REPO = "my-specs-repo";
const RESULTS = "projects/engineering/research-results";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function specsRepo() {
  const cwd = process.cwd();
  const dir = [cwd, mainWorktreeOf(cwd)].filter(Boolean).map((d) => path.resolve(d, "..", REPO)).find((d) => fs.existsSync(d));
  if (!dir) return blocked(`there is no ${REPO} beside this project`);
  const r = F.exec("git", ["-C", dir, "rev-parse", "--show-prefix"]);
  if (r.code !== 0) stop(F.whyOf(`git rev-parse in ${REPO}`, r));
  need(r.out.trim() === "", `${dir} is not the root of a git repository`);
  return dir.replace(/\\/g, "/");
}

function approved(c) {
  const { slug, mode } = c.json("{slug, mode}");
  need(typeof slug === "string" && SLUG.test(slug), "slug must be kebab-case");
  need(["new", "update"].includes(mode), "mode must be new or update");
  const repo = specsRepo();
  const rel = `${RESULTS}/${slug}.md`;
  const file = `${repo}/${rel}`;
  const exists = fs.existsSync(file);
  if (mode === "new" && exists) {
    return c.answer("judge", [line("EXISTING", file),
      step("Read EXISTING and propose to the user an update of it, or another slug."),
      c.then("approved", "--input <file>", "After the approval, write the new {slug, mode} and run")]);
  }
  need(mode === "new" || exists, `there is no ${rel} to update`);
  const git = `git -C ${q(repo)}`;
  return c.answer("write", [line("TARGET", file),
    step("Write the approved document to TARGET."),
    F.run(`${git} add -- ${rel}`),
    F.run(`${git} commit -m ${q(`docs: ${mode === "new" ? "add" : "update"} research on ${slug}`)} -- ${rel}`),
    step("Tell the user which workflow step resumes.")]);
}

F.runDriver({
  name: "save-research",
  file: "skills/save-research/scripts/save-research-driver.js",
  points: { approved: { input: "text", run: approved } },
}, process.argv.slice(2));
