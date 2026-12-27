# shellcheck shell=bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2411-gate-integration" ] || { echo "run through the feature-2411-gate-integration entry" >&2; exit 1; }
# The command settings.json registers for hooks/block-case-markers.js, run as a child process
# fed a tool payload on stdin (#2411). Sourced by both entries after fixture.sh; never by a
# sibling fragment, so the isolation gate sees the entry's own pin above it.

REGISTERED_JS="$TMPBASE/registered-command.js"
cat > "$REGISTERED_JS" <<'REGISTEREDJS' || fixture_die "write registered-command.js"
// reg <settings.json> <name>: "<matcher>\t<type>\t<command>" per PreToolUse hook naming <name>.
// payload <tool> <cwd> <file_path> <body file>: the tool payload on stdout.
// verdict <hook stdout file>: the decision on line 1, the reason after it.
const fs = require("fs");
const [, , mode, a, b, c, d] = process.argv;
if (mode === "reg") {
  const s = JSON.parse(fs.readFileSync(a, "utf8"));
  for (const entry of (s.hooks && s.hooks.PreToolUse) || []) {
    for (const h of entry.hooks || []) {
      if (typeof h.command === "string" && h.command.includes(b)) {
        process.stdout.write([entry.matcher || "", h.type || "", h.command].join("\t") + "\n");
      }
    }
  }
} else if (mode === "payload") {
  process.stdout.write(JSON.stringify({
    tool_name: a,
    cwd: b,
    tool_input: { file_path: c, content: fs.readFileSync(d, "utf8") },
  }));
} else {
  let o = {};
  try {
    o = JSON.parse(fs.readFileSync(a, "utf8"));
  } catch (e) {
    o = { decision: "unparsed" };
  }
  process.stdout.write(String(o.decision || "none") + "\n" + String(o.reason || ""));
}
REGISTEREDJS
REGISTERED_JS_M="$(np "$REGISTERED_JS")"

REG_ROWS="$(node "$REGISTERED_JS_M" reg "$(np "$SETTINGS_JSON")" hooks/block-case-markers.js 2>/dev/null | tr -d '\r')"
REG_MATCHER="$(printf '%s\n' "$REG_ROWS" | head -n 1 | cut -f 1)"
REG_TYPE="$(printf '%s\n' "$REG_ROWS" | head -n 1 | cut -f 2)"
REG_CMD="$(printf '%s\n' "$REG_ROWS" | head -n 1 | cut -f 3)"
# The registered string, with only the settings root name replaced by this checkout.
RUN_CMD="${REG_CMD//\$AGENTS_MAIN_ROOT/$(np "$SCRIPT_CHECKOUT_ROOT")}"

# registered_try <tool> <repo> <rel> <content file> — one tool call that writes the content
# file's text to <repo>/<rel>, through the registered command. Sets ED_RC, ED_DECISION, ED_REASON.
ED_RC=0; ED_DECISION="none"; ED_REASON=""
registered_try() {
  local repo_m parsed
  ED_RC=0
  ED_DECISION="none"
  ED_REASON=""
  if [ -z "$REG_CMD" ]; then
    ED_RC=127
    return 0
  fi
  repo_m="$(np "$2")"
  node "$REGISTERED_JS_M" payload "$1" "$repo_m" "$repo_m/$3" "$(np "$4")" > "$TMPBASE/edit-payload.json" || fixture_die "build the $1 payload for $3"
  (
    cd "$NEUTRAL_CWD" || exit 99
    run_with_timeout 60 env "AGENTS_MAIN_ROOT=$(np "$EMPTY_ROOT")" bash -c "$RUN_CMD" < "$TMPBASE/edit-payload.json"
  ) > "$TMPBASE/edit.out" 2>/dev/null || ED_RC=$?
  parsed="$(node "$REGISTERED_JS_M" verdict "$(np "$TMPBASE/edit.out")")"
  ED_DECISION="${parsed%%$'\n'*}"
  case "$parsed" in *$'\n'*) ED_REASON="${parsed#*$'\n'}" ;; esac
}
