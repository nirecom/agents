#!/usr/bin/env bash
# tests/bin/feature-1643-worker-dispatch-capability/observe.sh
# Tests: bin/worker-dispatch/capability.js, bin/worker-dispatch/fsguard.js, bin/worker-dispatch/spawn.js, bin/worker-dispatch/anchor.js, hooks/lib/worker-dispatch-registry.js
# Tags: worker-dispatch, capability, fsguard, spawn, security, attack-matrix, TL1, scope:issue-specific
# Sourced by ../feature-1643-worker-dispatch-capability.sh after fixtures.sh — spawn counting, tree snapshot, dispatch runner.

# One JSONL record per child the dispatcher started (held or run). A record is a
# "read-only anchor probe" when it is `git -C <dir> rev-parse …` or `git -C <dir> worktree
# list …`, the same-repo query `git rev-parse --git-common-dir` run in its cwd, or the
# test-runner's pin-base query `git merge-base <ref> HEAD`; every other record counts as an
# effectful spawn. Matched in-process to save process starts per matrix row.
# A missing log is a counted failure, never a silent zero.
SPAWN_PROBE_RE='"command":"git","args":\[("-C","[^"]*","(rev-parse"|worktree","list")|"rev-parse","--git-common-dir"\]|"merge-base","[^"]*","HEAD"\])'
count_effectful_spawns() {
    local line
    EFFECTFUL_SPAWNS=0
    TOTAL_SPAWNS=0
    if [ ! -f "$SPAWN_LOG" ]; then EFFECTFUL_SPAWNS="no-record-file"; return 0; fi
    while IFS= read -r line; do
        [ -n "$line" ] || continue
        TOTAL_SPAWNS=$((TOTAL_SPAWNS + 1))
        if [[ $line =~ $SPAWN_PROBE_RE ]]; then continue; fi
        EFFECTFUL_SPAWNS=$((EFFECTFUL_SPAWNS + 1))
    done < "$SPAWN_LOG"
    return 0
}

# Byte snapshot of every protected surface (payload files excluded — the test
# itself writes those, and PLANS_DIR is the one sanctioned write scope).
# One node process walks all nine roots (the last is the pinned workflow dir, where worker logs land) (a per-file node start outran the guard on
# Windows). Output is byte-identical to the old find form: `<root>|<./relpath> <sha256>`,
# roots in listed order, paths byte-sorted, regular files only, only a top-level
# `.git/` pruned (a linked worktree's `.git` *file* stays in).
# Roots arrive on stdin as `label<TAB>path` pairs, not argv: MSYS rewrites path-shaped
# argv into node.exe. The label is the raw bash path; the path is the cygpath -m form.
SNAP_JS="$TMPD/snapshot-all.js"
cat > "$SNAP_JS" <<'SNAPJS'
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// The dispatcher's own one-shot marker and outcome record, written for a refused payload too.
const DISPATCH_RECORD = /^s1\.control\/worker-[a-z-]+(?:-\d+)?\.(?:dispatched|outcome\.json)$/;
const roots = fs.readFileSync(0, "utf8").split("\n")
  .filter((l) => l !== "")
  .map((l) => { const i = l.indexOf("\t"); return { label: l.slice(0, i), dir: l.slice(i + 1) }; });

const out = [];
for (const { label, dir: root } of roots) {
  let st;
  try { st = fs.statSync(root); } catch { continue; }   // cd failed => no output
  if (!st.isDirectory()) continue;

  const files = [];
  const walk = (dir, rel) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? rel + "/" + e.name : e.name;
      if (r === ".git" && e.isDirectory()) continue;    // matches -not -path './.git/*'
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (DISPATCH_RECORD.test(r)) continue;
      else if (e.isFile()) files.push(r);              // isFile() is lstat-based: symlinks excluded, as -type f
    }
  };
  walk(root, "");

  files.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  for (const r of files) {
    let hash;
    try {
      hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, r))).digest("hex");
    } catch { hash = "ERR"; }
    out.push(label + "|./" + r + " " + hash);
  }
}
process.stdout.write(out.length ? out.join("\n") + "\n" : "");
SNAPJS
SNAP_JS_N="$(nodepath "$SNAP_JS")"

snapshot_all() {
    printf '%s\t%s\n' \
        "$MAIN_RAW"       "$MAIN" \
        "$ALT_RAW"        "$ALT" \
        "$LINKED_RAW"     "$LINKED" \
        "$ALT_LINKED_RAW" "$ALT_LINKED" \
        "$EVIL_RAW"       "$EVIL" \
        "$OUTSIDE_RAW"    "$OUTSIDE" \
        "$NONGIT_RAW"     "$NONGIT" \
        "$OTHER_CHECKOUT_RAW" "$OTHER_CHECKOUT" \
        "$WF_PIN"         "$WF_PIN" \
        | node "$SNAP_JS_N" 2>/dev/null
}

DOUT=""
DRC=0
run_dispatch() {
    DRC=0
    : > "$SPAWN_LOG"
    DOUT="$(cd "$MAIN_RAW" && run_with_timeout 60 env \
        "SPAWN_RECORD_OUT=$SPAWN_LOG_N" "SPAWN_RECORD_MODE=run-real" "SPAWN_RECORD_ALLOW=git" \
        node -r "$SPAWN_PRELOAD_N" "$DISPATCH_JS" "$@" 2>&1)" || DRC=$?
}

# Shows the two observers can fail: the snapshot sees the fixture tree and a new byte in
# it, and an accepted dispatch moves the spawn counter (its bash child is recorded, held).
run_observer_controls() {
    local before after pfile="$TMPD/wf/s1.control/worker-test-runner.json"
    before="$(snapshot_all)"
    if [ -n "$before" ]; then pass "cap-control/snapshot/non-empty"; else fail "cap-control/snapshot/non-empty — the snapshot printed nothing"; fi
    echo "probe" > "$OUTSIDE_RAW/snapshot-probe.txt"
    after="$(snapshot_all)"
    rm -f "$OUTSIDE_RAW/snapshot-probe.txt"
    if [ "$before" != "$after" ]; then pass "cap-control/snapshot/sees-a-new-file"; else fail "cap-control/snapshot/sees-a-new-file — a written file left the snapshot unchanged"; fi
    assert_eq "cap-control/snapshot/stable-when-nothing-changes" "$before" "$(snapshot_all)"

    printf '%s' "{\"cwd\":\"$LINKED\",\"test_args\":[],\"timeout_seconds\":15}" > "$pfile"
    run_dispatch test-runner "$MAIN" "$WF_PIN/s1.control/worker-test-runner.json"
    count_effectful_spawns
    status_of
    assert_eq "cap-control/spawn-counter/accepted-row-status" "pass" "$STATUS_LINE"
    assert_eq "cap-control/spawn-counter/accepted-row-counts-one-spawn" "1" "$EFFECTFUL_SPAWNS"
    if [ "$TOTAL_SPAWNS" -gt 1 ]; then
        pass "cap-control/spawn-counter/anchor-probes-recorded-and-not-counted"
    else
        fail "cap-control/spawn-counter/anchor-probes-recorded-and-not-counted — records=$TOTAL_SPAWNS"
    fi
    case "$(cat "$SPAWN_LOG")" in
        *'"held":true'*'"command":"bash"'*) pass "cap-control/spawn-counter/non-git-child-held" ;;
        *) fail "cap-control/spawn-counter/non-git-child-held — $(tr '\n' ' ' < "$SPAWN_LOG")" ;;
    esac
}

# First `status: <value>` line of the dispatcher output, matched in-process for
# the same reason as trim(): the pipe-to-sed form is three process starts, and
# this runs once per matrix row.
status_of() {
    local line
    STATUS_LINE=""
    while IFS= read -r line; do
        case "$line" in
            status:*)
                line="${line#status:}"
                trim "$line"
                STATUS_LINE="$TRIMMED"
                return 0
                ;;
        esac
    done <<< "$DOUT"
}

# The rejection status is renderer-dependent, and the renderer is a property of
# the worker (hooks/lib/worker-dispatch-registry.js). The status-triple families
# say `failed`; the test-runner YAML renderer has its own four-value vocabulary
# — pass | fail | timeout | runner-error — which skills/run-tests/SKILL.md RNT-9
# branches on, and `failed` is in none of those branches. Kept as an explicit
# test-owned table rather than read back out of the registry, so a registry that
# silently re-rendered a worker would fail here instead of agreeing with itself.
expected_reject_status() {
    case "$1" in
        test-runner) echo "runner-error" ;;
        *)           echo "failed" ;;
    esac
}
