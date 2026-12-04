# shellcheck shell=bash
# Shared helpers and fixture repos for tests/bin/feature-2473-commit-path.sh.
# Sourced by the entry script after harness_isolate pinned the state/plans dirs.

CMA="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/migration/commit-migration-artifacts.sh"
RS="$SCRIPT_CHECKOUT_ROOT/bin/repo-settings"
MN="$SCRIPT_CHECKOUT_ROOT/bin/migrate-needs"
RIS_REL="skills/migrate-tracker/scripts/run-issue-setup.sh"
TESTS_JSON='{"categorization":"flat","testHarness":"off","caseMarker":"off"}'
DONE_JSON='{"tests":{"dir":"tests","categorization":"flat","testHarness":"off","caseMarker":"off"},"migrate":{"tracker":"done","issues":"done"}}'

# gh / glab must never be reached: the board check below is a mock preflight.
MOCK_BIN="$TMPBASE/mock-bin"
mkdir -p "$MOCK_BIN"
for tool in gh glab; do
  printf '#!/usr/bin/env bash\nprintf "%%s %%s\\n" "%s" "$*" >>"%s/forge.log"\nexit 1\n' "$tool" "$TMPBASE" >"$MOCK_BIN/$tool"
  chmod +x "$MOCK_BIN/$tool"
done
export PATH="$MOCK_BIN:$PATH"

# fx <name> — repo on branch main, origin url github o/r, pushurl a bare repo; first commit pushed.
fx() {
  local d="$TMPBASE/$1"
  git init -q --bare "$d.git"
  harness_git_init "$d"
  git -C "$d" checkout -q -b main
  git -C "$d" remote add origin https://github.com/o/r.git
  git -C "$d" config remote.origin.pushurl "$d.git"
  git -C "$d" config user.name t
  git -C "$d" config user.email t@example.com
  git -C "$d" config core.autocrlf false
  mkdir -p "$d/.github"
  printf 'labels: []\n' >"$d/.github/labels.yml"
  printf 'fixture\n' >"$d/README"
  git -C "$d" add -A
  git -C "$d" commit -q --no-verify -m init
  git -C "$d" push -q origin main 2>/dev/null
  printf '%s' "$d"
}
count() { git -C "$1" rev-list --count HEAD; }
head_files() { git -C "$1" show --name-only --format= HEAD | tr -d '\r' | sed '/^$/d' | tr '\n' ' ' | sed 's/ $//'; }
subject() { git -C "$1" log -1 --format=%s; }
pushed() { [ "$(git -C "$1.git" rev-parse main 2>/dev/null)" = "$(git -C "$1" rev-parse HEAD)" ]; }
# head_json <repo> <js-expression over j> — exit 0 when HEAD's .agents.json satisfies it.
head_json() {
  git -C "$1" show HEAD:.agents.json 2>/dev/null |
    node -e 'let s="";process.stdin.on("data",(c)=>s+=c).on("end",()=>{let j;try{j=JSON.parse(s)}catch(e){process.exit(1)}process.exit((new Function("j","return "+process.argv[1]))(j)?0:1)})' "$2"
}
dirty() { git -C "$1" status --porcelain -- "$2" | tr -d '\r'; }
# committed_clean <repo> — .agents.json is tracked at HEAD and has no pending change.
committed_clean() { git -C "$1" cat-file -e HEAD:.agents.json 2>/dev/null && [ -z "$(dirty "$1" .agents.json)" ]; }
check() { if eval "$2"; then pass "$1"; else fail "$1" "${3:-}"; fi; }

# A fake checkout holding the real bin/ and hooks/ and the migrate-tracker skill, with a mock board
# check (preflight --check-project answers GH_MOCK_PROJECT_RC).
FAKE="$TMPBASE/fake-checkout"
ris_ready() {
  [ -f "$SCRIPT_CHECKOUT_ROOT/$RIS_REL" ] || return 1
  [ -d "$FAKE" ] && return 0
  mkdir -p "$FAKE/skills" "$FAKE/.github"
  cp -R "$SCRIPT_CHECKOUT_ROOT/bin" "$SCRIPT_CHECKOUT_ROOT/hooks" "$FAKE/"
  cp -R "$SCRIPT_CHECKOUT_ROOT/skills/migrate-tracker" "$FAKE/skills/"
  : >"$FAKE/.github/labels.yml"
  printf '#!/usr/bin/env bash\ncase "$*" in *--check-project*) exit "${GH_MOCK_PROJECT_RC:-0}" ;; *) exit 0 ;; esac\n' >"$FAKE/bin/github-issues/issue-create-preflight.sh"
  chmod +x "$FAKE/bin/github-issues/issue-create-preflight.sh"
}
NO_RIS="$RIS_REL does not exist yet"
