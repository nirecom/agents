"use strict";
// What the drivers of /migrate-tracker and /migrate-issues share (#3331): the checkout they are given, its
// forge, the access to it, and whether the migration is still needed. All of it only reads.

const fs = require("node:fs");
const path = require("node:path");
const F = require("./frame");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");

const { need, stop } = F;
const HOSTS = ["github", "gitlab", "unknown"];
const NEEDED = { 0: false, 10: true };

function checkoutRoot(value) {
  need(F.isText(value), "the input names no root, the checkout of the target repository");
  const root = toWindowsPath(value.trim());
  need(path.isAbsolute(root) && fs.existsSync(root) && fs.statSync(root).isDirectory(), "root is not an existing directory with an absolute path");
  return root.replace(/\\/g, "/");
}

// hostOf(c, root, given) -> the HOST /migrate handed over, or the forge of the origin.
function hostOf(c, root, given) {
  if (given) {
    need(HOSTS.includes(given), "host is none of github, gitlab, unknown");
    return given;
  }
  if (!root) return "github";
  const r = c.cli("bin/detect-forge-type", ["--repo-dir", root, "--guess-unconfigured-host", "--field", "type"]);
  const host = r.out.trim();
  if (r.code !== 0 || !HOSTS.includes(host)) stop(F.whyOf("bin/detect-forge-type", r));
  return host;
}

// The board and its cards need the project scope, which gh grants only on request.
function requireAccess(host, cwd) {
  const cli = host === "gitlab" ? "glab" : "gh";
  const r = F.exec(cli, ["auth", "status"], { cwd: cwd || undefined });
  if (r.code !== 0) stop(`${F.whyOf(`${cli} auth status`, r)}; the user must log in with ${cli} auth login first`);
  if (host !== "gitlab" && !/'project'/.test(r.out + r.err)) stop("gh has no project scope; tell the user to run: gh auth refresh -s project");
}

function migrationNeeded(c, rel, root) {
  const r = c.cli(rel, ["--root", root]);
  if (NEEDED[r.code] === undefined) stop(F.whyOf(rel, r));
  return NEEDED[r.code];
}

module.exports = { checkoutRoot, hostOf, requireAccess, migrationNeeded };
