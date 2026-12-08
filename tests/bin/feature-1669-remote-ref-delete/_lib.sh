#!/usr/bin/env bash
# _lib.sh — shared fake-gh scaffolding for the #1669 suites (sourced, not run):
# tests/bin/feature-1669-remote-ref-delete.sh and tests/skills/feature-1669-delete-remote-head.sh.
# The sourcing test loads tests/lib/harness.sh first (np) and calls f1669_stub_init after it, so
# the fake gh sits in front of the harness command guard on PATH.
[ -n "${_F1669_LIB_LOADED:-}" ] && return 0
_F1669_LIB_LOADED=1

_f1669_here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

F1669_BRANCH="feature/1669-mm3"
F1669_SHA="0123456789abcdef0123456789abcdef01234567"

# f1669_stub_init <dir> — <dir>/bin/gh first on PATH, its state in <dir>/gh-state, default answers.
f1669_stub_init() {
  mkdir -p "$1/bin" "$1/gh-state"
  cp "$_f1669_here/_gh-stub.sh" "$1/bin/gh"
  chmod +x "$1/bin/gh"
  GH_STUB_DIR="$(np "$1/gh-state")"
  GH_STUB_JQ="$(np "$_f1669_here/_jq.js")"
  export GH_STUB_DIR GH_STUB_JQ
  export PATH="$1/bin:$PATH"
  f1669_stub_reset
}

# f1669_stub_reset — no flags, no logs; repo example/repo, a MERGED same-repo PR whose head is
# F1669_BRANCH at F1669_SHA, and the ref pointing at that same SHA.
f1669_stub_reset() {
  rm -f "$GH_STUB_DIR"/*
  printf '{"name":"repo","owner":{"id":1,"login":"example"}}\n' > "$GH_STUB_DIR/repo.json"
  f1669_pr MERGED "$F1669_BRANCH" "$F1669_SHA" false
  f1669_ref "$F1669_BRANCH" "$F1669_SHA"
}

# f1669_pr <state> <headRefName> <headRefOid> <isCrossRepository> — the `gh pr view` answer.
f1669_pr() {
  printf '{"headRefName":"%s","headRefOid":"%s","isCrossRepository":%s,"state":"%s"}\n' "$2" "$3" "$4" "$1" \
    > "$GH_STUB_DIR/pr.json"
}

# f1669_ref <branch> <sha> — the ref GET answer, in the real REST shape.
f1669_ref() {
  printf '{"ref":"refs/heads/%s","node_id":"REF_kwDOA","url":"https://api.github.com/repos/example/repo/git/refs/heads/%s","object":{"sha":"%s","type":"commit","url":"https://api.github.com/repos/example/repo/git/commits/%s"}}\n' \
    "$1" "$1" "$2" "$2" > "$GH_STUB_DIR/ref.json"
}

# f1669_flag <name>... — touch failure flags (repo_view.fail, pr_view.fail, ref_404, ref_500, delete.fail).
f1669_flag() {
  local f
  for f in "$@"; do : > "$GH_STUB_DIR/$f"; done
}

# f1669_log <name> — a stub log (calls.log, deleted.log); empty when absent.
f1669_log() { cat "$GH_STUB_DIR/$1" 2>/dev/null || true; }

# f1669_count <name> <ERE> — matching lines of a stub log.
f1669_count() {
  local n
  n="$(grep -cE "$2" "$GH_STUB_DIR/$1" 2>/dev/null)"
  printf '%s' "${n:-0}"
}
