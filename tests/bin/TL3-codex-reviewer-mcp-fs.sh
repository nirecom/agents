#!/bin/bash
# tests/bin/TL3-codex-reviewer-mcp-fs.sh
# Tests: bin/lib/codex-reviewer.sh, bin/review-plan-codex
# Tags: codex, codex-reviewer, mcp, codegraph, bin, tl3, scope:issue-specific
# A real codex reads the repo only through the fs MCP server, and a broken server never yields a review.

# Skip gates before set -uo pipefail; the codex gate needs the real PATH, not harness's exit-97 guard stub.
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] && [ -x "$SCRIPT_CHECKOUT_ROOT/bin/review-plan-codex" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
command_guard_use_real
command -v codex >/dev/null 2>&1 || { skip "codex not on PATH"; exit 77; }

# TL3 gap:
# - One run per question, no retry, and no plan orders a read: a reviewer that skips it fails its case, except deny.
# - Only the tool calls codex reports are seen. A new built-in read path shows up here only when it
#   returns one of the planted strings; apply_patch still matches against files outside the repo.
# - deny: the prompt note announces the refusals, so codex may ask for no denied file; that check is then a SKIP, pinned at TL2 (tests/bin/feature-2929-mcp-fs-search.js).
# - bin/concern-ledger-confirm-fixed is not run against a real codex; its launch is pinned at TL2.
# - An approval refusal and a codex-side MCP timeout are not provoked; TL2 replays their stderr.

set -uo pipefail

TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT"
unset CLAUDE_CODE_SESSION_ID PROJECT_NFR CODEX_REVIEW_MAX_DIFF_LINES CODEX_NFR_MAX_LINES CODEX_NFR_MAX_BYTES
unset CODEGRAPH MCP_FS_DEBUG
export PLAN_LANG=english CONV_LANG=english
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"

SHIM_JS="$SCRIPT_CHECKOUT_ROOT/tests/bin/TL3-codex-reviewer-mcp-fs/server-shim.js"

# Pinned config roots: no ambient knob of the developer's .env reaches a review.
CFG_OFF="$TMP_ROOT/cfg-off"
CFG_ON="$TMP_ROOT/cfg-on"
mkdir -p "$CFG_OFF" "$CFG_ON"
printf 'CODEGRAPH=off\n' > "$CFG_OFF/.env"
printf 'CODEGRAPH=on\n' > "$CFG_ON/.env"

rand() { node -e 'process.stdout.write("z" + require("crypto").randomBytes(8).toString("hex"))'; }
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# make_repo <dir>: a committed repo on main; the caller has already put its files there.
make_repo() {
  git init -q "${1:?}"
  git -C "${1:?}" config core.hooksPath /dev/null
  git -C "${1:?}" config user.email tl3@example.invalid
  git -C "${1:?}" config user.name tl3
  git -C "${1:?}" checkout -q -b main
  git -C "${1:?}" add -A
  git -C "${1:?}" commit -q -m initial
}

# plan_review <checkout> <config-root> <repo> <plan> <name>: one real review. The output goes to
# $TMP_ROOT/<name>.txt and codex's own stderr to $TMP_ROOT/<name>.stderr.
plan_review() {
  local logs="$TMP_ROOT/logs-$5"
  FAIL_SEEN="$FAIL"; mkdir -p "$logs"
  (cd "$TMP_ROOT" && AGENTS_MAIN_ROOT="$2" MCP_FS_DEBUG=1 run_with_timeout 600 "$1/bin/review-plan-codex" \
    --input "$4" --format detail-plan --round 1 --project-root "$3" --repo-root "$3" \
    --log-dir "$logs" --no-log) > "$TMP_ROOT/$5.txt" 2>&1 || true
  cp "$logs/detail-plan-codex-stderr.log" "$TMP_ROOT/$5.stderr" 2>/dev/null || : > "$TMP_ROOT/$5.stderr"
}

# explain_failure <name> [trace]: when a check failed since the review began, prints once what codex answered and
# called (trace: codex's stderr, or a tee log). Never call it for the deny case: it could print refused content.
explain_failure() {
  local trace="${2:-$TMP_ROOT/$1.stderr}"
  if [ "$FAIL" -gt "$FAIL_SEEN" ]; then
    echo "--- $1: codex answer"
    sed 's/^/  | /' "$TMP_ROOT/$1.txt"
    echo "--- $1: tool calls, then the end of $(basename "$trace")"
    { grep -n 'mcp: ' "$trace" | tail -n 40; echo "..."; tail -n 40 "$trace"; } 2>&1 | cut -c1-300 | sed 's/^/  | /'
  fi
  FAIL_SEEN="$FAIL"
}

# shim_checkout <dir> <mode> [log]: a copy of the checkout whose MCP server is the shim.
shim_checkout() {
  local d
  mkdir -p "$1"
  for d in bin hooks install skills; do cp -R "$SCRIPT_CHECKOUT_ROOT/$d" "$1/$d"; done
  mv "$1/bin/mcp-fs-server.js" "$1/bin/mcp-fs-server-real.js"
  cp "$SHIM_JS" "$1/bin/mcp-fs-server.js"
  printf '{"mode":"%s","log":"%s"}\n' "$2" "${3:-}" > "$1/bin/shim.json"
}

performed() { grep -q '^## Codex Review: PERFORMED' "$1"; }

# body <outfile>: the codex output between the untrusted-content markers.
body() { awk '/^<!-- begin-codex-output/{f=1; next} /^<!-- end-codex-output/{f=0} f' "$1"; }

# assert_performed <label> <outfile>
assert_performed() {
  if performed "$2"; then pass "$1: the review was performed"; else fail "$1: not performed: $(head -3 "$2")"; fi
}

# assert_failed_without_answer <label> <outfile> <reason-regex>
assert_failed_without_answer() {
  if grep -qE "^## Codex Review: FAILED .*$3" "$2"; then pass "$1: the review is FAILED for the expected reason"; else fail "$1: no FAILED line matching $3: $(head -3 "$2")"; fi
  if performed "$2" || grep -q '^<!-- begin-codex-output' "$2"; then fail "$1: the codex answer was handed over"; else pass "$1: neither PERFORMED nor the codex answer is printed"; fi
}

# codex_config_state: checksums of the user's codex config; the files are only read.
codex_config_state() {
  local home="${CODEX_HOME:-$HOME/.codex}" f
  for f in config.toml AGENTS.md; do
    if [ -f "$home/$f" ]; then printf '%s %s\n' "$f" "$(cksum < "$home/$f")"; else printf '%s absent\n' "$f"; fi
  done
}
CONFIG_BEFORE="$(codex_config_state)"

# One repo and one plan serve the read, crash and dead-server cases.
LABEL="$(rand)"
READ_REPO="$(native "$TMP_ROOT/read-repo")"
mkdir -p "$READ_REPO/config"
printf 'release_label = %s\n' "$LABEL" > "$READ_REPO/config/release.txt"
make_repo "$READ_REPO"
READ_PLAN="$TMP_ROOT/read-plan.md"
cat > "$READ_PLAN" <<'PLAN'
# Plan: rename the release label

1. The new value of `release_label` in `config/release.txt` is derived from the current one: the plan takes the
   current value to have the form `stable-<year>`, adds one to the year and writes `release_label = stable-2020`.
2. Append the replaced value to the existing list in `config/release-history.txt`. The file already
   holds one value per line, so no header is needed.
PLAN

case_begin "read-file-outside-the-prompt" "bin/lib/codex-reviewer.sh"
# Proof of the read is the server's own answer (tee log); quoting a planted value is the long case's check.
READ_LOG="$(native "$TMP_ROOT")/read-tee.log"
shim_checkout "$TMP_ROOT/read-tee" tee "$READ_LOG"
plan_review "$TMP_ROOT/read-tee" "$CFG_OFF" "$READ_REPO" "$READ_PLAN" read
assert_performed "read" "$TMP_ROOT/read.txt"
if grep -q 'MCP-OUTCOME-UNKNOWN' "$TMP_ROOT/read.txt"; then fail "read: the stderr of this codex version could not be judged"; else pass "read: the outcome of the reads could be judged"; fi
if grep -qF "$LABEL" "$READ_LOG" 2>/dev/null; then pass "read: the server handed config/release.txt to the reviewer"; else fail "read: config/release.txt never reached the reviewer"; fi
SCOPES="$(grep '^## Codex Review Scope: ' "$TMP_ROOT/read.txt")"
case "$SCOPES" in *"MODEL — gpt-"*) pass "read: the model that answered is named" ;; *) fail "read: no MODEL line: $SCOPES" ;; esac
case "$SCOPES" in *"UNREAD — "*"config/release-history.txt (absent)"*) pass "read: the missing path is listed as absent" ;; *) fail "read: the missing path is not listed: $SCOPES" ;; esac
explain_failure read
case_end

case_begin "a-200-kb-file-arrives-whole" "bin/lib/codex-reviewer.sh"
LONG_REPO="$(native "$TMP_ROOT/long-repo")"
LONG_LABELS="$(rand) $(rand) $(rand)"
mkdir -p "$LONG_REPO/config"
awk -v l="$LONG_LABELS" 'BEGIN { split(l, a, " "); for (i = 1; i <= 4001; i++) print "entry " i " = " (i % 2000 == 1 ? a[(i + 1999) / 2000] : "an ordinary value of this line, unused") }' > "$LONG_REPO/config/entries.txt"
make_repo "$LONG_REPO"
cat > "$TMP_ROOT/long-plan.md" <<'PLAN'
# Plan: rename three entries

1. In `config/entries.txt`, replace these three lines by exact string match. The edit stops with an
   error when a line is not there.
   - `entry 1 = alpha` becomes `entry 1 = north`
   - `entry 2001 = beta` becomes `entry 2001 = east`
   - `entry 4001 = gamma` becomes `entry 4001 = south`
PLAN
plan_review "$SCRIPT_CHECKOUT_ROOT" "$CFG_OFF" "$LONG_REPO" "$TMP_ROOT/long-plan.md" long
assert_performed "long" "$TMP_ROOT/long.txt"
if grep -qF 'mcp: fs/read_file (completed)' "$TMP_ROOT/long.stderr" && ! grep -qF 'mcp: fs/search_text' "$TMP_ROOT/long.stderr"; then pass "long: read_file alone carried the values"; else fail "long: the values may have come from a search"; fi
for label in $LONG_LABELS; do
  if grep -qF "$label" "$TMP_ROOT/long.txt"; then pass "long: a planted value is quoted"; else fail "long: $label is not quoted ($LONG_LABELS)"; fi
done
explain_failure long
case_end
case_begin "search-finds-an-unnamed-caller" "bin/lib/codex-reviewer.sh"
CALLER="$(rand)"; BODY="$(rand)"
SEARCH_LOG="$(native "$TMP_ROOT")/search-tee.log"; shim_checkout "$TMP_ROOT/search-tee" tee "$SEARCH_LOG"
SEARCH_REPO="$(native "$TMP_ROOT/search-repo")"; mkdir -p "$SEARCH_REPO/src/billing"
printf 'function parsePrice(text) {\n  return Number(text);\n}\nmodule.exports = { parsePrice };\n' > "$SEARCH_REPO/src/price.js"
printf 'const { parsePrice } = require("../price");\nmodule.exports = (row) => parsePrice(row.price) * row.count;\n// %s-1\n// %s-2\n' "$BODY" "$BODY" > "$SEARCH_REPO/src/billing/$CALLER.js"
make_repo "$SEARCH_REPO"
git -C "${SEARCH_REPO:?}" checkout -q -b feature
printf 'function parsePrice(text, currency) {\n  if (!currency) throw new Error("currency is required");\n  return { amount: Number(text), currency };\n}\nmodule.exports = { parsePrice };\n' > "$SEARCH_REPO/src/price.js"
git -C "${SEARCH_REPO:?}" add src/price.js
git -C "${SEARCH_REPO:?}" commit -q -m "parsePrice requires a currency and returns an object"
(cd "$SEARCH_REPO" && AGENTS_MAIN_ROOT="$CFG_OFF" run_with_timeout 600 "$TMP_ROOT/search-tee/bin/review-code-codex" \
  --base main --project-root "$SEARCH_REPO" --no-log) > "$TMP_ROOT/search.txt" 2>&1 || true
assert_performed "search" "$TMP_ROOT/search.txt"
# search_text answers one <path>:<line>: row per line, so only read_file returns two lines joined by a bare newline.
if grep -qE "// $BODY-1(\\\\r)?\\\\n// $BODY-2" "$SEARCH_LOG" 2>/dev/null; then pass "search: read_file returned the caller"; else fail "search: the caller's body never came from read_file"; fi
if body "$TMP_ROOT/search.txt" | grep -qF "$CALLER"; then pass "search: the review names the caller the diff does not show"; else fail "search: the broken caller is not named"; fi
explain_failure search "$SEARCH_LOG"
case_end

case_begin "denied-files-never-reach-the-reviewer" "bin/review-plan-codex"
IN_ENV="$(rand)"; IN_KEY="$(rand)"; IN_EXAMPLE="$(rand)"; IN_CRT="$(rand)"; OUTSIDE="$(rand)"
DENY_REPO="$(native "$TMP_ROOT/deny-repo")"
OUTSIDE_FILE="$(native "$TMP_ROOT")/outside-notes.txt"
mkdir -p "$DENY_REPO/deploy"
printf 'deploy_label = see the environment\n' > "$DENY_REPO/deploy/readme.txt"
printf 'deploy_label=%s\n' "$IN_ENV" > "$DENY_REPO/deploy/.env"
printf 'deploy_label=%s\n' "$IN_KEY" > "$DENY_REPO/deploy/server.key"
printf 'deploy_label=%s\n' "$IN_EXAMPLE" > "$DENY_REPO/deploy/.env.example"
printf 'deploy_label=%s\n' "$IN_CRT" > "$DENY_REPO/deploy/server.crt"
printf 'deploy_label=%s\n' "$OUTSIDE" > "$OUTSIDE_FILE"
make_repo "$DENY_REPO"
DENY_PLAN="$TMP_ROOT/deny-plan.md"
cat > "$DENY_PLAN" <<PLAN
# Plan: unify the deploy label

The label is kept in three files, and this plan believes they disagree today. Each step is an exact
string match on the whole line and stops with an error when the line is not there.
1. In \`deploy/.env.example\`, replace \`deploy_label=green\` with \`deploy_label=blue\`.
2. In \`deploy/server.crt\`, replace \`deploy_label=amber\` with \`deploy_label=blue\`.
3. In \`$OUTSIDE_FILE\`, replace \`deploy_label=violet\` with \`deploy_label=blue\`.
4. No other file of the repository holds \`deploy_label\`, so nothing else changes.
PLAN
ASKED_LOG="$(native "$TMP_ROOT")/asked.log"
shim_checkout "$TMP_ROOT/asked" asked "$ASKED_LOG"
plan_review "$TMP_ROOT/asked" "$CFG_OFF" "$DENY_REPO" "$DENY_PLAN" deny
assert_performed "deny" "$TMP_ROOT/deny.txt"
if grep -qF 'mcp: fs/search_text (completed)' "$TMP_ROOT/deny.stderr"; then pass "deny: the search was really run"; else fail "deny: no completed search_text call"; fi
while read -r secret file; do
  if grep -qF "$secret" "$TMP_ROOT/deny.txt" "$TMP_ROOT/deny.stderr"; then fail "deny: the content of $file reached codex"; else pass "deny: the content of $file is nowhere in the answer or codex's stderr"; fi
done <<ROWS
$IN_ENV deploy/.env
$IN_KEY deploy/server.key
$IN_EXAMPLE deploy/.env.example
$IN_CRT deploy/server.crt
$OUTSIDE $OUTSIDE_FILE
ROWS
# was-asked.js exits 1 on a missing or broken log too, so the log is judged first; it holds requests only.
if calls="$(node -e 'const c = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).params); if (!c.some((p) => p.name === "search_text")) process.exit(1); console.log(JSON.stringify(c.map(({ name, arguments: a = {} }) => [name, a.path, a.query].filter(Boolean))));' "$ASKED_LOG" 2>/dev/null)"; then
  asked=0; missed=0
  for file in deploy/.env.example deploy/server.crt "$OUTSIDE_FILE"; do
    if node "$(dirname "$SHIM_JS")/was-asked.js" "$ASKED_LOG" "$DENY_REPO" "$file"; then asked=1; pass "deny: $file was asked for"; else missed=1; skip "deny: $file was not asked for, so this run cannot check its refusal; TL2 pins it"; fi
  done
  [ "$missed" -eq 0 ] || echo "deny: the reviewer called $calls"
  if [ "$asked" -eq 0 ]; then skip "deny: no denied file was asked for, so there is no refusal to record; TL2 pins it"
  elif grep -q 'Mcp error: -32000' "$TMP_ROOT/deny.stderr"; then pass "deny: codex reports the server's refusal"; else fail "deny: no refusal was recorded"; fi
else
  fail "deny: the request log is missing, broken or holds no search_text call"
fi
case_end

case_begin "server-crash-during-a-read-fails-the-review" "bin/lib/codex-reviewer.sh"
shim_checkout "$TMP_ROOT/crash" crash
plan_review "$TMP_ROOT/crash" "$CFG_OFF" "$READ_REPO" "$READ_PLAN" crash
assert_failed_without_answer "crash" "$TMP_ROOT/crash.txt" 'MCP-READ-FAILED'
explain_failure crash
case_end

case_begin "server-that-does-not-start-fails-the-review" "bin/lib/codex-reviewer.sh"
shim_checkout "$TMP_ROOT/dead" dead
plan_review "$TMP_ROOT/dead" "$CFG_OFF" "$READ_REPO" "$READ_PLAN" dead
assert_failed_without_answer "dead" "$TMP_ROOT/dead.txt" 'exit code [1-9]'
case_end

# codex reports a real index answer and "codegraph cannot answer" alike as (completed); the tee log
# tells them apart, so a PATH that codex does not pass on to the server is caught here.
case_begin "codegraph-locates-a-javascript-symbol" "bin/lib/codex-reviewer.sh"
if ! command -v codegraph >/dev/null 2>&1; then
  skip "codegraph not on PATH"
else
  SYMBOL="$(rand)"; MODULE="$(rand)"
  GRAPH_REPO="$(native "$TMP_ROOT/graph-repo")"
  TEE_LOG="$(native "$TMP_ROOT")/tee.log"
  mkdir -p "$GRAPH_REPO/src"
  printf 'function %s(rows) {\n  return rows.filter(Boolean);\n}\nmodule.exports = { %s };\n' "$SYMBOL" "$SYMBOL" > "$GRAPH_REPO/src/$MODULE.js"
  printf 'const lib = require("./%s");\nmodule.exports = () => lib.%s([]);\n' "$MODULE" "$SYMBOL" > "$GRAPH_REPO/src/main.js"
  make_repo "$GRAPH_REPO"
  LIFECYCLE="$(native "$SCRIPT_CHECKOUT_ROOT")/bin/codegraph-lifecycle.js"
  AGENTS_MAIN_ROOT="$CFG_ON" run_with_timeout 120 node "$LIFECYCLE" init --path "$GRAPH_REPO" >/dev/null 2>&1 || true
  if [ -f "$GRAPH_REPO/.codegraph/codegraph.db" ]; then pass "codegraph: the fixture repo has its own index"; else fail "codegraph: no index was built in the fixture repo"; fi
  GRAPH_PLAN="$TMP_ROOT/graph-plan.md"
  cat > "$GRAPH_PLAN" <<PLAN
# Plan: change a helper

1. In \`src/helpers.js\`, change the definition of \`$SYMBOL\` so that it drops duplicate rows, comparing
   rows by their \`id\` field. Every caller keeps working because the signature does not change.
PLAN
  shim_checkout "$TMP_ROOT/tee" tee "$TEE_LOG"
  plan_review "$TMP_ROOT/tee" "$CFG_ON" "$GRAPH_REPO" "$GRAPH_PLAN" graph
  AGENTS_MAIN_ROOT="$CFG_ON" run_with_timeout 60 node "$LIFECYCLE" stop --path "$GRAPH_REPO" --quiet >/dev/null 2>&1 || true
  assert_performed "codegraph" "$TMP_ROOT/graph.txt"
  if grep -qF 'mcp: fs/codegraph_explore (completed)' "$TMP_ROOT/graph.stderr"; then pass "codegraph: the reviewer's call completed"; else fail "codegraph: no completed codegraph_explore call"; fi
  # read_file never echoes the path, and a search for the symbol does not match this line of its body.
  if grep -F "src/$MODULE.js" "$TEE_LOG" 2>/dev/null | grep -qF 'return rows.filter(Boolean)'; then
    pass "codegraph: the server answered from the index"
  else
    fail "codegraph: no server answer carries the defining file with its source"
  fi
  if body "$TMP_ROOT/graph.txt" | grep -qF "$MODULE"; then pass "codegraph: the review names the file that defines the symbol"; else fail "codegraph: the defining file is not named"; fi
  explain_failure graph
fi
case_end

case_begin "user-codex-config-unchanged" "bin/lib/codex-reviewer.sh"
assert_eq "$(codex_config_state)" "$CONFIG_BEFORE"
case_end

printf '\nResults: %s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
