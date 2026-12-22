"use strict";
// Q-XFD: the distinct paths of the xfail rows of origin/main's tests/test-debt-ledger.tsv. qcd-kpi runs before
// audit-test-debt and does not wait for it, so the newest last-run across the audit's node dirs tells whether
// an audit completed recently; without one Q-XFD is unmeasured. Nothing else fetches first, so Q-XFD fetches itself.
const fs = require("node:fs");
const path = require("node:path");
const { defaultCacheDir } = require("../../audit-test-debt/state");

const LEDGER_REF = "origin/main:tests/test-debt-ledger.tsv";
const MAX_AUDIT_AGE_MS = 30 * 60 * 60 * 1000;

function newestAuditRunMs() {
  const root = path.join(defaultCacheDir(), "test-debt-audit");
  let nodes;
  try {
    nodes = fs.readdirSync(root);
  } catch {
    return null;
  }
  let newest = null;
  for (const node of nodes) {
    try {
      const ms = fs.statSync(path.join(root, node, "last-run")).mtimeMs;
      if (newest === null || ms > newest) newest = ms;
    } catch {
      // a node dir without last-run has no completed run
    }
  }
  return newest;
}

const firstLine = (e) => String((e && e.message) || e).split("\n")[0];

async function measure(ctx) {
  const lastRun = newestAuditRunMs();
  if (lastRun === null) return { unmeasured: "audit-test-debt: no completed run (no last-run found)" };
  if (ctx.now.getTime() - lastRun > MAX_AUDIT_AGE_MS) {
    return { unmeasured: "audit-test-debt: the newest last-run is older than 30h" };
  }
  try {
    await ctx.git(["fetch", "--quiet", "origin", "main"]);
  } catch (e) {
    return { unmeasured: `git fetch origin main failed: ${firstLine(e)}` };
  }
  let text;
  try {
    text = String(await ctx.git(["show", LEDGER_REF]));
  } catch (e) {
    return { unmeasured: `git show ${LEDGER_REF} failed: ${firstLine(e)}` };
  }
  const paths = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const cols = line.split("\t");
    if (cols[0] === "xfail" && cols[2]) paths.add(cols[2]);
  }
  return { value: paths.size };
}

module.exports = { measure };
