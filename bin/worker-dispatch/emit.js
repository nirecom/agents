"use strict";
// bin/worker-dispatch/emit.js
// THE ONLY dispatcher module that writes to stdout (feature-1643 source scan).
// Worker stdout re-enters a transcript, so a `<<WORKFLOW` sequence would read as a
// real sentinel: lines are sanitized, checked with isStrictSentinel(), and the
// whole rendered string is re-scanned; a hit discards it for a fixed literal.
// Sanitizers live in hooks/lib/output-sanitize.js (CPR-SSOT) and are re-exported.
const { isStrictSentinel } = require("../../hooks/lib/sentinel-patterns");
const {
  collapseControl,
  redactSentinels,
  sanitizeLine,
  MAX_LINE,
} = require("../../hooks/lib/output-sanitize");
const {
  CONTRACT_PREFIX_RE,
  findSingleContract,
  formatContract,
  parseContractLine,
} = require("../../hooks/lib/run-contract");

const SENTINEL_SCAN_RE = /<<\s*WORKFLOW/i;

const MAX_SUMMARY = 300;
const MAX_YAML_SUMMARY = 296; // + the two single quotes stays inside 300
const MAX_TAIL_LINES = 40;

const FALLBACK_MSG = "output withheld (sentinel-like content detected)";
const FALLBACK_TRIPLE = `status: failed\nsummary: ${FALLBACK_MSG}\nartifact_path: (none)\n`;
const FALLBACK_TRIPLE_QUOTED = `status: failed\nsummary: "${FALLBACK_MSG}"\nartifact_path: "(none)"\n`;
// `runner-error`, not `failed`: the YAML renderer's status vocabulary is
// pass | fail | timeout | runner-error | unrunnable | skip, and /run-tests RNT-9 branches on it.
const FALLBACK_YAML =
  "status: runner-error\nexit_code: -1\nduration_seconds: 0\n" +
  `summary: '${FALLBACK_MSG}'\nfailing_tests: []\nlog_tail: |\n  ${FALLBACK_MSG}\n`;

// Value for an UNQUOTED contract slot: no double quotes at all, never empty.
function plainValue(input, maxLen, fallback) {
  const out = sanitizeLine(input, maxLen).replace(/"/g, "'").trim();
  return out === "" ? fallback : out;
}

// Value for a QUOTED contract slot.
function quotedValue(input, maxLen, fallback) {
  return `"${plainValue(input, maxLen, fallback)}"`;
}

function yamlSingleQuoted(input, maxLen, fallback) {
  const out = sanitizeLine(input, maxLen).trim();
  const body = out === "" ? fallback : out;
  return `'${body.replace(/'/g, "''")}'`;
}

function toInt(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

// The hit lines as the YAML shows them: sanitized, trimmed, blank ones dropped.
function hitList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((h) => sanitizeLine(h, MAX_LINE).trim()).filter((h) => h !== "");
}

// --- renderers -------------------------------------------------------------

function renderStatusTriple(result, quoted) {
  const status = plainValue(result.status, 64, "failed");
  const summary = quoted
    ? quotedValue(result.summary, MAX_SUMMARY, "no summary")
    : plainValue(result.summary, MAX_SUMMARY, "no summary");
  const artifact = quoted
    ? quotedValue(result.artifactPath, MAX_LINE, "(none)")
    : plainValue(result.artifactPath, MAX_LINE, "(none)");
  const prs = result.pr_list ? `pr_list: ${plainValue(result.pr_list, MAX_LINE, "")}\n` : "";
  return `status: ${status}\nsummary: ${summary}\nartifact_path: ${artifact}\n${prs}`;
}

// The worker reports the suite's contract as structured data; this renders it
// back as ONE line, unindented, at the very top — the only place the run_tests
// hook can read it without parsing the `log_tail` block scalar (#1378).
// The line keeps the shape it was parsed in: a legacy 4-field contract padded to six
// would read as current and complete the step (#2501 C3). An object without `shape`
// is legacy unless it carries unrunnable/timeout. Whatever would not re-parse strictly — the hook's own
// parser — yields no line: a contract this renderer invented is a verdict the suite never gave.
// Both spellings a worker may hand over are accepted: an object today, a plain string historically.
function formatRunContract(value) {
  if (typeof value === "string") {
    const c = parseContractLine(`RUN_CONTRACT: ${value.trim().replace(/^RUN_CONTRACT:[ \t]*/, "")}`);
    return c === null ? null : formatContract(c);
  }
  if (value === null || typeof value !== "object") return null;
  const current = value.shape !== undefined
    ? value.shape === "current"
    : value.unrunnable !== undefined || value.timeout !== undefined;
  const fields = ["pass", "fail", "skip", "executed"].concat(current ? ["unrunnable", "timeout"] : []);
  if (!fields.every((k) => Number.isSafeInteger(value[k]) && value[k] >= 0)) return null;
  if (value.hits !== undefined && !(Number.isSafeInteger(value.hits) && value.hits >= 0)) return null;
  const line = formatContract(Object.assign({}, value, { shape: current ? "current" : "legacy" }));
  return parseContractLine(line) === null ? null : line;
}

// RETIRED, DEFINITION ONLY — deliberately not called (#1273 round 3 / NEW-L1):
// lifting log-tail text into the verdict slot laundered untrusted bytes. Kept
// unwired so a future caller must add the source-identity check it never had.
// eslint-disable-next-line no-unused-vars
function promoteContractFromTail(tailSource) {
  const c = findSingleContract(tailSource.map((l) => sanitizeLine(l, MAX_LINE)));
  return c.reason === undefined ? formatContract(c) : null;
}

function renderTestRunnerYaml(result) {
  const lines = [];
  const tailSource = Array.isArray(result.logTail) ? result.logTail : [];
  // Emitted BEFORE `status:` so the contract is the first line of the payload.
  // Structured worker data is its ONLY source: see the retired promotion helper
  // above for why log-tail text may not reach this slot.
  const contract = formatRunContract(result.runContract);
  if (contract !== null) lines.push(contract);
  lines.push(`status: ${plainValue(result.status, 64, "runner-error")}`);
  lines.push(`exit_code: ${toInt(result.exitCode, -1)}`);
  lines.push(`duration_seconds: ${Math.max(0, toInt(result.durationSeconds, 0))}`);
  lines.push(`summary: ${yamlSingleQuoted(result.summary, MAX_YAML_SUMMARY, "no summary")}`);

  // Uncapped: /run-tests baseline classification needs every failing path (#2431).
  const failing = Array.isArray(result.failingTests) ? result.failingTests : [];
  if (failing.length === 0) {
    lines.push("failing_tests: []");
  } else {
    lines.push("failing_tests:");
    for (const name of failing) lines.push(`  - ${yamlSingleQuoted(name, MAX_LINE, "(unnamed)")}`);
  }
  // Unattributed hits (#2669): written only when there is one, so a run without hits renders as before.
  const hits = hitList(result.hits);
  if (hits.length > 0) {
    lines.push("hits:");
    for (const h of hits) lines.push(`  - ${yamlSingleQuoted(h, MAX_LINE, "(unnamed)")}`);
  }

  lines.push("log_tail: |");
  // The log_tail copy is dropped ONLY when a top-level line was emitted. Two
  // visible contract lines trip the hook's exactly-one rule (ambiguous →
  // demotion, i.e. #1378 wearing a different face); dropping unconditionally
  // would instead delete the sole contract of a worker that reported none.
  const tail = tailSource
    .map((l) => sanitizeLine(l, MAX_LINE))
    .filter((l) => l.trim() !== "")
    .filter((l) => contract === null || !CONTRACT_PREFIX_RE.test(l))
    .slice(-MAX_TAIL_LINES);
  if (tail.length === 0) lines.push("  (no output)");
  else for (const l of tail) lines.push(`  ${l}`);

  // No closing fence: the block scalar must run to end-of-output, and any
  // non-indented trailing line would terminate `log_tail` mid-value.
  return `${lines.join("\n")}\n`;
}

// The shape a worker owes the caller when it has nothing usable to say. Kept
// separate from `failure()` so `render()` can fall back to it without writing.
function failureResult(entry, message) {
  const renderer = entry && entry.renderer ? entry.renderer : "status-triple";
  if (renderer === "test-runner-yaml") {
    return {
      status: "runner-error",
      exitCode: -1,
      durationSeconds: 0,
      summary: message,
      failingTests: [],
      logTail: [],
    };
  }
  return { status: "failed", summary: message, artifactPath: "(none)" };
}

// A worker that *returns* a degenerate value (rather than throwing) must not
// reach the renderers' unguarded `result.status` — that is an uncaught
// TypeError, exit 1, and a stack trace carrying absolute host paths, instead of
// the contracted status line at exit 0.
function coerce(entry, result) {
  if (result !== null && typeof result === "object") return result;
  const shape = result === undefined ? "undefined" : result === null ? "null" : typeof result;
  return failureResult(entry, `worker returned no usable result (${shape})`);
}

function render(entry, result) {
  const renderer = entry && entry.renderer ? entry.renderer : "status-triple";
  const value = coerce(entry, result);
  if (renderer === "test-runner-yaml") return renderTestRunnerYaml(value);
  return renderStatusTriple(value, renderer === "status-triple-quoted");
}

function fallbackFor(entry) {
  const renderer = entry && entry.renderer ? entry.renderer : "status-triple";
  if (renderer === "test-runner-yaml") return FALLBACK_YAML;
  if (renderer === "status-triple-quoted") return FALLBACK_TRIPLE_QUOTED;
  return FALLBACK_TRIPLE;
}

function isTainted(text) {
  if (SENTINEL_SCAN_RE.test(text)) return true;
  return text.split("\n").some((line) => isStrictSentinel(line.trim()));
}

function write(entry, result) {
  const rendered = render(entry, result);
  process.stdout.write(isTainted(rendered) ? fallbackFor(entry) : rendered);
}

// --- outcome record (#2544) --------------------------------------------------
// The verdict fields hold the values exactly as the YAML shows them, so a
// background dispatch re-rendered from its outcome prints what the foreground
// dispatch would have printed: same sanitizing, same caps, same fallback.

// The record keeps the contract in its parsed shape: a legacy one carries no
// unrunnable/timeout keys, so a re-render cannot pad it to the current shape.
function contractObject(line) {
  const c = line === null ? null : parseContractLine(line);
  if (c === null) return null;
  const out = { pass: c.pass, fail: c.fail, skip: c.skip, executed: c.executed };
  if (c.shape === "current") Object.assign(out, { unrunnable: c.unrunnable, timeout: c.timeout });
  if (c.hits > 0) out.hits = c.hits;
  return out;
}

function renderedFields(result) {
  const contract = formatRunContract(result.runContract);
  const summary = sanitizeLine(result.summary, MAX_YAML_SUMMARY).trim();
  const failing = Array.isArray(result.failingTests) ? result.failingTests : [];
  const tailSource = Array.isArray(result.logTail) ? result.logTail : [];
  const d = result.durationSeconds;
  const seconds = typeof d === "number" && Number.isFinite(d) ? d : 0;
  const hits = hitList(result.hits);
  const fields = {
    status: plainValue(result.status, 64, "runner-error"),
    exit_code: toInt(result.exitCode, -1),
    duration_ms: Math.max(0, Math.round(seconds * 1000)),
    worker_result: {
      run_contract: contractObject(contract),
      failing_tests: failing.map((n) => {
        const v = sanitizeLine(n, MAX_LINE).trim();
        return v === "" ? "(unnamed)" : v;
      }),
      log_tail: tailSource
        .map((l) => sanitizeLine(l, MAX_LINE))
        .filter((l) => l.trim() !== "")
        .filter((l) => contract === null || !CONTRACT_PREFIX_RE.test(l))
        .slice(-MAX_TAIL_LINES),
      summary: summary === "" ? "no summary" : summary,
    },
  };
  if (hits.length > 0) fields.worker_result.hits = hits;
  const exits = exitMap(result.failingExits, fields.worker_result.failing_tests);
  if (exits !== null) fields.worker_result.failing_exits = exits;
  Object.assign(fields.worker_result, resultLists(result));
  return fields;
}

// The skipped / UNRUNNABLE lists (#3115), for the outcome record only: the YAML never shows them.
function resultLists({ skippedTests, unrunnableTests }) {
  const clean = (v) => sanitizeLine(v, MAX_LINE).trim();
  return {
    ...(Array.isArray(skippedTests) ? { skipped_tests: hitList(skippedTests) } : {}),
    ...(Array.isArray(unrunnableTests)
      ? { unrunnable_tests: unrunnableTests.map((u) => ({ path: clean(u.path), missing: clean(u.missing) })).filter((u) => u.path && u.missing) }
      : {}),
  };
}

// {path: exit} restricted to the rendered failing list and non-negative integer exits; null when empty.
function exitMap(value, failing) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const [p, exit] of Object.entries(value)) {
    if (failing.includes(p) && Number.isSafeInteger(exit) && exit >= 0) out[p] = exit;
  }
  return Object.keys(out).length > 0 ? out : null;
}

// Verdict fields of a test-runner result: status, exit_code, duration_ms, worker_result.
function outcomeFields(entry, result) {
  const value = coerce(entry, result);
  if (isTainted(renderTestRunnerYaml(value))) {
    return {
      status: "runner-error",
      exit_code: -1,
      duration_ms: 0,
      worker_result: { run_contract: null, failing_tests: [], log_tail: [FALLBACK_MSG], summary: FALLBACK_MSG },
    };
  }
  return renderedFields(value);
}

// The renderer's input rebuilt from an outcome record (or from outcomeFields).
function resultFromOutcome(outcome) {
  const wr = outcome && outcome.worker_result ? outcome.worker_result : {};
  const result = {
    status: outcome.status,
    exitCode: outcome.exit_code,
    durationSeconds: typeof outcome.duration_ms === "number" ? outcome.duration_ms / 1000 : 0,
    summary: wr.summary,
    failingTests: Array.isArray(wr.failing_tests) ? wr.failing_tests : [],
    logTail: Array.isArray(wr.log_tail) ? wr.log_tail : [],
    runContract: wr.run_contract === undefined ? null : wr.run_contract,
  };
  if (Array.isArray(wr.hits)) result.hits = wr.hits;
  if (wr.failing_exits !== undefined) result.failingExits = wr.failing_exits;
  if (wr.skipped_tests !== undefined) result.skippedTests = wr.skipped_tests;
  if (wr.unrunnable_tests !== undefined) result.unrunnableTests = wr.unrunnable_tests;
  return result;
}

// A validation / dispatch failure, rendered through the worker's own renderer so
// callers parse one shape whether the worker ran or never got the chance to.
function failure(entry, message) {
  write(entry, failureResult(entry, message));
}

module.exports = {
  // Re-exported from hooks/lib/output-sanitize.js as plain properties (never
  // getters): the sentinel-stdout test resolves them off this module.
  collapseControl,
  redactSentinels,
  sanitizeLine,
  render,
  renderStatusTriple,
  renderTestRunnerYaml,
  write,
  failure,
  failureResult,
  isTainted,
  outcomeFields,
  resultFromOutcome,
};
