"use strict";
// bin/lib/codex-reviewer/model-settings.js — the one place that decides the reviewer's model and effort (#2929 Step 22).
// Input is the output file of `codex debug models`; no alias for "the latest Sol" exists there, so the largest version wins.
// CLI: model-settings.js <list, a native path> prints "<model> <effort>", or exits 1 with the reason on stdout.
const fs = require("node:fs");

const CANDIDATE = /^gpt-(\d+(?:\.\d+)*)-sol$/;
const EFFORT = "high";

const failure = (reason) => ({ ok: false, reason });

function versionOf(model) {
  if (!model || model.visibility !== "list" || typeof model.slug !== "string") return null;
  const m = CANDIDATE.exec(model.slug);
  return m ? m[1].split(".").map(Number) : null;
}

function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function readModelList(listPath) {
  let text;
  try { text = fs.readFileSync(listPath,"utf8"); } catch { return failure("the model list cannot be read"); }
  let list;
  try { list = JSON.parse(text); } catch { return failure("the model list is not JSON"); }
  if (!list || !Array.isArray(list.models)) return failure("the model list has no models array");

  const candidates = list.models.map((model) => ({ model, version: versionOf(model) })).filter((c) => c.version);
  if (candidates.length === 0) return failure("no listed model is named gpt-<version>-sol");
  const { model } = candidates.reduce((best, c) => (compareVersions(c.version, best.version) > 0 ? c : best));

  // An older model that supports the effort is no substitute: the choice must not change silently.
  const levels = Array.isArray(model.supported_reasoning_levels) ? model.supported_reasoning_levels : [];
  if (!levels.some((level) => level && level.effort === EFFORT)) return failure(`${model.slug} does not support effort ${EFFORT}`);
  return { ok: true, model: model.slug, effort: EFFORT };
}

module.exports = { readModelList };

if (require.main === module) {
  const got = readModelList(process.argv[2] || "");
  process.stdout.write(`${got.ok ? `${got.model} ${got.effort}` : got.reason}\n`);
  process.exitCode = got.ok ? 0 : 1;
}
