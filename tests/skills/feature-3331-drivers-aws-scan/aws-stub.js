"use strict";
// The `aws` of tests/skills/feature-3331-drivers-aws-scan.js (#3331): node aws-stub.js <spec file> <log file> <aws args...>,
// or answer(spec file, log file, args) in the same process. Logs each call, opens no network and reads no AWS file.
// spec: { all?: failure, answers: { "<service> <operation>": answer } }. An answer is the full JSON of the operation, or
//   { $error: {code, message} } / { $raw: text }           a failure in the real CLI's form
//   { $by: flag, $map: {value: answer} }                   one answer per resource
//   { $by: flag, $list: key, $max: n, $map }               an operation that takes several resources, at most n
//   { $page: answer, $limited: answer }                    the answer with --no-paginate, and the one without it
// A read operation with no answer gives {}; an unsupported option value is logged as `unsupported` and fails.
const fs = require("node:fs");

const NO_VALUE = new Set(["--no-paginate", "--no-cli-pager", "--version", "--debug", "--no-cli-auto-prompt"]);
const LISTS = new Set(["--services", "--filters", "--group-by"]); // for any other flag the next word may be the service

function parse(args) {
  const words = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) { words.push(args[i]); continue; }
    const [flag, ...eq] = args[i].split("=");
    const values = eq.length ? [eq.join("=")] : [];
    if (!eq.length && !NO_VALUE.has(flag) && i + 1 < args.length) {
      values.push(args[++i]);
      while (LISTS.has(flag) && i + 1 < args.length && !args[i + 1].startsWith("--")) values.push(args[++i]);
    }
    flags[flag] = values;
  }
  return { key: words.slice(0, 2).join(" "), words, flags, args };
}

// query(expr, data): the JMESPath subset a scan needs: a.b, a[], a[*], a[?b==`v`], {k: path}, length(...).
function query(expr, data) {
  const len = /^length\((.*)\)$/.exec(expr);
  if (len) return query(len[1], data).length;
  let cur = data;
  let many = false;
  let rest = expr;
  const each = (f) => { cur = many ? cur.map(f).filter((v) => v !== null && v !== undefined) : f(cur); };
  while (rest) {
    let m;
    if ((m = /^\.?([A-Za-z_]\w*)/.exec(rest))) each((v) => v?.[m[1]] ?? null);
    else if ((m = /^\[\*?\]/.exec(rest))) { cur = many ? cur.flat() : cur || []; many = true; }
    else if ((m = /^\[\?([\w.]+)\s*==\s*[`'"]+([^`'"]*)[`'"]+\]/.exec(rest))) {
      cur = (many ? cur.flat() : cur || []).filter((v) => String(query(m[1], v)) === m[2]);
      many = true;
    } else if ((m = /^\.?\{([^{}]*)\}/.exec(rest))) {
      const pairs = m[1].split(",").map((p) => p.split(":").map((s) => s.trim()));
      each((v) => Object.fromEntries(pairs.map(([k, p]) => [k, query(p, v)])));
    } else throw new Error(`--query ${expr}`);
    rest = rest.slice(m[0].length);
  }
  return cur;
}

const names = (v) => [v, v.split("/").pop(), v.split(",")[0]]; // an ARN, a name, or Start=...,End=...
function resolve(answers, call) {
  const found = answers[call.key];
  if (found && found.$page) return call.flags["--no-paginate"] ? found.$page : found.$limited;
  if (!found || !found.$by) return found || {};
  const values = call.flags[found.$by] || [];
  if (found.$max && values.length > found.$max) return { $error: { code: "InvalidParameterException", message: `more than ${found.$max} given` } };
  const picked = values.map((v) => names(v).map((n) => found.$map[n]).find(Boolean));
  if (!picked.length || picked.includes(undefined)) return { $error: { code: "ResourceNotFoundException", message: `no such ${found.$by}: ${values}` } };
  return found.$list ? { [found.$list]: picked } : picked[0];
}

// shape(result, call): the options that change what the CLI prints; throws on a value this stub does not know.
function shape(result, call) {
  const { "--filters": filters, "--output": output, "--query": expr } = call.flags;
  if (output && output[0] !== "json") throw new Error(`--output ${output[0]}`);
  let shaped = result;
  if (filters) {
    if (call.key !== "ec2 describe-security-groups" || filters.join() !== "Name=ip-permission.cidr,Values=0.0.0.0/0") throw new Error(`--filters ${filters}`);
    shaped = { SecurityGroups: result.SecurityGroups.filter((g) => g.IpPermissions.some((p) => p.IpRanges.some((r) => r.CidrIp === "0.0.0.0/0"))) };
  }
  const lb = call.flags["--load-balancer-arn"];
  if (lb && call.key === "elbv2 describe-target-groups") shaped = { TargetGroups: result.TargetGroups.filter((g) => g.LoadBalancerArns.includes(lb[0])) };
  if (call.key === "apigateway get-resources" && (call.flags["--embed"] || [])[0] !== "methods") {
    shaped = { items: result.items.map((i) => ({ ...i, resourceMethods: Object.fromEntries(Object.keys(i.resourceMethods).map((m) => [m, {}])) })) };
  }
  return expr ? query(expr[0], shaped) : shaped;
}

// answer(specFile, logFile, args) -> { code, out, err }
function answer(specFile, logFile, args) {
  const call = parse(args);
  const done = (code, text, extra) => {
    fs.appendFileSync(logFile, `${JSON.stringify({ ...call, ...extra })}\n`);
    return { code, out: code ? "" : text, err: code ? text : "" };
  };
  if (call.flags["--version"]) return done(0, "aws-cli/2.0.0 (stub)\n");
  const spec = JSON.parse(fs.readFileSync(specFile, "utf8"));
  const result = spec.all || resolve(spec.answers, call);
  if (result.$raw) return done(253, `\n${result.$raw}\n`);
  if (result.$error) {
    const operation = String(call.words[1]).replace(/(^|-)(\w)/g, (_, dash, c) => c.toUpperCase());
    return done(254, `\nAn error occurred (${result.$error.code}) when calling the ${operation} operation: ${result.$error.message}\n`);
  }
  try {
    return done(0, `${JSON.stringify(shape(result, call), null, 4)}\n`);
  } catch (e) {
    return done(252, `aws stub: unsupported ${e.message}\n`, { unsupported: e.message });
  }
}

if (require.main === module) {
  const [specFile, logFile, ...args] = process.argv.slice(2);
  const r = answer(specFile, logFile, args);
  fs.writeSync(r.code ? 2 : 1, r.out + r.err);
  process.exitCode = r.code;
}
module.exports = { answer };
