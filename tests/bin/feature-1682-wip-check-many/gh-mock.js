"use strict";
// gh stand-in for tests/bin/feature-1682-wip-check-many.sh. It evaluates whatever GraphQL query
// it is given against a fixture model, so the test does not depend on the query's shape or aliases.
// Env: GHM_FIXTURE (model JSON), GHM_LOG (one line per call), GHM_FAIL_AT / GHM_HANG_AT (call
// number that fails / never answers), GHM_HANG_PID (file for the hanging call's OS process id).
// Like gh: a response with errors goes to stdout unfiltered, a line to stderr, exit 1.

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

function tokenize(src) {
  const re = /[\s,\uFEFF]+|#[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|\.\.\.|[A-Za-z_]\w*|-?\d+(?:\.\d+)?|[{}()[\]:!=$@|&]/y;
  const out = [];
  let at = 0;
  while (at < src.length) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m) throw new Error(`syntax error at: ${src.slice(at, at + 20)}`);
    at = re.lastIndex;
    if (!/^(?:[\s,\uFEFF]|#)/.test(m[0])) out.push(m[0]);
  }
  return out;
}

function parse(src) {
  const t = tokenize(src);
  let i = 0;
  const eat = (x) => { if (t[i] !== x) throw new Error(`expected ${x}, got ${t[i]}`); i++; };
  const value = () => {
    const k = t[i++];
    if (k === "$") return { v: t[i++] };
    if (k === "[") { const a = []; while (t[i] !== "]") a.push(value()); i++; return { list: a }; }
    if (/^"/.test(k)) return { c: k.startsWith('"""') ? k.slice(3, -3) : JSON.parse(k) };
    if (/^-?\d/.test(k)) return { c: Number(k) };
    return { c: { true: true, false: false, null: null }[k] ?? k };
  };
  const args = () => {
    const a = {};
    if (t[i] !== "(") return a;
    i++;
    while (t[i] !== ")") { const n = t[i++]; eat(":"); a[n] = value(); }
    i++;
    return a;
  };
  const set = () => {
    const s = [];
    eat("{");
    while (t[i] !== "}") {
      if (i >= t.length) throw new Error("unexpected end of query");
      if (t[i] === "...") {
        i++;
        if (t[i] === "on") { const on = t[i + 1]; i += 2; s.push({ on, sel: set() }); }
        else if (t[i] === "{") s.push({ sel: set() });
        else s.push({ spread: t[i++] });
        continue;
      }
      let name = t[i++];
      let alias = name;
      if (t[i] === ":") { i++; name = t[i++]; }
      s.push({ name, alias, args: args(), sel: t[i] === "{" ? set() : null });
    }
    i++;
    return s;
  };
  const doc = { frags: {} };
  while (i < t.length) {
    if (t[i] === "fragment") { const n = t[i + 1]; const on = t[i + 3]; i += 4; doc.frags[n] = { on, sel: set() }; continue; }
    while (t[i] !== "{") {
      if (t[i] === "(") { while (t[i] !== ")") i++; }
      i++;
    }
    doc.sel = set();
  }
  return doc;
}

const conn = (list) => (a) => ({ t: "Connection", f: {
  nodes: list.slice(0, a.first ?? 100), totalCount: list.length,
  pageInfo: { t: "PageInfo", f: { hasNextPage: list.length > (a.first ?? 100), endCursor: null } } } });

function model(fx) {
  const field = (x) => x && { t: x.options ? "ProjectV2SingleSelectField" : "ProjectV2Field", is: ["ProjectV2FieldCommon"],
    f: { id: x.id, name: x.name, dataType: x.options ? "SINGLE_SELECT" : "TEXT",
      ...(x.options ? { options: x.options.map((n) => ({ t: "Option", f: { id: `OPT_${n}`, name: n } })) } : {}) } };
  const owner = { t: "Organization", f: { login: "example-org" } };
  const project = (p) => ({ t: "ProjectV2", is: ["Node"], f: { id: p.id, number: p.number, closed: !!p.closed, title: "Board", owner,
    field: (a) => {
      const hit = p.fields.find((x) => x.name === a.name);
      if (!hit) throw new Error(`Could not resolve to a ProjectV2 field with the name ${a.name}.`);
      return field(hit);
    }, fields: conn(p.fields.map(field)) } });
  const items = {};
  const item = (it) => {
    const p = fx.projects.find((x) => x.id === it.project) || { id: it.project, number: 99, fields: [] };
    const known = (id) => p.fields.find((x) => x.id === id) || { id, name: id, ...(it.selects && id in it.selects ? { options: [] } : {}) };
    const vals = [...Object.entries(it.texts || {}).map(([id, text]) => ({ t: "ProjectV2ItemFieldTextValue", f: { id: `V_${id}`, text, field: field(known(id)) } })),
      ...Object.entries(it.selects || {}).map(([id, name]) => ({ t: "ProjectV2ItemFieldSingleSelectValue", f: { id: `V_${id}`, name, optionId: `OPT_${name}`, field: field({ ...known(id), options: [] }) } }))];
    const o = { t: "ProjectV2Item", is: ["Node"], f: { id: it.id, isArchived: false, project: project(p),
      fieldValues: it.error ? () => { throw new Error("could not load field values"); } : conn(vals),
      fieldValueByName: (a) => vals.find((v) => v.f.field.f.name === a.name) || null } };
    items[it.id] = o;
    return o;
  };
  const issues = {};
  for (const [n, x] of Object.entries(fx.issues)) {
    issues[n] = { t: "Issue", is: ["Node"], f: { id: `I_${n}`, number: Number(n), state: "OPEN", projectItems: conn((x.items || []).map(item)) } };
  }
  const issue = (a) => {
    if (!issues[a.number]) throw new Error(`Could not resolve to an Issue with the number of ${a.number}.`);
    return issues[a.number];
  };
  const projects = fx.projects.map(project);
  const node = (id) => projects.find((p) => p.f.id === id) || items[id] || Object.values(issues).find((x) => x.f.id === id) || null;
  return { t: "Query", f: { node: (a) => node(a.id), nodes: (a) => a.ids.map(node),
    repository: { t: "Repository", f: { id: "R_1", nameWithOwner: "example-org/widgets", issue, issueOrPullRequest: issue, projectsV2: conn(projects) } } } };
}

function execute(query, vars, fx) {
  const doc = parse(query);
  const errors = [];
  const val = (x) => ("v" in x ? vars[x.v] ?? null : x.list ? x.list.map(val) : x.c);
  const walk = (obj, sel, path, out) => {
    for (const s of sel) {
      const frag = s.spread ? doc.frags[s.spread] : s;
      if (!s.name) {
        if (!frag.on || frag.on === obj.t || (obj.is || []).includes(frag.on)) walk(obj, frag.sel, path, out);
        continue;
      }
      if (s.name === "__typename") { out[s.alias] = obj.t; continue; }
      if (!(s.name in obj.f)) throw new Error(`Field '${s.name}' doesn't exist on type '${obj.t}'`);
      const p = [...path, s.alias];
      let r = obj.f[s.name];
      if (typeof r === "function") {
        try { r = r(Object.fromEntries(Object.entries(s.args).map(([k, a]) => [k, val(a)]))); }
        catch (e) { errors.push({ type: "NOT_FOUND", path: p, message: e.message }); r = null; }
      }
      const sub = (x, q) => (x && x.f ? walk(x, s.sel || [], q, {}) : x);
      out[s.alias] = Array.isArray(r) ? r.map((x, k) => sub(x, [...p, k])) : sub(r, p);
    }
    return out;
  };
  try {
    const data = walk(model(fx), doc.sel, [], {});
    return errors.length ? { data, errors } : { data };
  } catch (e) { return { data: null, errors: [{ message: e.message }] }; }
}

function main(argv) {
  fs.appendFileSync(process.env.GHM_LOG, `${argv.join(" ").replace(/\s+/g, " ")}\n`);
  const nth = fs.readFileSync(process.env.GHM_LOG, "utf8").split("\n").length - 1;
  if (process.env.GHM_HANG_AT === String(nth)) {
    fs.writeFileSync(process.env.GHM_HANG_PID, String(process.pid));
    setTimeout(() => process.exit(1), 45000);
    return;
  }
  if (process.env.GHM_FAIL_AT === String(nth)) { console.error("gh: HTTP 502"); process.exit(1); }
  if (argv[0] === "auth") { console.log("Token scopes: 'project', 'repo'"); return; }
  if (argv[0] !== "api" || argv[1] !== "graphql") { console.error(`gh mock: unexpected call: ${argv.slice(0, 2).join(" ")}`); process.exit(1); }
  let query = "";
  let vars = {};
  let jq = null;
  for (let i = 2; i < argv.length; i++) {
    if (["-f", "-F", "--field", "--raw-field"].includes(argv[i])) {
      const [, k, v] = /^([^=]+)=([\s\S]*)$/.exec(argv[++i]);
      const typed = /^(?:-F|--field)$/.test(argv[i - 1]) && /^(?:-?\d+|true|false|null)$/.test(v);
      if (k === "query") query = v; else vars[k] = typed ? JSON.parse(v) : v;
    } else if (argv[i] === "--jq" || argv[i] === "-q") jq = argv[++i];
    else if (argv[i] === "--input") { const b = JSON.parse(fs.readFileSync(argv[++i] === "-" ? 0 : argv[i], "utf8")); query = b.query; vars = b.variables || {}; }
  }
  const res = execute(query, vars, JSON.parse(fs.readFileSync(process.env.GHM_FIXTURE, "utf8")));
  const body = JSON.stringify(res);
  if (res.errors) { process.stdout.write(body); console.error(`gh: ${res.errors[0].message}`); process.exitCode = 1; return; }
  if (jq === null) { process.stdout.write(body); return; }
  const r = spawnSync("jq", ["-rc", jq], { input: body, encoding: "utf8", windowsHide: true });
  process.stdout.write((r.stdout || "").replace(/\r/g, ""));
  if (r.status !== 0) { console.error(`gh mock: jq: ${r.stderr || r.error}`); process.exitCode = 1; }
}

main(process.argv.slice(2));
