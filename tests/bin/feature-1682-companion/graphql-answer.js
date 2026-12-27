"use strict";
// A small GraphQL executor for the fake gh of the companion tests: it reads the query as sent (any alias, inline
// numbers or variables, fragments) and answers only the fields asked for. store.issue(n) -> record or null:
//   {title, body, state, labels:[name], comments:[body], parent:{number, repo?}|null, missing?, nodeError?, err?}
// missing -> NOT_FOUND; nodeError "<TYPE>" -> null node + that error; err {field: "<TYPE>"} -> null field + error,
// where err.page2 breaks only a comments page asked for with a cursor. A field GitHub lacks fails the whole query.

const PAGE_MAX = 100;

function tokenize(text) {
  return String(text).replace(/#[^\n]*/g, "").match(/"(?:[^"\\]|\\.)*"|\$?[A-Za-z_]\w*|-?\d+|\.\.\.|[{}()[\]:!=@|]/g) || [];
}

function parse(text) {
  const t = tokenize(text);
  let i = 0;
  const eat = (want) => { if (t[i] !== want) throw new Error(`syntax: expected ${want}, got ${t[i]}`); i++; };
  const value = () => {
    const tok = t[i++];
    if (tok === "[") { const out = []; while (t[i] !== "]") out.push(value()); i++; return (v) => out.map((f) => f(v)); }
    if (tok[0] === "$") return (v) => v[tok.slice(1)];
    if (tok[0] === '"') return () => JSON.parse(tok);
    if (/^-?\d+$/.test(tok)) return () => Number(tok);
    return () => (tok === "true" ? true : tok === "false" ? false : tok === "null" ? null : tok);
  };
  const args = () => {
    const out = {};
    if (t[i] !== "(") return out;
    i++;
    while (t[i] !== ")") { const name = t[i++]; eat(":"); out[name] = value(); }
    i++;
    return out;
  };
  const selection = () => {
    const out = [];
    eat("{");
    while (t[i] !== "}") {
      if (i >= t.length) throw new Error("syntax: unclosed selection");
      if (t[i] === "...") {
        i++;
        if (t[i] === "on") { i += 2; out.push({ inline: selection() }); } else out.push({ spread: t[i++] });
        continue;
      }
      let name = t[i++];
      const alias = name;
      if (t[i] === ":") { i++; name = t[i++]; }
      const a = args();
      out.push({ alias, name, args: a, sel: t[i] === "{" ? selection() : null });
    }
    i++;
    return out;
  };
  const fragments = {};
  let root = null;
  while (i < t.length) {
    if (t[i] === "fragment") { const name = t[i + 1]; i += 4; fragments[name] = selection(); continue; }
    while (t[i] !== "{") { if (i >= t.length) throw new Error("syntax: no selection"); if (t[i] === "(") { while (t[i] !== ")") i++; } i++; }
    root = selection();
  }
  return { root, fragments };
}

// answer(query, variables, store, repoName) -> {data?, errors?, numbers:[issue numbers asked for], paged}.
function answer(query, variables, store, repoName) {
  const errors = [];
  const numbers = [];
  let paged = false;
  const vars = variables || {};
  let doc;
  try { doc = parse(query); } catch (e) { return { errors: [{ message: e.message }], numbers, paged }; }

  const connection = (items, a, node, broken) => {
    const first = a.first;
    if (!Number.isInteger(first) || first < 1 || first > PAGE_MAX) throw new Error("`first` must be 1..100");
    const from = a.after ? Number(String(a.after).replace("cursor-", "")) : 0;
    if (a.after) paged = true;
    if (broken(Boolean(a.after))) return { error: broken(Boolean(a.after)) };
    const page = items.slice(from, from + first);
    const end = from + page.length;
    return {
      nodes: () => page.map(node),
      totalCount: () => items.length,
      pageInfo: () => ({ hasNextPage: () => end < items.length, endCursor: () => (page.length > 0 ? `cursor-${end}` : null) }),
    };
  };
  const issueNode = (n, rec) => {
    const err = rec.err || {};
    const plain = (name, v) => () => (err[name] ? { error: err[name] } : v);
    return {
      id: () => `I_${n}`,
      number: () => n,
      title: plain("title", rec.title || ""),
      body: plain("body", rec.body || ""),
      state: plain("state", rec.state || "OPEN"),
      repository: () => ({ nameWithOwner: () => repoName }),
      parent: plain("parent", rec.parent ? { number: () => rec.parent.number, repository: () => ({ nameWithOwner: () => rec.parent.repo || repoName }) } : null),
      labels: (a) => connection(rec.labels || [], a, (name) => ({ name: () => name }), () => err.labels),
      comments: (a) => connection(rec.comments || [], a, (body) => ({ body: () => body }), (next) => (next ? err.page2 || err.comments : err.comments)),
    };
  };
  const issueAt = (n) => {
    numbers.push(n);
    const rec = store.issue(n);
    if (!rec || rec.missing) return { error: "NOT_FOUND" };
    if (rec.nodeError) return { error: rec.nodeError };
    return issueNode(n, rec);
  };
  const queryRoot = {
    repository: (a) => (`${a.owner}/${a.name}`.toLowerCase() === repoName.toLowerCase() ? { nameWithOwner: () => repoName, issue: (b) => issueAt(b.number) } : { error: "NOT_FOUND" }),
    node: (a) => issueAt(Number(String(a.id).replace("I_", ""))),
  };
  const fill = (obj, sel, at, out) => {
    for (const f of sel) {
      if (f.inline || f.spread) { fill(obj, f.inline || doc.fragments[f.spread], at, out); continue; }
      if (f.name === "__typename") { out[f.alias] = "Issue"; continue; }
      if (typeof obj[f.name] !== "function") throw new Error(`Field '${f.name}' doesn't exist`);
      const a = Object.fromEntries(Object.entries(f.args).map(([k, get]) => [k, get(vars)]));
      out[f.alias] = shape(obj[f.name](a), f, at.concat(f.alias));
    }
    return out;
  };
  const shape = (v, f, at) => {
    if (v && typeof v.error === "string") { errors.push({ type: v.error, path: at, message: "fake unreadable field" }); return null; }
    if (Array.isArray(v)) return v.map((x, i) => shape(x, f, at.concat(i)));
    if (v === null || typeof v !== "object") return v;
    if (!f.sel) throw new Error(`Field '${f.name}' must have selections`);
    return fill(v, f.sel, at, {});
  };
  try {
    const data = fill(queryRoot, doc.root, [], {});
    return errors.length > 0 ? { data, errors, numbers, paged } : { data, numbers, paged };
  } catch (e) {
    return { errors: [{ message: e.message }], numbers, paged };
  }
}

module.exports = { answer };
