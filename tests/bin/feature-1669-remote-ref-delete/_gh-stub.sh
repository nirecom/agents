#!/usr/bin/env bash
# _gh-stub.sh — the #1669 fake gh (not a test); _lib.sh installs it as <bin>/gh. State lives in
# $GH_STUB_DIR: repo.json / pr.json / ref.json answers, and flag files that turn a call into a
# failure — repo_view.fail, pr_view.fail, ref_404, ref_500, delete.fail. A successful ref DELETE
# touches ref.deleted, after which the ref GET answers 404 (the real forge's idempotency shape).
# Every argv goes to calls.log and its working directory to cwd.log; an unrecognized call exits 2
# so a missed path is visible.
d="${GH_STUB_DIR:?GH_STUB_DIR unset}"
argv="$*"
printf '%s\n' "$argv" >> "$d/calls.log"
pwd >> "$d/cwd.log"

jq_expr=""
method="GET"
args=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --jq|-q) jq_expr="${2-}"; shift 2 ;;
    --jq=*) jq_expr="${1#--jq=}"; shift ;;
    -X|--method) method="${2-}"; shift 2 ;;
    --method=*) method="${1#--method=}"; shift ;;
    -X*) method="${1#-X}"; shift ;;
    --json) shift 2 ;;
    --json=*) shift ;;
    -H|--header) shift 2 ;;
    --silent|-i|--include) shift ;;
    *) args+=("$1"); shift ;;
  esac
done

# emit <file> — the answer, filtered through --jq when one was given.
emit() {
  if [ -z "$jq_expr" ]; then
    cat "$1"
    return 0
  fi
  node "$GH_STUB_JQ" "$jq_expr" < "$1"
  local rc=$?
  if [ "$rc" -eq 3 ] && command -v jq >/dev/null 2>&1; then
    jq -r "$jq_expr" < "$1"
    return $?
  fi
  return "$rc"
}

case "${args[0]-} ${args[1]-}" in
  "repo view")
    if [ -e "$d/repo_view.fail" ]; then echo "gh: Server Error (HTTP 500)" >&2; exit 1; fi
    emit "$d/repo.json"
    exit $?
    ;;
  "pr view")
    if [ -e "$d/pr_view.fail" ]; then echo "gh: Could not resolve to a PullRequest (HTTP 404)" >&2; exit 1; fi
    emit "$d/pr.json"
    exit $?
    ;;
esac

if [ "${args[0]-}" = "api" ]; then
  ep="${args[1]-}"
  ep="${ep#/}"
  m="$(printf '%s' "$method" | tr '[:lower:]' '[:upper:]')"
  case "$m:$ep" in
    DELETE:repos/*/git/refs/heads/*)
      printf '%s\n' "$ep" >> "$d/deleted.log"
      if [ -e "$d/delete.fail" ]; then echo "gh: Unprocessable Entity (HTTP 422)" >&2; exit 1; fi
      : > "$d/ref.deleted"
      exit 0
      ;;
    GET:repos/*/git/ref/heads/*|GET:repos/*/git/refs/heads/*)
      if [ -e "$d/ref.deleted" ] || [ -e "$d/ref_404" ]; then echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi
      if [ -e "$d/ref_500" ]; then echo "gh: Server Error (HTTP 500)" >&2; exit 1; fi
      emit "$d/ref.json"
      exit $?
      ;;
  esac
fi

echo "gh stub: unsupported: $argv" >&2
exit 2
