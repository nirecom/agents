#!/usr/bin/env node
// Lightweight .env loader for Claude Code hooks. Reads $AGENTS_MAIN_ROOT/.env
// (or a given path) into a KEY→value map, and optionally into process.env where
// a non-empty process.env value always wins.
// Grammar: KEY=VALUE per line; `#` and blank lines skipped; optional single or
// double quotes, which may span lines (see parseEnv); no interpolation.
// OS-conditional `#@if <os>` / `#@endif` blocks are filtered by platform and the
// marker lines are always stripped.
// Fail-safe: a missing or unreadable file is a silent no-op.

const fs = require("fs");
const path = require("path");
const { scriptCheckoutRootCandidates, normDir } = require("./script-checkout-root");
const localEnv = require("./local-env");

// Values loadEnv / the local overlay put into process.env, so resolveConfigVar can tell an
// earlier call's injection apart from a real caller export.
const _injected = new Map();

// --- Pristine isolation-env snapshot -------------------------------------
// Captured at module load time, BEFORE loadDefaultEnv() injects any .env
// values into process.env. Consumers (supervisor-emit.js) need to know what
// the CALLER's environment declared, not the post-injection view — a test that
// pins only WORKFLOW_STATE_DIR must remain distinguishable from a session
// where both vars arrived from .env.
const ISOLATION_ENV_KEYS = ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR"];

function normalizeIsolationValue(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : raw;
}

const _pristineIsolationEnv = Object.freeze(
  ISOLATION_ENV_KEYS.reduce((acc, key) => {
    acc[key] = normalizeIsolationValue(process.env[key]);
    return acc;
  }, {})
);

// getPristineIsolationEnv returns the frozen module-load-time snapshot of the
// two plans-dir isolation variables. undefined / empty / whitespace-only → null.
function getPristineIsolationEnv() {
  return _pristineIsolationEnv;
}

// filterOsBlocks strips lines inside #@if <token> / #@endif blocks that do not
// match the current platform, and removes all marker lines from the output.
// Future extension: update activeTokens resolver below to add a repo-axis token.
function filterOsBlocks(text, platform) {
  const activeTokens = platform === "win32" ? new Set(["windows"]) : new Set(["posix"]);
  const lines = text.split(/\r?\n/);
  const out = [];
  let suppressing = false;
  let depth = 0;
  let suppressDepth = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("#@if ")) {
      const token = trimmed.slice(5).trim();
      depth++;
      if (!suppressing && !activeTokens.has(token)) {
        suppressing = true;
        suppressDepth = depth;
      }
      // Drop the marker line — never push to output.
    } else if (trimmed === "#@endif") {
      if (depth > 0) {
        if (suppressing && depth === suppressDepth) {
          suppressing = false;
        }
        depth--;
      }
      // Drop the marker line — never push to output.
    } else if (trimmed.startsWith("#@")) {
      // Unknown marker — drop silently for forward-compat.
    } else {
      if (!suppressing) {
        out.push(rawLine);
      }
    }
  }

  return out.join("\n");
}

// findClosingQuote returns the index of the terminating quote in `text`, or -1.
// A backslash escapes the next character inside a double-quoted value only.
function findClosingQuote(text, quote) {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === '"' && ch === "\\") {
      i++;
      continue;
    }
    if (ch === quote) return i;
  }
  return -1;
}

// unescapeDoubleQuoted expands \n, \t, \\ and \" inside a double-quoted value.
// An unrecognized sequence keeps its backslash verbatim.
function unescapeDoubleQuoted(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "\\" || i === text.length - 1) {
      out += text[i];
      continue;
    }
    const next = text[i + 1];
    if (next === "n") out += "\n";
    else if (next === "t") out += "\t";
    else if (next === "\\") out += "\\";
    else if (next === '"') out += '"';
    else out += "\\" + next;
    i++;
  }
  return out;
}

const KEY_LINE_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;
const UNTERMINATED = "unterminated quote";

// parseEnv parses already-OS-filtered .env text into a plain KEY→value map.
// Never touches process.env; each key an unterminated quote discards is named on stderr.
function parseEnv(content) {
  const { map, errors } = parseEnvReport(content);
  for (const e of errors) {
    // Name the KEY only — the value it guarded is exactly what must not leak.
    // Unconditional: an unterminated quote can silently absorb every line down to
    // the next stray quote character in the file, so this must not require an
    // opt-in debug flag to be visible.
    if (e.reason === UNTERMINATED) process.stderr.write(`load-env: ${e.key} discarded — unterminated quote\n`);
  }
  return map;
}

// parseEnvReport(content) -> {map, errors: [{key, reason}]}: parseEnv's map, plus each key whose line did not reach the
// map as written. Pure. SSOT for the KEY=VALUE grammar.
// A quoted value runs to its matching closing quote, so every line it covers is data — a `#` or a second `KEY=` inside
// it is content, reported as an error of that KEY. A newline directly before the closing quote is dropped. An
// unterminated quote discards its key and the lines after it; keys parsed before it survive.
function parseEnvReport(content) {
  const map = {};
  const errors = [];
  const lines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) {
      const named = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)/);
      if (named) errors.push({ key: named[1], reason: "not a KEY=VALUE line" });
      continue;
    }
    const key = m[1];
    const rawValue = m[2];

    const quote = rawValue.startsWith('"') || rawValue.startsWith("'") ? rawValue[0] : "";
    if (!quote) {
      map[key] = rawValue;
      continue;
    }

    let buf = rawValue.slice(1);
    let close = findClosingQuote(buf, quote);
    while (close < 0 && idx + 1 < lines.length) {
      idx++;
      buf += "\n" + lines[idx];
      close = findClosingQuote(buf, quote);
      const swallowed = lines[idx].match(KEY_LINE_RE);
      if (swallowed) errors.push({ key: swallowed[1], reason: `inside the quoted value of ${key}` });
    }
    if (close < 0) {
      errors.push({ key, reason: UNTERMINATED });
      continue;
    }
    let val = buf.slice(0, close);
    if (val.endsWith("\n")) val = val.slice(0, -1);
    map[key] = quote === '"' ? unescapeDoubleQuoted(val) : val;
  }
  return { map, errors };
}

// openBlockErrors(text) -> an error for each key line after an `#@if` that no `#@endif` closes, on any platform.
function openBlockErrors(text) {
  const lines = text.split(/\r?\n/);
  const open = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith("#@if ")) open.push(i);
    else if (t === "#@endif") open.pop();
  });
  if (open.length === 0) return [];
  return lines.slice(open[0]).map((l) => l.match(KEY_LINE_RE)).filter(Boolean)
    .map((m) => ({ key: m[1], reason: "inside an unclosed #@if block" }));
}

// readEnvFile reads a .env file into a map WITHOUT mutating process.env.
// Returns null when the file is missing or unreadable (same fail-safe as loadEnv).
// Use this — not process.env — for any decision that must not be forgeable by an
// inline `VAR=x node bin/...` prefix in a model-issued Bash command.
function readEnvFile(envPath) {
  if (!envPath) return null;
  let content;
  try {
    content = fs.readFileSync(envPath, "utf8");
  } catch {
    return null; // missing or unreadable — silent no-op
  }
  return parseEnv(filterOsBlocks(content, process.platform));
}

// defaultEnvFilePathCandidates — the config .env candidates in read order:
// a trimmed, normalized AGENTS_MAIN_ROOT/.env alone when it is set, else the
// module-relative checkout, then the realpath-resolved one (e.g. ~/.claude/hooks/lib -> real repo).
function defaultEnvFilePathCandidates() {
  const agentsMainRoot = normDir(process.env.AGENTS_MAIN_ROOT);
  if (agentsMainRoot) return [path.join(agentsMainRoot, ".env")];
  return scriptCheckoutRootCandidates().map((c) => path.join(c.dir, ".env"));
}

// defaultEnvFilePath — the one config .env readDefaultEnvFile reads (and plan-sync-init
// writes): the first existing candidate, else the first candidate.
function defaultEnvFilePath() {
  const candidates = defaultEnvFilePathCandidates();
  const hit = candidates.find((p) => {
    try { return fs.statSync(p).isFile(); } catch (_) { return false; }
  });
  return hit || candidates[0];
}

// readDefaultEnvFile resolves the config .env the same way loadDefaultEnv does,
// but returns its parsed contents instead of injecting them into process.env.
// Global-only door (DD-6): the project-local overlay is deliberately invisible
// here. Returns {} when no .env can be found ("absent" reads as "unset").
function readDefaultEnvFile() {
  const file = defaultEnvFilePath();
  return (file && readEnvFile(file)) || {};
}

// readDefaultEnvReport() -> {map, errors: [{key, reason}], unreadable, file}: the same .env as readDefaultEnvFile, for a
// caller that refuses what it cannot read. No file is an empty map; any other read error sets unreadable.
function readDefaultEnvReport() {
  const file = defaultEnvFilePath();
  let text = "";
  try {
    if (file) text = fs.readFileSync(file, "utf8");
  } catch (e) {
    return { map: {}, errors: [], unreadable: !(e && e.code === "ENOENT"), file };
  }
  const { map, errors } = parseEnvReport(filterOsBlocks(text, process.platform));
  return { map, errors: [...errors, ...openBlockErrors(text)], unreadable: false, file };
}

// resolveLocalLayer returns {globalMap, localMap} for a project root.
// localMap is null whenever no project root resolves or the file is unreadable.
function resolveLocalLayer(projectRoot) {
  const globalMap = readDefaultEnvFile();
  const root = localEnv.resolveProjectRoot(projectRoot || null, process.cwd());
  if (!root) return { globalMap, localMap: null };
  return { globalMap, localMap: readEnvFile(localEnv.localEnvPathFor(root)) };
}

// readEffectiveEnvFile returns the global map with the project-local overlay
// applied. Never reads process.env for a config value.
function readEffectiveEnvFile(projectRoot) {
  const { globalMap, localMap } = resolveLocalLayer(projectRoot);
  if (!localMap) return Object.assign({}, globalMap);
  return localEnv.overlay(globalMap, localMap).map;
}

function loadEnv(envPath) {
  if (!envPath) return false;
  let content;
  try {
    content = fs.readFileSync(envPath, "utf8");
  } catch {
    return false; // missing or unreadable — silent no-op
  }
  content = filterOsBlocks(content, process.platform);
  const parsed = parseEnv(content);
  for (const key of Object.keys(parsed)) {
    const val = parsed[key];
    // Non-empty process.env wins (explicit shell/test export takes precedence).
    // Empty-string values are treated as "not set" — Windows propagates VAR=""
    // into child processes even when the parent shell shows it as unset.
    // Log key NAME only (not value) when shadowing — prevents secret leakage.
    if (process.env[key]) {
      if (process.env.AGENTS_HOOK_DEBUG === "1") {
        process.stderr.write(`load-env: ${key} shadowed by process.env (process.env wins)\n`);
      }
    } else {
      process.env[key] = val;
      _injected.set(key, val);
    }
  }
  return true;
}

// applyLocalOverlayToProcessEnv injects non-blocklisted local values on top of
// the already-injected global layer. `before` is the pre-injection process.env
// snapshot, so a value the caller actually exported still outranks both layers.
// The lookup is case-insensitive: Windows environment variables are, so a
// caller's real ENFORCE_WORKTREE export must not be missed by a differently
// cased key on the plain-object `before` snapshot.
function applyLocalOverlayToProcessEnv(before) {
  const { localMap } = resolveLocalLayer(null);
  if (!localMap) return;
  const beforeUpperTruthy = new Set(
    Object.keys(before)
      .filter((k) => before[k])
      .map((k) => k.toUpperCase())
  );
  for (const key of Object.keys(localMap)) {
    if (localEnv.isBlocklisted(key)) continue;
    if (beforeUpperTruthy.has(key.toUpperCase())) continue;
    process.env[key] = localMap[key];
    _injected.set(key, localMap[key]);
  }
}

// loadDefaultEnv injects the effective config into process.env.
// Fallback enumeration is shared with hooks/lib/script-checkout-root.js. The
// SELECTION POLICY is not (CPR-SC): an explicit AGENTS_MAIN_ROOT is the sole
// settings source and never falls through, or a child pointed at a fixture
// settings directory would get this checkout's .env injected.
// Pinned by tests/hooks/fix-389-load-env-default-fallback T389-7.
function loadDefaultEnv() {
  const before = Object.assign({}, process.env);
  const loaded = loadDefaultEnvGlobal();
  applyLocalOverlayToProcessEnv(before);
  return loaded;
}

function loadDefaultEnvGlobal() {
  // (a) Honor AGENTS_MAIN_ROOT if set
  const agentsMainRoot = normDir(process.env.AGENTS_MAIN_ROOT);
  if (agentsMainRoot) {
    return loadEnv(path.join(agentsMainRoot, ".env"));
  }
  // (b) module-relative, then (c) realpath-resolved
  for (const c of scriptCheckoutRootCandidates()) {
    if (loadEnv(path.join(c.dir, ".env"))) return true;
  }
  if (process.env.AGENTS_HOOK_DEBUG === "1") {
    process.stderr.write("[load-env] loadDefaultEnv: .env not found via AGENTS_MAIN_ROOT, __dirname, or realpathSync\n");
  }
  return false;
}

// resolveConfigVar is the value-resolution rule bin/get-config-var exposes:
// a non-empty caller export wins, then the effective .env (repoRoot overlay when
// given, else the injected process.env), then defaultValue, then "".
// The export is captured BEFORE loading so a .env value is never mistaken for it.
// source names the winning layer: "export", "env-file" (.env or overlay) or "default".
function resolveConfigVar(name, defaultValue, opts) {
  const current = process.env[name];
  const exported = _injected.has(name) && _injected.get(name) === current ? undefined : current;
  let loadFailed = false;
  try {
    loadDefaultEnv();
  } catch (_) {
    loadFailed = true;
  }
  const repoRoot = opts && opts.repoRoot;
  if (exported && exported.length) return { value: exported, loadFailed, source: "export" };
  const v = repoRoot ? readEffectiveEnvFile(repoRoot)[name] : process.env[name];
  if (v && v.length) return { value: v, loadFailed, source: "env-file" };
  return { value: defaultValue || "", loadFailed, source: "default" };
}

// Module-load snapshot of the whole caller environment, taken before any loadDefaultEnv()
// injection, so a reader can tell a real export from an injected .env / .env.local value.
const _pristineProcessEnv = Object.freeze(Object.assign({}, process.env));

function getPristineProcessEnv() {
  return _pristineProcessEnv;
}

module.exports = {
  loadEnv,
  loadDefaultEnv,
  resolveConfigVar,
  filterOsBlocks,
  parseEnv,
  parseEnvReport,
  readEnvFile,
  readDefaultEnvFile,
  readDefaultEnvReport,
  defaultEnvFilePath,
  resolveLocalLayer,
  readEffectiveEnvFile,
  getPristineIsolationEnv,
  getPristineProcessEnv,
};
