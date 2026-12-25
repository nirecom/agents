#!/usr/bin/env bash
# tests/bin/feature-2473-select-tests-categories/tl3-relevance-selection.sh
# Tests: bin/select-tests.sh
# Tags: TL2, bin, select-tests, tl3, test-selection, scope:issue-specific
# Issue #3333: with RUN_TL3 on, bin/select-tests.sh adds only the TL3 tests the diff can break, as
# bin/lib/tl3-relevance.js answers; without a usable answer it adds all of them and says so once.
# TL3 gap: the TL3 set picked for a real PR of this repo. The PR's before/after comparison shows it.
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2473-select-tests-categories" ] || { echo "run through the feature-2473-select-tests-categories entry" >&2; exit 1; }

REL_JSON='{"tests":{"dir":"tests","categorization":"by-target","categories":[{"dir":"bin","covers":["bin"]},{"dir":"hooks","covers":["hooks"]}],"supportDirs":["lib"],"testHarness":"off","caseMarker":"off"}}'
REL_ALPHA="FIX:tests/bin/TL3-alpha-probe.sh "
REL_BETA="FIX:tests/bin/TL3-beta-probe.sh "
REL_GAMMA="FIX:tests/hooks/TL3-gamma-probe.js "
REL_ALL="$REL_ALPHA$REL_BETA$REL_GAMMA"

# rel_repo <name> <changed-file> — alpha and gamma declare target-one, which requires shared-dep; beta
# declares target-two. No changed file shares a stem with a TL3 name, so only the TL3 step can list one.
rel_repo() {
  local dir="$TMPBASE/rel-${1:?rel_repo: name}"
  harness_git_init "$dir"
  git -C "${dir:?}" config core.autocrlf false
  mkdir -p "$dir/hooks" "$dir/src" "$dir/tests/bin" "$dir/tests/hooks"
  printf '%s\n' "$REL_JSON" >"$dir/.agents.json"
  echo 'module.exports = require("./shared-dep");' >"$dir/hooks/target-one.js"
  echo 'module.exports = 2;' | tee "$dir/hooks/target-two.js" "$dir/hooks/shared-dep.js" >"$dir/src/other.js"
  printf '#!/usr/bin/env bash\n# Tests: hooks/target-one.js\n# Tags: TL3\n' >"$dir/tests/bin/TL3-alpha-probe.sh"
  printf '#!/usr/bin/env bash\n# Tests: hooks/target-two.js\n# Tags: TL3\n' >"$dir/tests/bin/TL3-beta-probe.sh"
  printf '// Tests: hooks/target-one.js\n// Tags: TL3\n' >"$dir/tests/hooks/TL3-gamma-probe.js"
  git -C "${dir:?}" add -A
  git -C "${dir:?}" -c user.email=t@example.com -c user.name=t commit -q -m base
  git -C "${dir:?}" branch -f base HEAD
  echo '// change' >>"$dir/$2"
  git -C "${dir:?}" add -A
  git -C "${dir:?}" -c user.email=t@example.com -c user.name=t commit -q -m head
}

# rel_checkout <name> — a selector checkout of its own; a case adds bin/lib/tl3-relevance.js or leaves it out.
rel_checkout() {
  local root="$TMPBASE/rel-checkout-${1:?rel_checkout: name}"
  install_repo_settings "$root" "$SCRIPT_CHECKOUT_ROOT" "$REL_JSON" || fail "fixture" "repo settings install failed"
  cp "$SCRIPT_CHECKOUT_ROOT/bin/select-tests.sh" "$root/bin/"
  cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/select-tests-stem.sh" "$root/bin/lib/"
  # shellcheck disable=SC2016
  printf '%s\n' 'tlr_load() { return 0; }' 'tlr_list_dir() { find "$1" -maxdepth 1 -type f; }' >"$root/bin/lib/test-language-registry.sh"
  # shellcheck disable=SC2016
  printf '#!/usr/bin/env bash\n[ "${RUN_TL3:-off}" = off ]\n' >"$root/bin/get-config-var"
  chmod +x "$root/bin/get-config-var"
}

# rel_start <label> <selector-checkout> <repo> <RUN_TL3> — one selector run in the background.
rel_start() {
  local out="$TMPBASE/rel-run-$1"
  (
    rc=0
    cd "$TMPBASE/rel-$3" || exit 1
    RUN_TL3="$4" run_with_timeout 60 bash "$2/bin/select-tests.sh" base >"$out.out" 2>"$out.err" || rc=$?
    echo "$rc" >"$out.rc"
  ) &
}

# rel_assert <label> <repo> <want-selection> [<want-stderr-lines>] — exit 0, exactly <want>, each once.
rel_assert() {
  local out="$TMPBASE/rel-run-$1" fix
  fix="$(np "$(cd "$TMPBASE/rel-$2" && pwd -P)")"
  assert_eq "$1 exit: $(cat "$out.rc" 2>/dev/null)" "$1 exit: 0"
  assert_eq "$1 selection: $(tag_file "$fix" "$out.out" | LC_ALL=C sort | tr '\n' ' ')" "$1 selection: $3"
  [ $# -lt 4 ] || assert_eq "$1 stderr lines: $(grep -c . "$out.err")" "$1 stderr lines: $4"
}

rel_repo unrelated src/other.js
rel_repo dependency hooks/shared-dep.js
rel_repo direct hooks/target-two.js

rel_checkout no-helper
rel_checkout failing-helper
cat >"$TMPBASE/rel-checkout-failing-helper/bin/lib/tl3-relevance.js" <<'JS'
const lines = require("fs").readFileSync(0, "utf8").split("\n").filter((l) => l.startsWith("candidate\t"));
process.stdout.write(lines[0].slice(10) + "\n");
process.exitCode = 3;
JS
rel_checkout answering-helper
cat >"$TMPBASE/rel-checkout-answering-helper/bin/lib/tl3-relevance.js" <<'JS'
const fs = require("fs");
const path = require("path");
const lines = fs.readFileSync(0, "utf8").split("\n").filter(Boolean);
const kinds = ["diff", "candidate"].map((k) => k + "=" + lines.filter((l) => l.startsWith(k + "\t")).length);
const other = lines.filter((l) => !/^(diff|candidate)\t./.test(l)).length;
const root = fs.existsSync(path.join(process.argv[2], ".agents.json"));
const diff = lines.filter((l) => l.startsWith("diff\t")).map((l) => l.slice(5)).join(",");
fs.appendFileSync(path.join(__dirname, "calls.log"), `${kinds.join(" ")} other=${other} root=${root} ${diff}\n`);
process.stdout.write(lines.find((l) => l.endsWith("TL3-beta-probe.sh")).slice(10) + "\n");
JS

rel_start on-unrelated "$SCRIPT_CHECKOUT_ROOT" unrelated on
rel_start on-dependency "$SCRIPT_CHECKOUT_ROOT" dependency on
rel_start on-direct "$SCRIPT_CHECKOUT_ROOT" direct on
rel_start off-direct "$SCRIPT_CHECKOUT_ROOT" direct off
rel_start no-helper "$TMPBASE/rel-checkout-no-helper" unrelated on
rel_start no-helper-off "$TMPBASE/rel-checkout-no-helper" direct off
rel_start failing-helper "$TMPBASE/rel-checkout-failing-helper" unrelated on
rel_start answering-helper "$TMPBASE/rel-checkout-answering-helper" unrelated on
wait

case_begin "tl3-on-unrelated-diff-adds-no-tl3" "bin/select-tests.sh"
rel_assert on-unrelated unrelated ""
case_end

case_begin "tl3-on-related-diff-adds-only-the-related-tl3" "bin/select-tests.sh"
rel_assert on-dependency dependency "$REL_ALPHA$REL_GAMMA"
rel_assert on-direct direct "$REL_BETA"
case_end

case_begin "tl3-off-adds-no-tl3-for-a-related-diff" "bin/select-tests.sh"
rel_assert off-direct direct ""
rel_assert no-helper-off direct "" 0
case_end

case_begin "tl3-missing-helper-adds-every-tl3-with-one-notice" "bin/select-tests.sh"
rel_assert no-helper unrelated "$REL_ALL" 1
case_end

case_begin "tl3-failing-helper-adds-every-tl3-once-with-one-notice" "bin/select-tests.sh"
rel_assert failing-helper unrelated "$REL_ALL" 1
case_end

case_begin "tl3-helper-gets-the-diff-and-candidates-in-one-call" "bin/select-tests.sh"
rel_assert answering-helper unrelated "$REL_BETA" 0
calls="$(cat "$TMPBASE/rel-checkout-answering-helper/bin/lib/calls.log" 2>/dev/null)"
assert_eq "calls: $calls" "calls: diff=1 candidate=3 other=0 root=true src/other.js"
case_end
