"use strict";
// A small GraphQL reader for the fake GitHub: parses a query (aliases, arguments, variables, inline
// and named fragments) and evaluates it over plain objects whose function-valued fields take the
// arguments. NOT_FOUND from a field function becomes a null value plus a GitHub-shaped error. An
// unknown field throws, so a query the fixture cannot answer never reads as "no data".

const NOT_FOUND = Symbol("NOT_FOUND");
const TOKEN_RE = /#[^\n]*|"(?:\\.|[^"\\])*"|\.\.\.|[A-Za-z_]\w*|-?\d+(?:\.\d+)?|[{}()[\]:$!=@|]/g;

function parse(source) {
  const toks = (String(source).match(TOKEN_RE) || []).filter((t) => t[0] !== "#");
  const fragments = new Map();
  let operation = null;
  let i = 0;
  const take = (want) => {
    const t = toks[i++];
    if (t === undefined) throw new Error("graphql: unexpected end of the query");
    if (want !== undefined && t !== want) throw new Error(`graphql: want ${want}, got ${t}`);
    return t;
  };

  function value() {
    const t = take();
    if (t === "$") return { variable: take() };
    if (t === "[") {
      const list = [];
      while (toks[i] !== "]") list.push(value());
      take("]");
      return { list };
    }
    if (t === "{") {
      const object = {};
      while (toks[i] !== "}") { const k = take(); take(":"); object[k] = value(); }
      take("}");
      return { object };
    }
    if (t[0] === '"') return { literal: JSON.parse(t) };
    if (/^-?\d/.test(t)) return { literal: Number(t) };
    return { literal: { true: true, false: false, null: null }[t] === undefined ? t : { true: true, false: false, null: null }[t] };
  }

  function selection() {
    const out = [];
    take("{");
    while (toks[i] !== "}") {
      if (toks[i] === "...") {
        take();
        if (toks[i] === "on") { take(); const type = take(); out.push({ type, sel: selection() }); }
        else if (toks[i] === "{") out.push({ type: null, sel: selection() });
        else out.push({ spread: take() });
        continue;
      }
      let name = take();
      const alias = name;
      if (toks[i] === ":") { take(); name = take(); }
      const args = {};
      if (toks[i] === "(") {
        take();
        while (toks[i] !== ")") { const k = take(); take(":"); args[k] = value(); }
        take(")");
      }
      out.push({ alias, name, args, sel: toks[i] === "{" ? selection() : null });
    }
    take("}");
    return out;
  }

  while (i < toks.length) {
    if (toks[i] === "fragment") {
      take();
      const name = take();
      take("on");
      const type = take();
      fragments.set(name, { type, sel: selection() });
      continue;
    }
    const kind = toks[i] === "{" ? "query" : take();
    while (toks[i] !== "{" && i < toks.length) {
      if (toks[i] === "(") while (take() !== ")") { /* variable definitions */ }
      else take();
    }
    operation = { kind, sel: selection() };
  }
  if (!operation) throw new Error("graphql: no operation");
  return { operation, fragments };
}

const resolveArg = (v, vars) => {
  if ("variable" in v) return vars[v.variable];
  if ("list" in v) return v.list.map((x) => resolveArg(x, vars));
  if ("object" in v) return Object.fromEntries(Object.entries(v.object).map(([k, x]) => [k, resolveArg(x, vars)]));
  return v.literal;
};

// execute(source, variables, root) -> {kind, body: {data, errors?}}
function execute(source, vars, root) {
  const { operation, fragments } = parse(source);
  const errors = [];

  function read(obj, sel, at) {
    if (obj === null || obj === undefined) return null;
    if (Array.isArray(obj)) return obj.map((o, k) => read(o, sel, at.concat(k)));
    if (!sel) return obj;
    const out = {};
    for (const f of sel) {
      if (f.sel && f.alias === undefined) {
        if (f.type === null || f.type === obj.__typename) Object.assign(out, read(obj, f.sel, at));
        continue;
      }
      if (f.spread) {
        const frag = fragments.get(f.spread);
        if (frag.type === obj.__typename) Object.assign(out, read(obj, frag.sel, at));
        continue;
      }
      if (!(f.name in obj)) throw new Error(`graphql: the fixture has no field ${obj.__typename || "?"}.${f.name}`);
      const args = Object.fromEntries(Object.entries(f.args).map(([k, v]) => [k, resolveArg(v, vars)]));
      const here = at.concat(f.alias);
      const got = typeof obj[f.name] === "function" ? obj[f.name](args) : obj[f.name];
      if (got === NOT_FOUND) {
        errors.push({ type: "NOT_FOUND", path: here, message: `Could not resolve ${f.name} ${JSON.stringify(args)}` });
        out[f.alias] = null;
      } else {
        out[f.alias] = read(got, f.sel, here);
      }
    }
    return out;
  }

  if (operation.kind === "mutation") return { kind: "mutation", body: { data: {} } };
  const data = read(root, operation.sel, []);
  return { kind: operation.kind, body: errors.length ? { data, errors } : { data } };
}

// connection(list) -> a field function that honours first / last / after.
const connection = (list) => (args) => {
  const start = args.after ? Number(args.after) : 0;
  let end = Number.isInteger(args.first) ? Math.min(start + args.first, list.length) : list.length;
  let from = start;
  if (Number.isInteger(args.last)) { from = Math.max(0, list.length - args.last); end = list.length; }
  const nodes = list.slice(from, end);
  return {
    totalCount: list.length,
    nodes,
    edges: nodes.map((node) => ({ node })),
    pageInfo: { hasNextPage: end < list.length, endCursor: String(end), hasPreviousPage: from > 0, startCursor: String(from) },
  };
};

module.exports = { execute, connection, NOT_FOUND };
