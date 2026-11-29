#!/usr/bin/env bash
# tests/bin/feature-2685-language-dir-expansion.sh
# Tests: bin/lib/test-route-destination/language.sh, hooks/lib/test-gates/code-language.js
# Tags: TL2, bin, test-route-destination, test-language-registry, scope:issue-specific, test-lang-exception:symmetry
# #2685 S3: the bash side's directory expansion and path classes equal the JS side's. For one
# fixture repo, trl_query_languages (TRL_LANGS) and TRL_UNSUPPORTED_PATHS must match
# tokenLanguages and classifyPath, and both must match the expected value written here.
# TL3 gap (what this test does NOT catch):
# - bash 3.2 on a real macOS host (this runs on the host's bash)
# - directories large enough for the ls-files read loop to cost time
# Mitigation: the macOS CI lane runs this file under /bin/bash 3.2.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP: node not available"
  exit 77
fi

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPBASE/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID CLAUDE_PROJECT_DIR

CO_M="$(np "$SCRIPT_CHECKOUT_ROOT")"
REPO="$TMPBASE/repo"
mkdir -p "$REPO"
harness_git_init "$REPO"
git -C "$REPO" config user.email t@example.com
git -C "$REPO" config user.name t
git -C "$REPO" config core.autocrlf false
# fx <path> <line>... — writes a fixture file.
fx() {
  local p="$REPO/$1"
  shift
  mkdir -p "$(dirname "$p")"
  printf '%s\n' "$@" >"$p"
}
fx lib/only-js/a.js 'module.exports = 1;'
fx lib/only-js/b.mjs 'export default 1;'
fx lib/mixed/a.js 'module.exports = 1;'
fx lib/mixed/z.sh 'echo z'
fx bin/nodetool '#!/usr/bin/env node' 'console.log(1);'
fx bin/rubytool '#!/usr/bin/env ruby' 'puts 1'
fx lib/r/x.rb 'puts 1'
fx lib/x.xyz 'data'
fx lib/docs-only/a.md '# a'
fx lib/docs-only/b.txt 'b'
# Boundary rows the JS-side test also holds: an unlisted extension with an unregistered shebang
# (unsupported, though bash reads shebangs only of extensionless names today), an extension that
# outranks a node shebang, and a name with neither (non-code).
fx lib/tool.xyz '#!/usr/bin/env ruby' 'puts 1'
fx lib/odd.sh '#!/usr/bin/env node' 'console.log(1);'
fx bin/plaintext 'just text'
# A tracked name with a space: the ls-files -z read loop must not split it.
fx "lib/sp/a b.js" 'module.exports = 1;'
git -C "$REPO" add -A
git -C "$REPO" commit -q -m fixture
fx lib/untracked-only/u.js 'module.exports = 1;'
REPO_M="$(np "$REPO")"

# bash_side <token> — "<TRL_LANGS>|<sorted unsupported paths, comma-joined>" from the bash side.
BASH_PROBE=""
IFS= read -r -d '' BASH_PROBE <<'SH' || true
. "$1/bin/lib/test-language-registry.sh" || exit 97
. "$1/bin/lib/test-route-destination.sh" || exit 98
TRD_ROOT="$2"
trl_query_languages "$3" || exit 99
u="${TRL_UNSUPPORTED_PATHS-unset}"
printf "%s|%s" "$TRL_LANGS" "$(printf "%s\n" "$u" | grep . | sort | paste -sd, -)"
SH
bash_side() {
  run_with_timeout 120 bash -c "$BASH_PROBE" _ "$CO_M" "$REPO_M" "$1" 2>"$TMPBASE/bash.err"
}

# js_side <token> — the same pair from tokenLanguages / classifyPath; a dir is classified by
# its tracked files (listed here with ls-files, the oracle's own expansion).
JS_PROBE=""
IFS= read -r -d '' JS_PROBE <<'JS' || true
const [co, root, tok] = process.argv.slice(1);
const { execFileSync } = require("child_process");
try {
  const c = require(co + "/hooks/lib/test-gates/code-language.js");
  const files = execFileSync("git", ["-C", root, "ls-files", "--", tok], { encoding: "utf8" }).split("\n").filter(Boolean);
  const un = files.filter((f) => c.classifyPath(f, { root }) === "unsupported").sort();
  process.stdout.write(c.tokenLanguages(tok, { root }).join(",") + "|" + un.join(","));
} catch (e) {
  process.stdout.write("ERR:" + String(e.message).split("\n")[0]);
}
JS
js_side() {
  run_with_timeout 120 node -e "$JS_PROBE" "$CO_M" "$REPO_M" "$1" 2>"$TMPBASE/js.err"
}

# parity <label> <token> <expected> — bash = expected and JS = expected.
parity() {
  local b j
  b="$(bash_side "$2")"
  j="$(js_side "$2")"
  assert_eq "$1 bash side=$b" "$1 bash side=$3"
  assert_eq "$1 js side=$j" "$1 js side=$3"
}

case_begin "js-only-directory" "bin/lib/test-route-destination/language.sh"
parity "js-only dir" lib/only-js "js|"
case_end

case_begin "mixed-directory-union" "bin/lib/test-route-destination/language.sh"
# a.js sorts before z.sh; the union still follows registry id order (bash before js).
parity "mixed sh+js dir" lib/mixed "bash,js|"
case_end

case_begin "extensionless-node-shebang" "bin/lib/test-route-destination/language.sh"
parity "extensionless node shebang" bin/nodetool "js|"
case_end

case_begin "unregistered-shebang-unsupported" "bin/lib/test-route-destination/language.sh"
parity "ruby shebang" bin/rubytool "|bin/rubytool"
parity "bin dir holding node and ruby tools" bin "js|bin/rubytool"
case_end

case_begin "listed-extension-unsupported" "bin/lib/test-route-destination/language.sh"
parity ".rb without shebang" lib/r/x.rb "|lib/r/x.rb"
parity "dir holding only .rb" lib/r "|lib/r/x.rb"
case_end

case_begin "unlisted-extension-non-code" "bin/lib/test-route-destination/language.sh"
parity ".xyz without shebang" lib/x.xyz "|"
case_end

case_begin "non-code-only-directory" "bin/lib/test-route-destination/language.sh"
parity "md+txt dir" lib/docs-only "|"
case_end

case_begin "untracked-only-directory" "bin/lib/test-route-destination/language.sh"
parity "untracked-only dir" lib/untracked-only "|"
case_end

case_begin "classification-boundaries" "bin/lib/test-route-destination/language.sh"
parity "unlisted ext + unregistered shebang" lib/tool.xyz "|lib/tool.xyz"
parity "extension outranks node shebang" lib/odd.sh "bash|"
parity "no extension, no shebang" bin/plaintext "|"
# lib holds every lib/ row above; the untracked lib/untracked-only/u.js stays out.
parity "lib dir holding the boundary rows" lib "bash,js|lib/r/x.rb,lib/tool.xyz"
parity "bin dir with a plaintext file" bin "js|bin/rubytool"
case_end

case_begin "space-in-tracked-name" "bin/lib/test-route-destination/language.sh"
parity "dir holding 'a b.js'" lib/sp "js|"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
