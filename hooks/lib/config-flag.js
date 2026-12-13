"use strict";
// Single owner of how a config flag is classified: the five kinds behind
// bin/get-config-var --is-off and the OFF/ON/ERROR mapping behind bin/confirm-off.
// Node callers require it and resolve in-process (never starts a subprocess);
// the two bash scripts reach runCli through one node hop. Exit codes stay with
// the shell side. Value resolution itself stays with load-env's resolveConfigVar.
// classifyConfigFlag puts process.env back exactly as it found it on every path,
// so a .env value it loads never leaks into the caller's later children (#2681).
// load-env's own stderr (key names only, never values) passes through unchanged.
// Named exception (#2726/#2729): the plan step CONFIRM keys are read from the global config
// file only — an export, an inline env prefix or a project .env.local never decides them.

const KINDS = ["off", "on", "unset", "unrecognized", "failed"];

// isPlanStepConfirmKey(name) -> true only for a plan-step-table confirmFlag (allowlist).
function isPlanStepConfirmKey(name) {
  const { PLAN_STEP_TABLE } = require("../workflow-state/plan-step-table");
  return Object.values(PLAN_STEP_TABLE).some((row) => row.confirmFlag === name);
}

function restoreEnv(before) {
  try {
    for (const k of Object.keys(process.env)) {
      if (!Object.prototype.hasOwnProperty.call(before, k)) delete process.env[k];
    }
    for (const k of Object.keys(before)) {
      if (process.env[k] !== before[k]) process.env[k] = before[k];
    }
  } catch (_e) {
    // A failed restore must not change the answer.
  }
}

// Trailing newlines are dropped (as shell command substitution does); ASCII-only lowercase.
function kindOfValue(value) {
  const v = value.replace(/\n+$/, "");
  if (v === "") return "unset";
  const lower = v.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (lower === "off") return "off";
  if (lower === "on") return "on";
  return "unrecognized";
}

function classifyFromConfigFile(name, dflt) {
  try {
    const raw = require("./load-env").readDefaultEnvFile()[name];
    const fromFile = raw != null && String(raw) !== "";
    const value = fromFile ? String(raw) : dflt;
    return { kind: kindOfValue(value), value, cause: null, source: fromFile ? "env-file" : "default" };
  } catch (_e) {
    return { kind: "failed", value: dflt, cause: "exception", source: null };
  }
}

// -> { kind, value, cause, source }; cause is null, "load-failed" or "exception";
// source is "export", "env-file", "default", or null when resolution failed.
function classifyConfigFlag(name, defaultValue, opts) {
  const dflt = defaultValue || "";
  if (isPlanStepConfirmKey(name)) return classifyFromConfigFile(name, dflt);
  const before = Object.assign({}, process.env);
  const exported = process.env[name];
  const fallback = exported && exported.length ? exported : dflt;
  try {
    const r = require("./load-env").resolveConfigVar(name, dflt, { repoRoot: (opts && opts.repoRoot) || "" });
    const value = String(r.value == null ? "" : r.value);
    if (r.loadFailed === true) return { kind: "failed", value, cause: "load-failed", source: null };
    return { kind: kindOfValue(value), value, cause: null, source: r.source || null };
  } catch (_e) {
    return { kind: "failed", value: fallback, cause: "exception", source: null };
  } finally {
    restoreEnv(before);
  }
}

// Config block value encoding (#2508): every UTF-8 byte outside [A-Za-z0-9._~-] becomes %XX
// (upper case), so a value can never carry a space, quote, separator or newline into a line.
const UNRESERVED = /[A-Za-z0-9._~-]/;
function encodeValue(value) {
  let out = "";
  for (const byte of Buffer.from(String(value == null ? "" : value), "utf8")) {
    const c = String.fromCharCode(byte);
    out += byte < 0x80 && UNRESERVED.test(c) ? c : "%" + byte.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

function decodeValue(enc) {
  const s = String(enc == null ? "" : enc);
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "%" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(s[i], "utf8"));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

const SPEC_RE = /^([A-Za-z_][A-Za-z0-9_]*)(?:=((?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})*))?$/;

// parseConfigSpecs("NAME NAME=<enc> ..." | [spec, ...]) -> [{ name, defaultValue }]; throws on a bad spec.
function parseConfigSpecs(specs) {
  const list = Array.isArray(specs) ? specs.map(String) : String(specs == null ? "" : specs).split(/\s+/).filter(Boolean);
  if (list.length === 0) throw new Error("config spec list is empty");
  return list.map((spec) => {
    const m = SPEC_RE.exec(spec);
    if (!m) throw new Error("invalid config spec: " + JSON.stringify(spec));
    return { name: m[1], defaultValue: m[2] === undefined ? "" : decodeValue(m[2]) };
  });
}

// formatConfigBlock(parsedSpecs, { repoRoot, onResolved }) -> the block text, newline-terminated.
function formatConfigBlock(specs, opts) {
  const o = opts || {};
  const lines = ["@@config-block v1 begin"];
  for (const s of specs) {
    const r = classifyConfigFlag(s.name, s.defaultValue, { repoRoot: o.repoRoot || "" });
    if (typeof o.onResolved === "function") o.onResolved(s.name, r);
    lines.push("var " + s.name + " " + r.kind + " =" + encodeValue(r.value));
  }
  lines.push("@@config-block v1 end " + specs.length);
  return lines.join("\n") + "\n";
}

function warnProvenance(enabled, name, r) {
  if (!enabled) return;
  try {
    require("./config-provenance").provenanceWarning(name, r.source);
  } catch (_e) {
    // The warning is advisory; it never changes the answer.
  }
}

function verdictOfKind(kind) {
  if (kind === "off") return "OFF";
  if (kind === "on" || kind === "unset" || kind === "unrecognized") return "ON";
  return "ERROR";
}

// Writes one token to stdout, no newline: value -> the resolved value;
// kind -> <kind> or "failed <cause>"; verdict -> OFF | ON | "ERROR <cause>";
// block -> the config block for the spec list in a.name (exit code 64 on a bad spec).
// value / kind / block warn on stderr per #2361 unless a.provenance === false; verdict never does.
function runCli(args) {
  const a = args || {};
  const provenance = a.provenance !== false;
  if (a.mode === "block") {
    let specs;
    try {
      specs = parseConfigSpecs(a.name);
    } catch (e) {
      process.stderr.write("get-config-var: " + e.message + "\n");
      process.exitCode = 64;
      return;
    }
    process.stdout.write(formatConfigBlock(specs, {
      repoRoot: a.repoRoot,
      onResolved: (name, r) => warnProvenance(provenance, name, r),
    }));
    return;
  }
  const r = classifyConfigFlag(a.name, a.defaultValue, { repoRoot: a.repoRoot });
  if (a.mode !== "verdict") warnProvenance(provenance, a.name, r);
  if (a.mode === "kind") {
    if (r.kind === "unrecognized") {
      process.stderr.write("get-config-var: unrecognized value for " + a.name +
        " (value withheld; caller-dependent: exit 3 — see usage header for ON vs OFF handling)\n");
    }
    process.stdout.write(r.kind === "failed" ? "failed " + r.cause : r.kind);
    return;
  }
  if (a.mode === "verdict") {
    if (r.kind === "unrecognized") {
      process.stderr.write("confirm-off: unrecognized value for " + a.name + " (value withheld; treated as ON)\n");
    }
    const verdict = verdictOfKind(r.kind);
    process.stdout.write(verdict === "ERROR" ? "ERROR " + r.cause : verdict);
    return;
  }
  process.stdout.write(r.value);
}

module.exports = {
  KINDS, kindOfValue, isPlanStepConfirmKey, classifyConfigFlag, verdictOfKind, runCli,
  encodeValue, decodeValue, parseConfigSpecs, formatConfigBlock,
};
