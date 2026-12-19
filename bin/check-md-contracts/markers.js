"use strict";

// marker-table: the Honoring-hooks table of marker-bypass-contract.md against settings.json and
// the hooks' own calls of isWorkflowOff / isWorktreeOff. A hook's own files are its entry,
// hooks/<name>/ and hooks/lib/<name>/; hooks/pre-commit owns hooks/pre-commit.d/.

const md = require("./md");

const DOC = "docs/architecture/claude-code/marker-bypass-contract.md";
const SETTINGS = "settings.json";
const PRE_COMMIT = "hooks/pre-commit";
const MARKERS = [
  { fn: "isWorkflowOff", col: 2, name: ".workflow-off" },
  { fn: "isWorktreeOff", col: 3, name: ".worktree-off" },
];

// registeredHooks(settings) → Map hook path → Set of events that run it.
function registeredHooks(settings) {
  const out = new Map();
  for (const [event, groups] of Object.entries(settings.hooks || {})) {
    for (const group of groups || []) {
      for (const h of group.hooks || []) {
        const m = /hooks\/([A-Za-z0-9_.-]+?\.js)\b/.exec(String(h.command || ""));
        if (!m) continue;
        const rel = `hooks/${m[1]}`;
        if (!out.has(rel)) out.set(rel, new Set());
        out.get(rel).add(event);
      }
    }
  }
  return out;
}

function tableRows(text) {
  const body = md.section(text, "Honoring hooks");
  if (body === null) return null;
  const out = new Map();
  for (const cells of md.rows(body)) {
    const hook = md.backticks(cells[0] || "").find((t) => t.startsWith("hooks/"));
    if (hook && cells.length >= 4) out.set(hook, cells);
  }
  return out;
}

function unitFiles(tree, hook) {
  if (hook === PRE_COMMIT || hook.startsWith(`${PRE_COMMIT}.d/`)) {
    return tree.files.filter((rel) => rel === PRE_COMMIT || rel.startsWith(`${PRE_COMMIT}.d/`));
  }
  const m = /^hooks\/([^/]+)\.js$/.exec(hook);
  if (!m) return tree.has(hook) ? [hook] : [];
  const name = m[1];
  return tree.files.filter((rel) => rel === hook || rel === `hooks/lib/${name}.js` || rel.startsWith(`hooks/${name}/`) || rel.startsWith(`hooks/lib/${name}/`));
}

function calls(tree, files, fn) {
  const re = new RegExp(`\\b${fn}\\b`);
  return files.some((rel) => /\.(js|cjs|sh)$|^hooks\/pre-commit$/.test(rel) && re.test(md.stripComments(tree.read(rel) || "")));
}

const isNo = (cell) => /^\**No\**(\s|$)/.test(cell);
const isYes = (cell) => /^\**Yes\**(\s|$)/.test(cell);

function markerTable(tree) {
  const out = [];
  const add = (message) => out.push({ file: DOC, message });
  const rows = tableRows(tree.need(DOC));
  if (rows === null) return [{ file: DOC, message: "no `## Honoring hooks` section" }];
  const hooks = registeredHooks(tree.json(SETTINGS));
  hooks.set(PRE_COMMIT, new Set(["git pre-commit"]));
  for (const [hook, events] of hooks) {
    if (events.has("PreToolUse") && !rows.has(hook)) add(`PreToolUse hook ${hook} (settings.json) has no row`);
  }
  for (const [hook, events] of hooks) {
    const files = unitFiles(tree, hook);
    for (const mk of MARKERS) {
      if (!calls(tree, files, mk.fn)) continue;
      const row = rows.get(hook);
      if (!row) add(`${hook} (${[...events].join(", ")}) calls ${mk.fn} but has no row`);
      else if (isNo(row[mk.col])) add(`${hook} calls ${mk.fn} but its ${mk.name} cell reads No`);
    }
  }
  for (const [hook, row] of rows) {
    const files = unitFiles(tree, hook);
    if (files.length === 0) {
      add(`row ${hook} names no file of the tree`);
      continue;
    }
    for (const mk of MARKERS) {
      if (isYes(row[mk.col]) && !calls(tree, files, mk.fn)) add(`row ${hook} says Yes for ${mk.name} but its files never call ${mk.fn}`);
    }
  }
  return out;
}

module.exports = { checks: { "marker-table": markerTable } };
