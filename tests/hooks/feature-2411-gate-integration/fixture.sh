# shellcheck shell=bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2411-gate-integration" ] || { echo "run through the feature-2411-gate-integration entry" >&2; exit 1; }
# Paths, helpers and the template repo shared by both feature-2411-gate-integration*.sh entries.
# The entry sets TMPBASE and pins its isolation before it sources this file.

HOOKS_DIR="$SCRIPT_CHECKOUT_ROOT/hooks"
SETTINGS_JSON="$SCRIPT_CHECKOUT_ROOT/settings.json"
BLOCKED_LINE="Commit blocked: new test file(s) fail the case-marker gate."

# fixture_die <step> — a failed setup step ends the test, so no later case can pass on it.
fixture_die() {
  fail "fixture setup" "$1"
  exit 1
}

NEUTRAL_CWD="$TMPBASE/neutral"
BODIES="$TMPBASE/bodies"
EMPTY_ROOT="$TMPBASE/agents-config"
mkdir -p "$NEUTRAL_CWD" "$BODIES" "$EMPTY_ROOT" || fixture_die "mkdir scratch directories"

# lang_set <id> <stem> — LF the test file name, LBODY the body name prefix, LREQ the command
# the language's case reader runs under.
lang_set() {
  case "$1" in
    bash) LF="$2.sh"; LBODY="sh"; LREQ="bash" ;;
    pester) LF="$2.Tests.ps1"; LBODY="pester"; LREQ="pwsh" ;;
    pytest) LF="test_$2.py"; LBODY="pytest"; LREQ="uv" ;;
    js) LF="$2.js"; LBODY="js"; LREQ="node" ;;
    *) LF=""; LBODY=""; LREQ="" ;;
  esac
}

# has <label> <haystack> <fixed-string>
has() {
  case "$2" in
    *"$3"*) pass "$1: has [$3]" ;;
    *) fail "$1" "lacks [$3]: $(printf '%s' "$2" | tr '\n' ' ')" ;;
  esac
}

# The fixture repo: HEAD carries one helper library stub per language and the sources the
# bodies name. Its hooks stay off (harness_git_init) until a commit case arms its own copy.
TEMPLATE="$TMPBASE/template"
harness_git_init "$TEMPLATE" || fixture_die "git init template"
git -C "${TEMPLATE:?}" config --get core.hooksPath >/dev/null || fixture_die "template core.hooksPath unset"
git -C "${TEMPLATE:?}" config user.email t@example.com || fixture_die "git config user.email"
git -C "${TEMPLATE:?}" config user.name t || fixture_die "git config user.name"
git -C "${TEMPLATE:?}" config core.autocrlf false || fixture_die "git config core.autocrlf"
git -C "${TEMPLATE:?}" config commit.gpgsign false || fixture_die "git config commit.gpgsign"
mkdir -p "$TEMPLATE/tests/lib" "$TEMPLATE/tests/hooks" "$TEMPLATE/bin" || fixture_die "mkdir template directories"
for _ext in sh ps1 py js; do
  for _f in "tests/lib/harness.$_ext" "bin/a.$_ext" "bin/b.$_ext"; do
    printf '\n' > "$TEMPLATE/$_f" || fixture_die "write template $_f"
  done
done
git -C "${TEMPLATE:?}" add -A >/dev/null 2>&1 || fixture_die "git add template"
git -C "${TEMPLATE:?}" update-index --chmod=+x -- tests/lib/harness.sh bin/a.sh bin/b.sh >/dev/null 2>&1 || fixture_die "git update-index template"
git -C "${TEMPLATE:?}" commit -q -m init >/dev/null 2>&1 || fixture_die "git commit template"
git -C "${TEMPLATE:?}" remote add origin https://example.invalid/gate-fixture.git || fixture_die "git remote add template"
