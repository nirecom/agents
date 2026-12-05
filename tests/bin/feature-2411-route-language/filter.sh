# The language filter on append candidates (#2411), read from runs without --with-language:
# the filter does not depend on the flag. Sourced by tests/bin/feature-2411-route-language.sh.
# Python queries: the -python*.sh siblings; a missing runtime: the -runtime.sh sibling.
# shellcheck shell=bash

echo ""
echo "=== filter: candidates by language ==="

case_begin "single-language-appends-only-to-a-test-in-it" "bin/lib/test-route-destination.sh"
expect "--sources src/one.js" "$(row "$N_SRC" 2)" append exact "$T/single_js.js"
expect "--test-file $T/single_js.sh" "$(row "$N_TF" 2)" append exact "$T/single_js.js"
expect "--test-file $T/single_js.js" "$(row "$N_TF" 3)" new no-candidate "-"
case_end

case_begin "single-language-with-only-bash-tests-is-new" "bin/lib/test-route-destination.sh"
expect "--sources src/two.js" "$(row "$N_SRC" 3)" new no-candidate "-"
expect "--test-file $T/only_bash.sh" "$(row "$N_TF" 4)" new no-candidate "-"
case_end

case_begin "several-languages-keep-tests-in-those-languages" "bin/lib/test-route-destination.sh"
expect "--sources src/m.sh,src/m.js" "$(row "$N_SRC" 4)" append exact "$T/multi.js,$T/multi.sh"
expect "--test-file $T/multi.Tests.ps1" "$(row "$N_TF" 5)" append exact "$T/multi.js,$T/multi.sh"
expect "--test-file $T/multi.sh" "$(row "$N_TF" 6)" append exact "$T/multi.js"
case_end

case_begin "several-languages-third-language-test-is-not-a-destination" "bin/lib/test-route-destination.sh"
expect "--sources src/p.sh,src/p.js" "$(row "$N_SRC" 5)" new no-candidate "-"
expect "--test-file $T/ponly.Tests.ps1" "$(row "$N_TF" 7)" new no-candidate "-"
case_end

case_begin "unsupported-query-is-not-filtered-by-language" "bin/lib/test-route-destination.sh"
expect "--sources docs/v.md" "$(row "$N_SRC" 6)" append exact "$T/docv.js,$T/docv.sh"
expect "--test-file $T/docv.sh" "$(row "$N_TF" 8)" append exact "$T/docv.js"
case_end

case_begin "mixed-query-filters-by-the-code-language" "bin/lib/test-route-destination.sh"
expect "--sources src/x.js,docs/x.md" "$(row "$N_SRC" 7)" append exact "$T/mix.js"
expect "--test-file $T/mix.sh" "$(row "$N_TF" 9)" append exact "$T/mix.js"
case_end
