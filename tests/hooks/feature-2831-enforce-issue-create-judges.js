"use strict";
// Tests: hooks/enforce-issue-create/forge-calls.js, hooks/enforce-issue-create/scripts.js
// Tags: TL1, hook, issue-create, enforce, scope:issue-specific
// #2831: the two judges the enforce-issue-create classifier delegates to, required directly.
// Rows here are the boundaries the hook-level file (feature-2831-enforce-issue-create.js) does
// not reach: attached flag forms, endpoint spellings, fail-closed reads, and malformed arguments.
// Tokens are {value, raw} as the command parser hands them over; tok() makes raw === value.

const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const ROOT = path.resolve(__dirname, "..", "..");
const { judgeForgeCall, hasIncidentLabel } = require(path.join(ROOT, "hooks", "enforce-issue-create", "forge-calls"));
const { judgeScript } = require(path.join(ROOT, "hooks", "enforce-issue-create", "scripts"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2831-judges-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const FWD = (p) => p.replace(/\\/g, "/");
const tok = (v, raw) => ({ value: v, raw: raw === undefined ? v : raw });
const toks = (s) => s.split(" ").filter(Boolean).map((w) => tok(w));
const verdict = (r) => (r === null ? "pass" : "block");

const D = FWD(path.join(ROOT, "bin", "github-issues", "issue-create-dispatch.sh"));
const B = FWD(path.join(ROOT, "skills", "issue-create", "scripts", "run-bulk-dispatch.sh"));
const D_WIN = D.replace(/\//g, "\\");

let seq = 0;
function writeArt(body) {
  const p = path.join(TMP, `art-${++seq}.json`);
  fs.writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body) + "\n");
  return FWD(p);
}
const artDoc = (over) => ({ schema_version: 3, verdict: "none", reason: `fx ${seq}`, target_repo: "example-owner/example-repo", review: { status: "upheld" }, ...over });
function claimRaw(p, content, asDir) {
  const sha = crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, "issue-create-claims");
  fs.mkdirSync(dir, { recursive: true });
  if (asDir) fs.mkdirSync(path.join(dir, `${sha}.json`));
  else fs.writeFileSync(path.join(dir, `${sha}.json`), content);
  return p;
}

const MUT_UPDATE = "query=mutation { updateIssue(input: {id: \"I\"}) { issue { id } } }";
const MUT_CREATE = "query=mutation { createIssue(input: {repositoryId: \"R\"}) { issue { id } } }";

caseBegin("incident-label-boundaries", "hooks/enforce-issue-create/forge-calls.js");
const LABELS = [
  ["attached -l form", "-ltype:incident", true],
  ["spaces around comma entries", "--label= bug , type:incident ", true],
  ["second --label carries it", "--label bug --label type:incident", true],
  ["suffix-extended label", "--label type:incidents", false],
  ["case differs", "--label Type:Incident", false],
  ["trailing --label with no value", "--label", false],
  ["empty token list", "", false],
];
for (const [name, line, want] of LABELS) {
  test(`#2831 hasIncidentLabel: ${name}`, () => {
    const tokens = line.startsWith("--label= ") ? [tok(line)] : toks(line);
    assert.strictEqual(hasIncidentLabel(tokens), want);
  });
}
caseEnd();

caseBegin("forge-call-verb-boundaries", "hooks/enforce-issue-create/forge-calls.js");
const VERBS = [
  ["issue create with a dangling --label", "issue create -t x --label", "block"],
  ["issue list", "issue list --label bug", "pass"],
  ["pr create", "pr create -t x -b y", "pass"],
  ["no words at all", "", "pass"],
  ["issue alone", "issue", "pass"],
];
for (const [name, line, want] of VERBS) {
  test(`#2831 judgeForgeCall verb: ${name}`, () => assert.strictEqual(verdict(judgeForgeCall("gh", toks(line))), want));
}
test("#2831 judgeForgeCall names the tool and the verb it refused", () => {
  assert.match(judgeForgeCall("glab", toks("issue create -t x")).reason, /glab issue create/);
  assert.match(judgeForgeCall("glab", toks("api -X POST projects/1/issues")).reason, /`glab api`/);
});
caseEnd();

caseBegin("rest-endpoint-and-method-boundaries", "hooks/enforce-issue-create/forge-calls.js");
const REST = [
  ["attached -XPOST", [tok("api"), tok("-XPOST"), tok("repos/o/r/issues")], "block"],
  ["lower-case --method=post", toks("api --method=post repos/o/r/issues"), "block"],
  ["explicit GET with a payload", toks("api -X GET repos/o/r/issues -f state=open"), "pass"],
  ["method from a $VAR", [tok("api"), tok("-X"), tok("$M", "\"$M\""), tok("repos/o/r/issues")], "block"],
  ["full https URL", toks("api -X POST https://api.github.com/repos/o/r/issues"), "block"],
  ["query string after issues", toks("api -X POST repos/o/r/issues?per_page=1"), "block"],
  ["leading and trailing slashes", toks("api -X POST /repos/o/r/issues/"), "block"],
  ["non-literal last segment", toks("api -X POST repos/o/r/$EP"), "block"],
  ["non-literal owner, literal pulls", toks("api -X POST repos/$R/pulls"), "pass"],
  ["POST without an endpoint", toks("api -X POST"), "block"],
  ["unknown flag makes a GET to issues ambiguous", toks("api --bogus repos/o/r/issues"), "block"],
  ["unknown flag on a non-issues endpoint", toks("api --bogus repos/o/r/pulls"), "pass"],
  ["global -R before api", toks("-R o/r api repos/o/r/issues -f title=x"), "block"],
];
for (const [name, tokens, want] of REST) {
  test(`#2831 judgeForgeCall REST: ${name}`, () => assert.strictEqual(verdict(judgeForgeCall("gh", tokens)), want));
}
caseEnd();

caseBegin("rest-incident-label-payload", "hooks/enforce-issue-create/forge-calls.js");
const REST_LABELS = [
  ["labels= (no brackets)", "api repos/o/r/issues -f title=x -f labels=type:incident", "block"],
  ["-F labels[]=", "api repos/o/r/issues -F labels[]=type:incident", "pass"],
  ["--raw-field= attached", "api repos/o/r/issues --raw-field=labels[]=type:incident", "pass"],
  ["non-incident label", "api repos/o/r/issues -f labels[]=bug", "block"],
  ["incident label plus --input", "api repos/o/r/issues -f labels[]=type:incident --input b.json", "block"],
  ["incident text in another field", "api repos/o/r/issues -f title=type:incident", "block"],
];
for (const [name, line, want] of REST_LABELS) {
  test(`#2831 judgeForgeCall REST label: ${name}`, () => assert.strictEqual(verdict(judgeForgeCall("gh", toks(line))), want));
}
caseEnd();

caseBegin("graphql-endpoint-boundaries", "hooks/enforce-issue-create/forge-calls.js");
const GQL = [
  ["readable updateIssue mutation", [tok("api"), tok("graphql"), tok("-f"), tok(MUT_UPDATE)], "pass"],
  ["createIssue via the full URL", [tok("api"), tok("https://api.github.com/graphql"), tok("-f"), tok(MUT_CREATE)], "block"],
  ["createIssue via a host prefix path", [tok("api"), tok("api/graphql"), tok("-f"), tok(MUT_CREATE)], "block"],
  ["empty query value", toks("api graphql -f query="), "block"],
  ["field without =", toks("api graphql -f query"), "block"],
  ["graphql deeper than two segments is REST", toks("api repos/o/r/graphql"), "pass"],
];
for (const [name, tokens, want] of GQL) {
  test(`#2831 judgeForgeCall graphql: ${name}`, () => assert.strictEqual(verdict(judgeForgeCall("gh", tokens)), want));
}
caseEnd();

caseBegin("script-path-boundaries", "hooks/enforce-issue-create/scripts.js");
const GOOD_PATH = writeArt(artDoc());
const PATHS = [
  ["unrelated script", "/fx/other.sh", "pass"],
  ["choke point as a repo-relative path", "bin/github-issues/issue-create.sh", "block"],
  ["choke point under any checkout", "/fx/repo/bin/github-issues/issue-create.sh", "block"],
  ["choke point with backslashes", "C:\\fx\\repo\\bin\\github-issues\\issue-create.sh", "block"],
  ["choke point as a relative path with backslashes", "bin\\github-issues\\issue-create.sh", "block"],
  ["choke point under a temp dir", "/tmp/fx/bin/github-issues/issue-create.sh", "block"],
  ["choke point behind ..", "../bin/github-issues/issue-create.sh", "block"],
  ["choke point under $CHECKOUT_DIR", "$CHECKOUT_DIR/bin/github-issues/issue-create.sh", "block"],
  ["same-named bare script", "issue-create.sh", "pass"],
  ["same-named script in another directory", "scripts/issue-create.sh", "pass"],
  ["same-named script under a bin look-alike", "mybin/github-issues/issue-create.sh", "pass"],
  ["same-named script under a nested bin look-alike", "/fx/mybin/github-issues/issue-create.sh", "pass"],
  ["bare dispatch name (relative copy)", "issue-create-dispatch.sh", "block"],
  ["dispatch under a Windows temp dir", "C:/Users/u/AppData/Local/Temp/k/bin/github-issues/issue-create-dispatch.sh", "block"],
  ["dispatch with backslashes in the checkout", D_WIN, "pass"],
  ["bulk runner in the checkout", B, "pass"],
  ["bulk runner under a wrong parent", "/fx/scripts/run-bulk-dispatch.sh", "block"],
];
for (const [name, p, want] of PATHS) {
  test(`#2831 judgeScript path: ${name}`, () => assert.strictEqual(verdict(judgeScript(p, toks(`--final-artifact ${GOOD_PATH}`), {})), want));
}
test("#2831 judgeScript does not throw on a non-string path or empty args", () => {
  assert.strictEqual(judgeScript(undefined, [], {}), null);
  assert.match(judgeScript(D, [], {}).reason, /without --final-artifact/);
});
caseEnd();

caseBegin("final-artifact-option-forms", "hooks/enforce-issue-create/scripts.js");
const OPTS = [
  ["attached = form", [tok(`--final-artifact=${GOOD_PATH}`)], "pass"],
  ["attached = with an empty value", [tok("--final-artifact=")], "block"],
  ["flag with no value after it", [tok("--verdict"), tok("none"), tok("--final-artifact")], "block"],
  ["flag after -- is not an option", [tok("--"), tok("--final-artifact"), tok(GOOD_PATH)], "block"],
  ["backtick substitution in raw", [tok("--final-artifact"), tok("x.json", "`echo x.json`")], "block"],
];
for (const [name, args, want] of OPTS) {
  test(`#2831 judgeScript option: ${name}`, () => assert.strictEqual(verdict(judgeScript(D, args, {})), want));
}
caseEnd();

caseBegin("final-artifact-content-fail-closed", "hooks/enforce-issue-create/scripts.js");
const CONTENT = [
  ["disputed review passes", writeArt(artDoc({ review: { status: "disputed" } })), null],
  ["not JSON", writeArt("{ not json"), /artifact-not-json/],
  ["JSON array", writeArt("[]\n"), /artifact-not-json/],
  ["review is an array", writeArt(artDoc({ review: [] })), /review-missing/],
  ["target_repo not owner/repo", writeArt(artDoc({ target_repo: "just-a-name" })), /target-repo-not-owner-repo/],
  ["a directory instead of a file", FWD(fs.mkdtempSync(path.join(TMP, "dir-"))), /artifact-unreadable/],
  ["corrupt claim file reads as active", claimRaw(writeArt(artDoc()), "{ corrupt"), /claim active/],
  ["claim path is a directory reads as active", claimRaw(writeArt(artDoc()), null, true), /claim active/],
  ["released-looking claim state still blocks", claimRaw(writeArt(artDoc()), "{\"state\":\"released\"}"), /claim active/],
];
for (const [name, p, want] of CONTENT) {
  test(`#2831 judgeScript artifact: ${name}`, () => {
    const r = judgeScript(D, toks(`--final-artifact ${p}`), {});
    if (want === null) assert.strictEqual(r, null);
    else assert.match(r && r.reason, want);
  });
}
caseEnd();

caseBegin("target-repo-comparison", "hooks/enforce-issue-create/scripts.js");
const REPOS = [
  ["--repo differs only in case", [tok("--repo"), tok("EXAMPLE-OWNER/Example-Repo")], {}, "pass"],
  ["quoted --repo value", [tok("--repo"), tok("example-owner/example-repo", "'example-owner/example-repo'")], {}, "pass"],
  ["attached --repo= mismatch", [tok("--repo=other-owner/other-repo")], {}, "block"],
  ["--repo with no value", [tok("--repo")], {}, "block"],
  ["empty GH_REPO prefix", [], { GH_REPO: "" }, "block"],
  ["matching flag but mismatched GH_REPO", [tok("-R"), tok("example-owner/example-repo")], { GH_REPO: "other-owner/other-repo" }, "block"],
];
for (const [name, extra, env, want] of REPOS) {
  test(`#2831 judgeScript repo: ${name}`, () => {
    const args = [tok("--final-artifact"), tok(GOOD_PATH), ...extra];
    assert.strictEqual(verdict(judgeScript(D, args, env)), want);
  });
}
test("#2831 judgeScript names an empty repo target as <empty>", () => {
  assert.match(judgeScript(D, [tok("--final-artifact"), tok(GOOD_PATH), tok("-R")], {}).reason, /<empty>/);
});
caseEnd();
