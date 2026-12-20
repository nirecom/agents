"use strict";

// The file view a check reads: a directory on disk (--root, or this checkout) or the staged
// snapshot of the repository at the current directory (--staged). A check names files from the
// repository root and never touches the filesystem itself.

const fs = require("fs");
const path = require("path");
const Module = require("module");
const { spawnSync } = require("child_process");

class InputError extends Error {}

function git(root, args, env) {
  const r = spawnSync("git", ["-C", root, ...args], { env, maxBuffer: 1 << 30, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

const nulList = (buf) => buf.toString("utf8").split("\0").filter((s) => s !== "");

function walk(root, dir, out) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== ".git" && entry.name !== "node_modules") walk(root, rel, out);
    } else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function diskText(abs) {
  try {
    return fs.readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

// makeTree(root, files, readOverride) → { root, files, has, read, json, module, under }.
// files lists every repo-relative path the view holds; readOverride(rel) returns the text of a
// path whose content differs from the disk (a staged blob), or undefined to read the disk.
function makeTree(root, files, readOverride) {
  const set = new Set(files);
  const cache = new Map();
  const modules = new Map();
  const tree = {
    root,
    files: [...set].sort(),
    has: (rel) => set.has(rel),
    read(rel) {
      if (!set.has(rel)) return null;
      if (!cache.has(rel)) {
        const own = readOverride(rel);
        cache.set(rel, own === undefined ? diskText(path.join(root, rel)) : own);
      }
      return cache.get(rel);
    },
    // need(rel) → the text, or an InputError: a contract source that cannot be read never reads as clean.
    need(rel) {
      const text = tree.read(rel);
      if (text === null) throw new InputError(`cannot read ${rel}`);
      return text;
    },
    json(rel) {
      try {
        return JSON.parse(tree.need(rel));
      } catch (e) {
        if (e instanceof InputError) throw e;
        throw new InputError(`${rel} is not valid JSON`);
      }
    },
    // module(rel) → the exports of a JS SSOT compiled from the view's text; its own requires
    // resolve on disk next to it.
    module(rel) {
      if (!modules.has(rel)) {
        const filename = path.join(root, rel);
        const m = new Module(filename, module);
        m.filename = filename;
        m.paths = Module._nodeModulePaths(path.dirname(filename));
        try {
          m._compile(tree.need(rel), filename);
        } catch (e) {
          if (e instanceof InputError) throw e;
          throw new InputError(`cannot load ${rel}: ${e.message}`);
        }
        modules.set(rel, m.exports);
      }
      return modules.get(rel);
    },
    under: (prefix) => tree.files.filter((rel) => rel.startsWith(prefix)),
  };
  return tree;
}

// diskTree(root) → the tracked files of a git tree, or every file of a plain directory.
function diskTree(root) {
  const top = git(root, ["rev-parse", "--show-toplevel"]);
  const same = top !== null && path.resolve(top.toString("utf8").trim()) === path.resolve(root);
  const listed = same ? git(root, ["ls-files", "-z"]) : null;
  const files = listed === null ? walk(root, "", []) : nulList(listed).filter((rel) => fs.existsSync(path.join(root, rel)));
  return makeTree(root, files, () => undefined);
}

// stagedTree(cwd, readStaged, env) → the index of the repository at cwd. A staged path comes from
// readStaged (the pre-commit snapshot) or `git show :<path>`; an unchanged path whose working
// copy differs from the index is read from the index too; every other path is read from disk.
function stagedTree(cwd, readStaged, env) {
  const top = git(cwd, ["rev-parse", "--show-toplevel"], env);
  if (top === null) throw new InputError("--staged needs a git repository at the current directory");
  const root = top.toString("utf8").trim();
  const listed = git(root, ["ls-files", "-z"], env);
  const dirty = git(root, ["diff", "--name-only", "-z"], env);
  if (listed === null || dirty === null) throw new InputError("cannot read the index");
  const differs = new Set(nulList(dirty));
  const fromIndex = (rel) => {
    const blob = git(root, ["show", `:${rel}`], env);
    if (blob === null) throw new InputError(`cannot read the staged content of ${rel}`);
    return blob.toString("utf8");
  };
  return makeTree(root, nulList(listed), (rel) => {
    const own = readStaged ? readStaged(rel) : null;
    if (own !== null && own !== undefined) return Buffer.isBuffer(own) ? own.toString("utf8") : String(own);
    return differs.has(rel) ? fromIndex(rel) : undefined;
  });
}

module.exports = { InputError, diskTree, stagedTree };
