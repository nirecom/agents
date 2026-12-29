# tests/bin/feat-2529-glossary-ledger-tag/format-names.sh
# T8-12: LEDGER_FORMAT_OF_STEP names the four real ledger formats, stepOfLedgerFormat
# inverts it (null for step names and for security-plan). That the rescan reads each format
# through this map: core-four-formats.sh, and the argument table of feature-3314-ledger-rescan.js.

LT_SCOPE="$LT_AGENTS_N/hooks/workflow-state/glossary-check/scope.js"
map="$(run_with_timeout 30 node -e '
  const m = require(process.argv[1]);
  const f = m.LEDGER_FORMAT_OF_STEP || {};
  const keys = Object.keys(f).sort().map((k) => k + "=" + f[k]).join(",");
  const inv = ["outline-plan","detail-plan","test-review","review-security-shared","outline","detail","review_tests","security-plan"]
    .map((x) => x + ">" + String(typeof m.stepOfLedgerFormat === "function" ? m.stepOfLedgerFormat(x) : "NOFN")).join(",");
  process.stdout.write(keys + "\n" + inv);
' "$LT_SCOPE" 2>&1 | tr -d '\r')"
lt_eq "LEDGER_FORMAT_OF_STEP maps the four ledger steps" \
  "detail=detail-plan,outline=outline-plan,review_security=review-security-shared,review_tests=test-review" "$(printf '%s\n' "$map" | sed -n 1p)"
lt_eq "stepOfLedgerFormat inverts it and returns null otherwise" \
  "outline-plan>outline,detail-plan>detail,test-review>review_tests,review-security-shared>review_security,outline>null,detail>null,review_tests>null,security-plan>null" \
  "$(printf '%s\n' "$map" | sed -n 2p)"

# The names are the ones the producers already use.
fp="$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/format-params.sh"
for name in outline-plan detail-plan test-review; do
  if grep -qE "(^|[|( ])${name}([|)]|$)" "$fp"; then pass "format-params.sh knows $name"
  else fail "format-params.sh knows $name" "not found in $fp"; fi
done
if grep -qF "review-security-shared" "$SCRIPT_CHECKOUT_ROOT/bin/lib/concern-ledger/core.sh"; then pass "core.sh knows review-security-shared"
else fail "core.sh knows review-security-shared"; fi
