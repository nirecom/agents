"use strict";
// Reads a codex command line recorded by the fake codex (one argument per line) and answers one query.
//   config <key>      the value of one `-c` key; strings print bare, everything else as JSON
//   config-keys       every `-c` key, inline tables flattened, sorted
//   server            command, args and env of the fs MCP server as JSON, for serve.js
//   disabled          every --disable name, sorted
//   reading           the arguments that decide what the reviewer can read, one per line, sorted; the read
//                     record is a new file per run, so it shows as <file>; the review manifest is the
//                     input of the diff reviewers, not a setting, and is left out
//   has <argument>    yes | no
const fs = require("node:fs");

const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

// parseToml — strings, booleans, integers, arrays and inline tables: what `codex -c` values use here.
function parseToml(text) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] || "")) i++; };
  const bad = () => { throw new Error(`not a TOML value at ${i}: ${text}`); };
  const quoted = () => {
    const q = text[i++];
    let out = "";
    while (text[i] !== q) {
      if (i >= text.length) bad();
      if (q === '"' && text[i] === "\\") {
        const c = text[++i];
        const width = { u: 4, U: 8 }[c];
        if (width) { out += String.fromCodePoint(parseInt(text.slice(i + 1, i + 1 + width), 16)); i += width; }
        else if (c in ESCAPES) out += ESCAPES[c];
        else bad();
        i++;
      } else out += text[i++];
    }
    i++;
    return out;
  };
  const list = (close, item) => {
    i++; ws();
    while (text[i] !== close) {
      item(); ws();
      if (text[i] === ",") { i++; ws(); } else if (text[i] !== close) bad();
    }
    i++;
  };
  const key = () => {
    if (text[i] === '"' || text[i] === "'") return quoted();
    const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i));
    if (!m) bad();
    i += m[0].length;
    return m[0];
  };
  const value = () => {
    ws();
    if (text[i] === '"' || text[i] === "'") return quoted();
    if (text[i] === "[") { const a = []; list("]", () => a.push(value())); return a; }
    if (text[i] === "{") {
      const o = {};
      list("}", () => { const k = key(); ws(); if (text[i++] !== "=") bad(); o[k] = value(); });
      return o;
    }
    const m = /^(true|false|-?\d+)/.exec(text.slice(i));
    if (!m) bad();
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  const v = value();
  ws();
  if (i !== text.length) bad();
  return v;
}

function flatten(prefix, value, out) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatten(`${prefix}.${k}`, v, out);
  } else out.set(prefix, value);
}

function parse(file) {
  const argv = fs.readFileSync(file, "utf8").replace(/\n$/, "").split("\n");
  const config = new Map();
  const disabled = [];
  for (let n = 0; n < argv.length; n++) {
    if (argv[n] === "-c" || argv[n] === "--config") {
      const pair = argv[++n];
      const eq = pair.indexOf("=");
      flatten(pair.slice(0, eq).replace(/"/g, ""), parseToml(pair.slice(eq + 1)), config);
    } else if (argv[n] === "--disable") disabled.push(argv[++n]);
  }
  return { argv, config, disabled };
}

// serverOf — how codex would start the fs server; no field is set when the command line names none.
function serverOf({ config }) {
  const get = (k) => config.get(`mcp_servers.fs.${k}`);
  const env = [...config].filter(([k]) => k.startsWith("mcp_servers.fs.env."));
  return {
    command: get("command"), args: get("args"),
    env: Object.fromEntries(env.map(([k, v]) => [k.slice("mcp_servers.fs.env.".length), v])),
  };
}

const show = (v) => (typeof v === "string" ? v : JSON.stringify(v));

function main([file, query, arg]) {
  const { argv, config, disabled } = parse(file);
  if (query === "config") return config.has(arg) ? show(config.get(arg)) : "(absent)";
  if (query === "config-keys") return [...config.keys()].sort().join("\n");
  if (query === "server") return JSON.stringify(serverOf({ config }));
  if (query === "disabled") return [...disabled].sort().join("\n");
  if (query === "has") return argv.includes(arg) ? "yes" : "no";
  if (query === "reading") {
    const flags = argv.filter((a, n) => a.startsWith("--") && argv[n - 1] !== "-c");
    const conf = [...config].filter(([k]) => !k.endsWith(".MCP_FS_REVIEW_MANIFEST"))
      .map(([k, v]) => `${k}=${k.endsWith(".MCP_FS_READ_LOG") ? "<file>" : show(v)}`);
    const sandbox = argv[argv.indexOf("--sandbox") + 1];
    return [...new Set(flags), `sandbox=${sandbox}`, ...disabled.map((d) => `off:${d}`), ...conf].sort().join("\n");
  }
  throw new Error(`unknown query ${query}`);
}

module.exports = { parse, serverOf };
if (require.main === module) process.stdout.write(`${main(process.argv.slice(2))}\n`);
