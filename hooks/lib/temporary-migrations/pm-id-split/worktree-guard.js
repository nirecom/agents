"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-03 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// guardOf({roots}) -> {ok:true} | {ok:false, codeRoot, root}: refuses the PM id migration when the running code sits
// in a linked worktree AND a target root is the live state root (<real home>/.workflow-state or its legacy root),
// so unmerged migration code never rewrites the state main's code reads. Doubt refuses (fail-closed). No git
// spawn, no env override: the real home is os.userInfo(), which HOME / USERPROFILE do not move.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { gitCommonDir, samePath, realpathOrNull } = require("../../checkout-identity");
const { LEGACY_ROOT } = require("../state-dir-relocation/legacy");

let seam = {};
let linkedCache = new Map();

// isSubmodule(codeRoot) -> true when the .git file points at <super>/.git/modules/<name> with no commondir.
function isSubmodule(codeRoot) {
  let text;
  try { text = fs.readFileSync(path.join(codeRoot, ".git"), "utf8"); } catch (_) { return false; }
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!m) return false;
  const admin = path.resolve(codeRoot, m[1]);
  return path.basename(path.dirname(admin)) === "modules" && !fs.existsSync(path.join(admin, "commondir"));
}

// inLinkedWorktree(codeRoot) -> condition 1; cached per code root.
function inLinkedWorktree(codeRoot) {
  if (linkedCache.has(codeRoot)) return linkedCache.get(codeRoot);
  let v;
  let st = null;
  try { st = fs.lstatSync(path.join(codeRoot, ".git")); } catch (e) { v = e.code !== "ENOENT"; }
  if (st) {
    if (st.isDirectory()) v = false;
    else if (st.isFile()) v = gitCommonDir(codeRoot) !== null || !isSubmodule(codeRoot);
    else v = true;
  }
  linkedCache.set(codeRoot, v);
  return v;
}

const canonical = (p) => path.resolve(realpathOrNull(p) || path.resolve(p));

function codeRootOf() {
  if (seam.codeRoot) return seam.codeRoot;
  return path.resolve(path.dirname(fs.realpathSync(__filename)), "..", "..", "..", "..");
}

function guardOf(opts) {
  const roots = ((opts && opts.roots) || []).filter((r) => typeof r === "string" && r);
  const codeRoot = codeRootOf();
  if (!inLinkedWorktree(codeRoot)) return { ok: true };
  let home;
  try { home = seam.realHome || os.userInfo().homedir; } catch (_) { home = null; }
  if (!home) return { ok: false, codeRoot, root: roots[0] || "(unknown)" };
  const live = [path.join(home, ".workflow-state"), LEGACY_ROOT(home)].map(canonical);
  const hit = roots.find((r) => live.some((l) => samePath(canonical(r), l)));
  return hit ? { ok: false, codeRoot, root: hit } : { ok: true };
}

function _setForTest(s) { seam = Object.assign({}, s || {}); linkedCache = new Map(); }
function _resetForTest() { seam = {}; linkedCache = new Map(); }

module.exports = { guardOf, _setForTest, _resetForTest };
// --- END temporary: pm.tag → pm.id migration ---
