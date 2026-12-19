#!/usr/bin/env bash
# tests/hooks/fix-2662-section-h-isolation.sh
# Tests: tests/hooks/fix-workflow-gate-unix-path/section-h-worktree-gating.sh
# Tags: TL2, tests, fixture-isolation, fs-watch, fix-2662, scope:issue-specific
# #2662: section H must not write any settings.json of the checkout or of the home, not even a
# write that it restores. It runs from a temp copy of the checkout with a fixture home while
# both directories are watched; the real checkout and the real home are never touched.
# TL3 gap (what this test does NOT catch):
# - writes to fixed absolute paths outside the copy and the fixture home
# - the Windows-only observation of a whole tests/run-all.sh run (done once, by hand, #2662)
# Closest-to-action mitigation: the PR body carries the one-off observation result.
set -euo pipefail

SRC_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SRC_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/home-userprofile-pin.sh
. "$SRC_ROOT/tests/lib/home-userprofile-pin.sh"

TMP="$(make_tmp)"
readonly TMP
trap 'rm -rf "$TMP"' EXIT
harness_isolate "$TMP"

COPY="$TMP/copy"
FIX_HOME="$TMP/home"
SECTION_DIR="tests/hooks/fix-workflow-gate-unix-path"
mkdir -p "$COPY/tests/hooks" "$FIX_HOME/.claude"
cp -R "$SRC_ROOT/hooks" "$SRC_ROOT/bin" "$COPY/"
cp -R "$SRC_ROOT/tests/lib" "$COPY/tests/"
cp -R "$SRC_ROOT/$SECTION_DIR" "$COPY/$SECTION_DIR"
cp "$SRC_ROOT/settings.json" "$COPY/settings.json"
printf '{"permissions":{"additionalDirectories":[]}}' >"$FIX_HOME/.claude/settings.json"
printf '[user]\n\tname = t\n\temail = t@example.invalid\n' >"$FIX_HOME/.gitconfig"

# The driver watches both dirs (non-recursive), proves each watcher is live with a sentinel,
# runs the given script, then waits for a closing sentinel so no event is still in flight.
cat >"$TMP/watch.js" <<'EOF'
"use strict";
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const [bash, script, ...dirs] = process.argv.slice(2);
const events = dirs.map(() => []);
const waiting = [];
const watchers = dirs.map((dir, i) => fs.watch(dir, (type, name) => {
  events[i].push([type, name === null ? null : String(name)]);
  for (const w of waiting.slice()) if (w.i === i && w.name === String(name)) { waiting.splice(waiting.indexOf(w), 1); w.done(); }
}));
function sentinel(tag) {
  return Promise.all(dirs.map((dir, i) => new Promise((resolve, reject) => {
    const name = `sentinel-${tag}`;
    const timer = setTimeout(() => reject(new Error(`no ${name} event from ${dir}`)), 10000);
    waiting.push({ i, name, done: () => { clearTimeout(timer); resolve(); } });
    fs.writeFileSync(path.join(dir, name), "x");
  })));
}
(async () => {
  await sentinel("open");
  for (const list of events) list.length = 0;
  const code = await new Promise((resolve, reject) => {
    const child = spawn(bash, [script], { stdio: "inherit", timeout: 150000 });
    child.on("error", reject);
    child.on("close", resolve);
  });
  await sentinel("close");
  events.forEach((list, i) => {
    for (const [type, name] of list) {
      if (name === null) process.stdout.write(`UNNAMED ${i} ${type}\n`);
      else if (name.startsWith("settings.json")) process.stdout.write(`EVENT ${i} ${type} ${name}\n`);
    }
  });
  process.stdout.write(`CHILD_EXIT ${code}\nWATCH_DONE\n`);
})().catch((e) => {
  process.stdout.write(`WATCH_ERROR ${e.message}\n`);
  process.exitCode = 1;
}).finally(() => watchers.forEach((w) => w.close()));
EOF

# watched_run <script> <log> — run the script under the watcher with the fixture home.
watched_run() {
  local script="$1" log="$2" rc=0
  (
    pin_home_and_userprofile "$FIX_HOME"
    unset CLAUDE_PROJECT_DIR
    run_with_timeout 170 node "$(np "$TMP/watch.js")" "$(np "$BASH")" "$(np "$script")" "$(np "$COPY")" "$(np "$FIX_HOME/.claude")"
  ) >"$log" 2>&1 || rc=$?
  return "$rc"
}

# count_lines <regex> <log>
count_lines() { grep -c -- "$1" "$2" || true; }

# expect_count <label> <regex> <log> <want: 0 | some>
expect_count() {
  local label="$1" got
  got="$(count_lines "$2" "$3")"
  if { [[ "$4" == 0 ]] && [[ "$got" -eq 0 ]]; } || { [[ "$4" == some ]] && [[ "$got" -gt 0 ]]; }; then
    pass "$label"
  else
    fail "$label" "want=$4 got=$got: $(grep -- "$2" "$3" | head -n 8 | tr '\n' ' ')"
  fi
}

# expect_watched <label> <log> — the watcher ran to the end and the script exited 0.
expect_watched() {
  if grep -q '^WATCH_DONE' "$2" && grep -q '^CHILD_EXIT 0' "$2" && ! grep -q '^UNNAMED' "$2"; then
    pass "$1"
  else
    fail "$1" "$(tail -n 15 "$2" | tr '\n' ' ')"
  fi
}

# --- Case 1: the detector sees a write that is restored ---
case_begin "watcher-detects-write-then-restore" "tests/hooks/fix-workflow-gate-unix-path/section-h-worktree-gating.sh"
cat >"$TMP/restore.sh" <<EOF
set -euo pipefail
for f in "$COPY/settings.json" "$FIX_HOME/.claude/settings.json"; do
  cp "\$f" "$TMP/keep"
  printf '{"mock":true}' >"\$f"
  cat "$TMP/keep" >"\$f"
done
EOF
cp "$COPY/settings.json" "$TMP/before-copy"
watched_run "$TMP/restore.sh" "$TMP/restore.log" || true
expect_watched "positive: the watcher observed the write-then-restore run" "$TMP/restore.log"
if cmp -s "$TMP/before-copy" "$COPY/settings.json"; then
  pass "positive: content is restored, so a before/after comparison would miss the write"
else
  fail "positive: the probe did not restore settings.json"
fi
expect_count "positive: the write to the checkout settings.json is detected" '^EVENT 0 ' "$TMP/restore.log" some
expect_count "positive: the write to the home settings.json is detected" '^EVENT 1 ' "$TMP/restore.log" some
printf 'set -euo pipefail\ncat "%s" "%s" >/dev/null\n' "$COPY/settings.json" "$FIX_HOME/.claude/settings.json" >"$TMP/read.sh"
watched_run "$TMP/read.sh" "$TMP/read.log" || true
expect_watched "negative: the watcher observed the read-only run" "$TMP/read.log"
expect_count "negative: reading settings.json raises no event" '^EVENT ' "$TMP/read.log" 0
case_end

# --- Case 2: section H itself ---
case_begin "section-h-writes-no-settings-json" "tests/hooks/fix-workflow-gate-unix-path/section-h-worktree-gating.sh"
cat >"$TMP/section-h.sh" <<EOF
set -euo pipefail
. "$COPY/$SECTION_DIR/_setup.sh"
. "$COPY/$SECTION_DIR/section-h-worktree-gating.sh"
echo "SECTION_H PASS=\$PASS FAIL=\$FAIL"
EOF
watched_run "$TMP/section-h.sh" "$TMP/section-h.log" || true
expect_watched "section H: the watched run finished" "$TMP/section-h.log"
expect_count "section H: 3 PASS and no FAIL" '^SECTION_H PASS=3 FAIL=0' "$TMP/section-h.log" some
expect_count "section H: no settings.json event in the checkout copy" '^EVENT 0 ' "$TMP/section-h.log" 0
expect_count "section H: no settings.json event in the fixture home" '^EVENT 1 ' "$TMP/section-h.log" 0
case_end

echo "Total: PASS=$PASS FAIL=$FAIL"
[[ "$FAIL" -eq 0 ]]
