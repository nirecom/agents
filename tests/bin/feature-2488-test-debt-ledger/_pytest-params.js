"use strict";
// Private helper of ./_declared-cases.js: which pytest declarations take a `[...]` node-id suffix.
const fs = require("node:fs");
const path = require("node:path");

// functionsOf(text) — every def and class with its decorator text and argument names, keyed by line offset.
function functionsOf(text) {
  const found = new Map();
  let deco = "";
  let offset = 0;
  for (const line of text.split("\n")) {
    const at = offset;
    offset += line.length + 1;
    const code = line.trim();
    if (code.startsWith("#")) continue;
    const def = /^(?:async\s+)?(def|class)\s+(\w+)/.exec(code);
    if (def) {
      const sig = def[1] === "def" && /\(([\s\S]*?)\)[ \t]*(?:->[^:\n]*)?:/.exec(text.slice(at));
      const args = sig ? sig[1].split(",").map((a) => (/\w+/.exec(a) || [""])[0]) : [];
      found.set(at, { name: def[2], deco, args });
      deco = "";
    } else if (deco || code.startsWith("@")) deco += `${code}\n`;
  }
  return found;
}

function conftestsAbove(repo, rel) {
  const hits = [];
  for (let dir = path.dirname(rel); ; dir = path.dirname(dir)) {
    const file = path.join(repo, dir, "conftest.py");
    if (fs.existsSync(file)) hits.push(file);
    if (dir === "." || dir === path.dirname(dir)) return hits;
  }
}

// pytestParametrized(repo, rel, files, readSource) -> (decl) => boolean. Parametrization comes from a
// parametrize mark (function, enclosing class, or module pytestmark), a fixture with params (requested,
// possibly through other fixtures, or autouse), or a pytest_generate_tests hook.
function pytestParametrized(repo, rel, files, readSource) {
  const sources = new Map([...files.filter((f) => f.endsWith(".py")), ...conftestsAbove(repo, rel)]
    .map((f) => [f, readSource(f)]));
  const perFile = new Map([...sources].map(([f, text]) => [f, functionsOf(text)]));
  const all = [...perFile.values()].flatMap((m) => [...m.values()]);
  const nameOf = (fn) => (/\bname\s*=\s*["'](\w+)["']/.exec(fn.deco) || [])[1] || fn.name;
  const fixtures = all.filter((fn) => /\bfixture\b/.test(fn.deco));
  const params = new Set(fixtures.filter((fn) => /\bparams\s*=/.test(fn.deco)).map(nameOf));
  for (let size = -1; size !== params.size;) {
    size = params.size;
    for (const fn of fixtures) if (fn.args.some((a) => params.has(a))) params.add(nameOf(fn));
  }
  const always = all.some((fn) => fn.name === "pytest_generate_tests")
    || fixtures.some((fn) => params.has(nameOf(fn)) && /\bautouse\s*=\s*True/.test(fn.deco));
  const requests = (fn) => fn.args.some((a) => params.has(a))
    || [...fn.deco.matchAll(/usefixtures\(([^)]*)\)/g)].some((m) => [...m[1].matchAll(/\w+/g)].some((w) => params.has(w[0])));
  return (decl) => {
    if (always) return true;
    const marked = /^pytestmark[ \t]*=[ \t]*(?:\[[^\]]*parametrize|.*parametrize)/m.test(sources.get(decl.file));
    if (marked) return true;
    for (let d = decl; d; d = d.parent) {
      const fn = perFile.get(decl.file).get(d.at);
      if (fn && (/\bparametrize\b/.test(fn.deco) || requests(fn))) return true;
    }
    return false;
  };
}

module.exports = { pytestParametrized };
