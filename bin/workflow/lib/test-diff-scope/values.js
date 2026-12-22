"use strict";

const path = require("path");
const { ROOT } = require(path.join(__dirname, "profiles"));

const S = (v) => ({ k: "s", v: String(v) });
const U = (why) => ({ k: "u", why });
const TMP = { k: "tmp" };

function concat(vals) {
  const unknown = vals.find((v) => v.k !== "s" && v.k !== "tmp");
  if (unknown) return unknown.k === "u" ? unknown : U("non-string value");
  if (vals.some((v) => v.k === "tmp")) return TMP;
  return S(vals.map((v) => v.v).join(""));
}

function joinPaths(vals, resolve) {
  const c = vals.find((v) => v.k !== "s");
  if (c) return c.k === "tmp" ? TMP : U("dynamic path part");
  let parts = vals.map((v) => v.v);
  if (resolve) {
    const last = parts.map((p) => p.startsWith("/")).lastIndexOf(true);
    if (last < 0) return U("path.resolve against the cwd");
    parts = parts.slice(last);
  }
  return parts.length === 0 ? S(".") : S(path.posix.join(...parts));
}

function dirnameOf(v) {
  if (v.k !== "s") return v;
  return S(path.posix.dirname(v.v));
}

function fileVirtual(rel) {
  return `${ROOT}/${rel}`;
}

function candidates(v, fromDir) {
  if (v === "" || v === "." || v === ".." || v.startsWith("-") || /[\n\0]/.test(v)) return [];
  const norm = path.posix.normalize(v);
  if (norm === ROOT) return [""];
  if (norm.startsWith(`${ROOT}/`)) return [norm.slice(ROOT.length + 1).replace(/\/$/, "")];
  if (norm.startsWith("/") || /^[A-Za-z]:/.test(norm)) return [];
  const out = new Set([path.posix.join(fromDir, norm), norm].map((p) => p.replace(/\/$/, "")));
  return [...out].filter((p) => p !== "" && p !== "." && !p.startsWith(".."));
}

module.exports = { S, U, TMP, concat, joinPaths, dirnameOf, fileVirtual, candidates };
