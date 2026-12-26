# shellcheck shell=bash
# Tests: bin/sweep-issues/close-batch.sh
# Tags: sweep, issues, fixture, scope:issue-specific
# Fixture of the #2708 close-gate and options tests: a shadow of bin/ and hooks/ with a synthetic
# blocklist, a git repo, and stubs. The gh stub keeps issue state in $F2708_SCN/issues and appends
# every write attempt to $F2708_SCN/writes.log; the git stub answers `ls-remote` only.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_kit.sh: source only" >&2; exit 1; fi

# shellcheck source=../../lib/gh-guard-fetch-stub.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/gh-guard-fetch-stub.sh"

# shellcheck disable=SC2034  # read by the fragments
{
KIT_LIB="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2708-close-gate"
SLUG="fixture-org/fixture-repo"
SID="fixture-sid-2708"
MIXED_BASE="$(np "$TMPDIR_BASE")"
SHADOW="$MIXED_BASE/agents"
REPO="$MIXED_BASE/repo"
GHBIN="$TMPDIR_BASE/ghbin"
}

kit_shadow() {
  mkdir -p "$SHADOW"
  cp -R "$SCRIPT_CHECKOUT_ROOT/bin" "$SCRIPT_CHECKOUT_ROOT/hooks" "$SHADOW/"
  printf 'synthetic-blocked-token\n' >"$SHADOW/.private-info-blocklist"
  : >"$SHADOW/.private-info-allowlist"
  # The WIP helper needs a project board; here it only records, and fails on request.
  cat >"$SHADOW/bin/github-issues/wip-state.sh" <<'STUB'
#!/usr/bin/env bash
[ "$1" = clear ] || { echo none; exit 0; }
printf 'helper wip-state %s\n' "$*" >>"$F2708_SCN/writes.log"
! grep -qsE -f "$F2708_SCN/fail" <<<"wip-state $*"
STUB
  # Runs the scenario's hook, then the real scanner: the moment between claim and the first write.
  mv "$SHADOW/bin/scan-outbound.sh" "$SHADOW/bin/scan-outbound-real.sh"
  cat >"$SHADOW/bin/scan-outbound.sh" <<'STUB'
#!/usr/bin/env bash
[ -f "${F2708_SCN:-}/on-scan.sh" ] && bash "$F2708_SCN/on-scan.sh" </dev/null >/dev/null 2>&1
exec "$(dirname "$0")/scan-outbound-real.sh" "$@"
STUB
  chmod +x "$SHADOW/bin/github-issues/wip-state.sh" "$SHADOW/bin/scan-outbound.sh"
}

kit_stubs() {
  local real_git
  real_git="$(command -v git)"
  gh_guard_fetch_stub_install "$TMPDIR_BASE/guard-fetch"
  mkdir -p "$GHBIN"
  cat >"$GHBIN/git" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >>"\${F2708_SCN:?}/git-calls.log"
case " \$* " in
  *" ls-remote "*)
    sha="\$(cat "\$F2708_SCN/origin-head")"
    printf 'ref: refs/heads/main\tHEAD\n%s\tHEAD\n' "\$sha"
    exit 0 ;;
esac
exec "$real_git" "\$@"
STUB
  cat >"$GHBIN/gh" <<'STUB'
#!/usr/bin/env bash
scn="${F2708_SCN:?}"
D="$scn/issues"
all="${*//$'\n'/ }"
printf '%s\n' "$all" >>"$scn/gh-calls.log"
case "$all" in
  api\ graphql\ *'query($owner:String!'*|api\ graphql\ *'query($id:ID!'*|api\ repos/*/issues/comments/[0-9]*)
    [ -n "${GH_GUARD_STUB_BIN:-}" ] && exec "$GH_GUARD_STUB_BIN/gh" "$@" ;;
esac
num="${3:-}"; num="${num#\#}"
write=0
case "$1 ${2:-}" in
  issue\ comment|issue\ edit|issue\ close|issue\ reopen|issue\ create|issue\ delete|issue\ lock) write=1 ;;
  pr\ comment|pr\ edit|pr\ close|pr\ merge|pr\ create|project\ item-*) write=1 ;;
esac
case "$all" in
  api\ *mutation*|api\ *"-X P"*|api\ *"-X D"*|api\ *"--method P"*|api\ *"--method D"*) write=1 ;;
esac
if [ "$write" = 1 ]; then
  printf 'gh %s\n' "$all" >>"$scn/writes.log"
  if [ -s "$scn/fail" ] && grep -qE -f "$scn/fail" <<<"$all"; then
    [ -d "$D/$num/after" ] && cp "$D/$num/after/"* "$D/$num/"
    exit 1
  fi
  [ "$1" = issue ] && [ -d "$D/$num" ] || exit 0
  verb="$2"; body=""; has_body=0; shift 3
  while [ $# -gt 0 ]; do
    case "$1" in
      --body|-b) body="$2"; has_body=1; shift ;;
      --body=*) body="${1#*=}"; has_body=1 ;;
      --body-file|-F) body="$(cat "$2")"; has_body=1; shift ;;
      --body-file=*) body="$(cat "${1#*=}")"; has_body=1 ;;
      --title|-t) printf '%s' "$2" >"$D/$num/title"; shift ;;
      --title=*) printf '%s' "${1#*=}" >"$D/$num/title" ;;
      --add-label) printf '%s\n' "$2" >>"$D/$num/labels"; shift ;;
    esac
    shift
  done
  case "$verb" in
    close) printf CLOSED >"$D/$num/state" ;;
    edit) [ "$has_body" = 0 ] || printf '%s' "$body" >"$D/$num/body" ;;
    comment)
      set -- "$D/$num/comments/"*; [ -e "$1" ] || shift
      printf '%s' "$body" >"$D/$num/comments/$(printf '%03d' "$(($# + 1))")" ;;
  esac
  exit 0
fi
jq=""
prev=""
for a in "$@"; do case "$prev" in --jq|-q) jq="$a" ;; esac; prev="$a"; done
known() { [ -d "$D/$num" ] && [ ! -e "$D/$num/unreadable" ]; }
case "$all" in
  "auth status"*) exit 0 ;;
  *projectsV2*) echo 0; exit 0 ;;
esac
if [ "$1 ${2:-}" = "issue view" ]; then
  known || { echo "GraphQL: Could not resolve to an issue" >&2; exit 1; }
  case "$jq" in
    .state) cat "$D/$num/state"; exit 0 ;;
    .body) cat "$D/$num/body"; echo; exit 0 ;;
    *issue-close-sentinel*) exit 0 ;;
  esac
elif [ "$1" = api ]; then
  case "$all" in
    *"/sub_issues"*"open:"*)
      num="${2%/sub_issues}"; num="${num##*/}"; open=0; total=0
      known || exit 1
      while read -r child; do
        [ -n "$child" ] || continue
        total=$((total + 1))
        [ "$(cat "$D/$child/state")" = CLOSED ] || open=$((open + 1))
      done <"$D/$num/children"
      printf '{"open":%s,"total":%s}\n' "$open" "$total"; exit 0 ;;
    *"any(.labels"*)
      num="${2##*/}"
      known || exit 1
      if grep -qx meta "$D/$num/labels"; then echo true; else echo false; fi; exit 0 ;;
    api\ graphql\ *"parent { number }"*".parent.number"*)
      num="${all#*issue(number: }"; num="${num%%)*}"
      known || exit 1
      cat "$D/$num/parent"; exit 0 ;;
  esac
fi
exec node "__RESPONDER__" "$@"
STUB
  local text
  text="$(cat "$GHBIN/gh")"
  printf '%s\n' "${text/__RESPONDER__/$(np "$KIT_LIB/gh-responder.js")}" >"$GHBIN/gh"
  chmod +x "$GHBIN/gh" "$GHBIN/git"
  export PATH="$GHBIN:$PATH"
}

# kit_repo — main holds one rename, one removal, and two reportable tests that leave a marker.
kit_repo() {
  local real_git="$1" i
  mkdir -p "$REPO/bin" "$REPO/tests/bin"
  for i in 1 2 3 4 5 6 7 8; do printf '# alpha line %s\n' "$i"; done >"$REPO/bin/old-tool.sh"
  for i in 1 2 3 4 5 6 7 8; do printf 'bravo=%s\n' "$i"; done >"$REPO/bin/gone-tool.sh"
  printf 'echo app\n' >"$REPO/bin/app.sh"
  for i in on off; do
    printf 'touch "$(dirname "$0")/../../ran-%s"\necho "PASS: reported"\n' "$i" >"$REPO/tests/bin/reported-$i.sh"
  done
  "$real_git" init -q -b main "${REPO:?}"
  "$real_git" -C "${REPO:?}" config core.hooksPath /dev/null
  "$real_git" -C "${REPO:?}" config core.autocrlf false
  "$real_git" -C "${REPO:?}" config user.email t@example.com
  "$real_git" -C "${REPO:?}" config user.name t
  "$real_git" -C "${REPO:?}" remote add origin "https://github.com/$SLUG.git"
  "$real_git" -C "${REPO:?}" add -A
  "$real_git" -C "${REPO:?}" commit -q --no-verify -m start
  "$real_git" -C "${REPO:?}" mv bin/old-tool.sh bin/new-tool.sh
  "$real_git" -C "${REPO:?}" rm -q bin/gone-tool.sh
  "$real_git" -C "${REPO:?}" commit -q --no-verify -m move
  "$real_git" -C "${REPO:?}" rev-parse HEAD >"$TMPDIR_BASE/head"
}

# close_batch <scenario> [extra args...] — writes out, err and rc into the scenario dir. The cwd is
# not the repo, so only --repo-root can lead the run to it. A faults.js of the scenario is loaded into
# every node of the run.
close_batch() {
  local d="$MIXED_BASE/scn/$1" rc=0
  shift
  ( [ ! -e "$d/faults.js" ] || export NODE_OPTIONS="${NODE_OPTIONS:-} --require $d/faults.js"
    cd "$TMPDIR_BASE" && F2708_SCN="$d" AGENTS_MAIN_ROOT="$SHADOW" run_with_timeout 110 \
      bash "$SHADOW/bin/sweep-issues/close-batch.sh" --repo "$SLUG" --repo-root "$REPO" \
      --session "$SID" --store-dir "$d/store" "$@" ) >"$d/out" 2>"$d/err" </dev/null || rc=$?
  echo "$rc" >"$d/rc"
}

# close_batches <scenario...> — one run per scenario, all at once.
close_batches() {
  local name
  for name in "$@"; do
    close_batch "$name" &
  done
  wait
}

# in_scenario <name> — points the assertions below at that scenario.
in_scenario() {
  SCN="$MIXED_BASE/scn/$1"
  STORE="$SCN/store/${SLUG/\//__}"
  touch "$SCN/writes.log" "$SCN/out" "$SCN/err"
}

ok() {
  local label="$1"; shift
  if "$@"; then pass "$label"; else fail "$label" "$(kit_context)"; fi
}
check_eq() {
  if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3] $(kit_context)"; fi
}
kit_context() {
  local text
  text="rc=$(cat "$SCN/rc" 2>/dev/null) err=$(tail -n 2 "$SCN/err" 2>/dev/null)"
  printf '%s' "${text//$'\n'/ / }"
}

# writes_for <N> — the write attempts that name issue N, in order.
writes_for() { grep -E "^(gh issue [a-z]+ $1( |\$)|helper .* $1( |\$))" "$SCN/writes.log"; }
# no_writes_for <N> — the log holds writes, and none of them names issue N.
no_writes_for() { [ -s "$SCN/writes.log" ] && [ -z "$(writes_for "$1")" ]; }
wrote() { grep -qE "$1" "$SCN/writes.log"; }
# not_wrote <re> — the log holds writes, and none of them matches.
not_wrote() { [ -s "$SCN/writes.log" ] && ! wrote "$1"; }
out_has() { grep -qE "$1" "$SCN/out"; }
issue_field() { cat "$SCN/issues/$1/$2" 2>/dev/null; }
issue_state() { check_eq "$1" "$3" "$(issue_field "$2" state)"; }
candidate_gone() { [ -d "$STORE/candidates" ] && [ ! -e "$STORE/candidates/$1.json" ]; }

# candidate_is <label> <N> <want> [expr] — expr reads the candidate as `c`; the default is c.state.
candidate_is() {
  local got
  got="$(node -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(String(eval(process.argv[2])))' \
    "$STORE/candidates/$2.json" "${4:-c.state}" 2>/dev/null)" || got="no-candidate"
  check_eq "$1" "$3" "$got"
}
