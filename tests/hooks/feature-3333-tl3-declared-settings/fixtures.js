"use strict";
// Fixtures for feature-3333-tl3-declared-settings.js (#3333): TL3 test bodies that read settings.json in
// the ways the real TL3 tests do, and the bodies that must stay outside the gate. No case markers here.

const { MB, ME, HARNESS_LINE } = require("../feature-3207-move-source-pool/common");

const JB = "case" + "Begin";
const JE = "case" + "End";

// shBody / jsBody(lines, { declared, select }) — a test of bin/foo.* whose `Tests:` header also names
// settings.json when declared; select adds a TL3-select header with that text after the colon.
function header(prefix, target, { declared = false, select = null }) {
  const l = [`${prefix} Tests: ${target}${declared ? ", settings.json" : ""}`, `${prefix} Tags: TL3, scope:common`];
  if (select !== null) l.push(`${prefix} TL3-select:${select}`);
  return l;
}
const shBody = (lines, o = {}) => [
  "#!/usr/bin/env bash", ...header("#", "bin/foo.sh", o), HARNESS_LINE,
  'SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"', ...lines,
  `${MB} "a" "bin/foo.sh"`, "echo a", ME,
].join("\n") + "\n";
const jsBody = (lines, o = {}) => [
  '"use strict";', ...header("//", "bin/foo.js", o),
  `const { ${JB}, ${JE} } = require("../lib/harness");`, 'const fs = require("node:fs");',
  'const os = require("node:os");', 'const path = require("node:path");', 'const { test } = require("node:test");',
  'const ROOT = path.resolve(__dirname, "..", "..");', ...lines,
  `${JB}("a", "bin/foo.js");`, 'test("a", () => {});', `${JE}();`,
].join("\n") + "\n";

// The body of tests/hooks/feature-2170-capture-echo-guard/real-hook-entry.js that matters here.
const DRIVER = [
  '"use strict";', 'const fs = require("fs");', 'const path = require("path");',
  'const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..", "..");',
  'const settings = JSON.parse(fs.readFileSync(path.join(SCRIPT_CHECKOUT_ROOT, "settings.json"), "utf8"));',
  "console.log(Object.keys(settings));",
].join("\n") + "\n";
const DRIVER_REL = "tests/hooks/feature-9-driver/real-hook-entry.js";
const callDriver = (rel) => [`ENTRY_DRV="$SCRIPT_CHECKOUT_ROOT/${rel}"`,
  "node \"$ENTRY_DRV\" --emit 'x.js' > \"$REPO/.claude/settings.json\""];

// Each row: { name, entry, lines, extra }. entry is the TL3 test; extra holds the other files it needs.
const row = (name, ext, lines, extra = {}) => ({ name, entry: `tests/hooks/TL3-hook-${name}.${ext}`, lines, extra });

const NODE_EVAL_FRAGMENT = [
  "PROD_CMD=$(node -e '", 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));',
  "console.log(Object.keys(s));", "' \"$(node_path \"$SCRIPT_CHECKOUT_ROOT/settings.json\")\" 2>/dev/null)",
].join("\n") + "\n";

// The reference forms of the six real files (named after them), and the F.rel form.
const CHECKOUT_READS = [
  row("approve-vs-ask", "js", ['const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));']),
  row("forge-target", "sh", ['SETTINGS_REAL="$SCRIPT_CHECKOUT_ROOT/settings.json"']),
  row("merged-allow-deny", "sh", [
    'COPIED="$(node "$(node_path "$WRITER")" "$(node_path "$SCRIPT_CHECKOUT_ROOT/settings.json")" "$AGENTS_M" "$(node_path "$REPO/.claude/settings.json")")"']),
  row("registered-deny", "sh", [
    '    node "$(node_path "$WRITER")" "$(node_path "$SCRIPT_CHECKOUT_ROOT/settings.json")" \\',
    '        "$(node_path "$repo/.claude/settings.json")" \'["Bash(git commit:*)"]\' "$@"']),
  row("record-off", "sh", ['PARTS_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-record-off"', '. "$PARTS_DIR/cases-turn-a.sh"'],
    { "tests/hooks/TL3-hook-record-off/cases-turn-a.sh": NODE_EVAL_FRAGMENT }),
  row("scratchpad-approve", "sh", callDriver(DRIVER_REL), { [DRIVER_REL]: DRIVER }),
  row("f-rel", "js", ["const F = { rel: (p) => path.join(ROOT, p) };",
    'const REAL = JSON.parse(fs.readFileSync(F.rel("settings.json"), "utf8"));']),
];

// References whose base may be the checkout or a fixture: nothing in the file settles it.
const UNDECIDABLE_READS = [
  row("undecidable-param", "sh", ['count_hooks() { grep -c command "$1/settings.json"; }']),
  row("undecidable-env", "sh", ['CONF="${SOME_CONF_DIR:-}"', 'grep -c command "$CONF/settings.json"']),
  row("undecidable-argv", "js", ['const base = process.argv[2];', 'const s = fs.readFileSync(path.join(base, "settings.json"), "utf8");']),
];

// References that must not ask for a declaration.
const HOP2 = "tests/bin/feature-9-hop/second.js";
const HOP1 = "tests/bin/feature-9-hop/first.js";
const EXEMPT = [
  row("dot-claude", "sh", ['REPO="$SOMEWHERE"', 'cat > "$REPO/.claude/settings.json" <<EOF', "{}", "EOF"]),
  row("dot-claude-js", "js", ["function put(dir) {",
    '  fs.writeFileSync(path.join(dir, ".claude", "settings.json"), "{}");', "}"]),
  row("temp-var", "sh", ['readonly BASE="$(mktemp -d)"', 'printf "{}" > "$BASE/settings.json"']),
  row("temp-derived", "sh", ['FX="$(mktemp -d)"', "run_case() {", '  local d="$FX/$1"',
    '  node mk.js "$(np "$d/settings.json")"', "}"]),
  row("temp-var-js", "js", ['const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "x-"));',
    'fs.writeFileSync(path.join(TMP, "settings.json"), "{}");']),
  row("prose-only", "sh", ["# the deployable settings.json is not read here", 'echo "settings.json registers the guard"']),
  row("temp-sourced", "sh", ['. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-9-temp/_lib.sh"', 'FX="$TMPROOT/tl3"',
    'printf "{}" > "$FX/settings.json"'], { "tests/hooks/feature-9-temp/_lib.sh": 'TMPROOT="$(make_tmp)"\n' }),
  row("comment-names-a-reader", "sh", ["# The day-to-day runner is tests/hooks/feature-9-day/runner.js."],
    { "tests/hooks/feature-9-day/runner.js": DRIVER }),
  row("two-hops", "sh", [`node "$SCRIPT_CHECKOUT_ROOT/${HOP1}"`], {
    [HOP1]: ['"use strict";', 'const path = require("path");', 'const ROOT = path.resolve(__dirname, "..", "..", "..");',
      'require("child_process").spawnSync(process.execPath, [path.join(ROOT, "tests", "bin", "feature-9-hop", "second.js")]);'].join("\n") + "\n",
    [HOP2]: DRIVER,
  }),
];

// The same `local` name in two files of one TL3 test, as `d` in TL3-hook-subagent-dispatch-prompt.sh and in
// tests/lib/harness.sh. mkRepo stubs harness.sh with an empty line, so the rows bring a library of their own.
const LOCAL_LIB = "tests/hooks/feature-9-local/_lib.sh";
const LOCAL_LIB_BODY = 'prepare() {\n  local d="$1" dir="$1"\n  mkdir -p "$d" "$dir"\n}\n';
const LOCAL_IN_FIXTURE = row("local-in-fixture", "sh", [`. "$SCRIPT_CHECKOUT_ROOT/${LOCAL_LIB}"`, 'FX="$(mktemp -d)"', "run_case() {",
  '  local d="$FX/$1"', '  node mk.js "$(np "$d/settings.json")"', "}"], { [LOCAL_LIB]: LOCAL_LIB_BODY });
const LOCAL_CALLS_DRIVER = row("local-calls-driver", "sh", ['. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-local-calls-driver/_lib.sh"', "run_case() {",
  '  local dir="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-9-driver"', '  node "$dir/real-hook-entry.js"', "}"],
{ "tests/hooks/TL3-hook-local-calls-driver/_lib.sh": LOCAL_LIB_BODY, [DRIVER_REL]: DRIVER });

const bodyOf = (r, o) => (r.entry.endsWith(".js") ? jsBody : shBody)(r.lines, o);
// filesOf(rows, o) — every file of rows as { rel: body }.
const filesOf = (rows, o) => Object.assign({}, ...rows.map((r) => ({ ...r.extra, [r.entry]: bodyOf(r, o) })));

module.exports = { shBody, jsBody, bodyOf, filesOf, callDriver, NODE_EVAL_FRAGMENT, CHECKOUT_READS, UNDECIDABLE_READS, EXEMPT, LOCAL_IN_FIXTURE, LOCAL_CALLS_DRIVER };
