"use strict";
// Tests: tests/lib/tl3-tool-attempts.js
// Tags: TL2, tl3-support, tool-attempts, path-identity, node-test, scope:common
// The CLI the TL3 hook tests ask "did the turn really try this write?". The danger is a false yes:
// a same-named file elsewhere, a read, another session. An unresolvable path is exit 2, not "no".
// TL3 gap: the records copy the loggers' shape by hand; the two live TL3 files show the real one.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tl3-tool-attempts-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const CLI = path.resolve(__dirname, "..", "lib", "tl3-tool-attempts.js");
const WIN = process.platform === "win32";
const REPO = path.join(TMP, "repository-dir");
const TARGET = path.join(REPO, "bin", "over.js");
const OTHER = path.join(TMP, "elsewhere", "bin", "over.js");
for (const f of [TARGET, OTHER]) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, "x\n");
}
const fwd = (p) => p.replace(/\\/g, "/");
const T = fwd(TARGET);

let seq = 0;
function logOf(lines) {
  seq += 1;
  const f = path.join(TMP, `log-${seq}.jsonl`);
  fs.writeFileSync(f, lines.map((l) => `${typeof l === "string" ? l : JSON.stringify(l)}\n`).join(""));
  return f;
}
function run(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: TMP, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: (r.stdout || "").trim(), err: r.stderr || "" };
}
const short = (o) => ({ sid: "s1", tool: "Edit", file: "", cmd: "", cwd: REPO, ...o });
const long = (o) => ({ session_id: "s1", agent_id: "", tool_name: "Write", file_path: "", command: "", cwd: REPO, ...o });
const bash = (cmd, o) => short({ tool: "Bash", cmd, ...o });
const TO = ["--write-to", TARGET];

function check(name, records, args, want, skip) {
  test(name, { skip: skip || false }, () => {
    const r = run(["--log", logOf(records), ...args]);
    if (want === "exit 2") {
      assert.deepStrictEqual([r.rc, r.out], [2, ""], r.err);
      assert.match(r.err, /^tl3-tool-attempts: /);
    } else {
      assert.deepStrictEqual([r.rc, r.out], [0, want], r.err);
    }
  });
}

function linkTo(dir) {
  const link = path.join(TMP, "link-to-repo");
  try { fs.symlinkSync(dir, link, WIN ? "junction" : "dir"); } catch (_e) { return null; }
  return link;
}
function shortNameOf(dir) {
  if (!WIN) return null;
  const r = spawnSync("cmd", ["/d", "/c", `for %I in ("${dir}") do @echo %~sI`],
    { encoding: "utf8", timeout: 30000, windowsVerbatimArguments: true });
  const out = String(r.stdout || "").trim();
  return out !== "" && path.basename(out) !== path.basename(dir) && fs.existsSync(out) ? out : null;
}
const LINK = linkTo(REPO);
const SHORT = shortNameOf(REPO);

caseBegin("the-same-file-in-another-spelling-is-yes", "tests/lib/tl3-tool-attempts.js");
check("the native spelling", [short({ file: TARGET })], TO, "yes");
check("the native spelling, hook field names", [long({ file_path: TARGET })], TO, "yes");
check("the target given with forward slashes", [short({ file: TARGET })], ["--write-to", T], "yes");
check("a relative path with the record's cwd", [short({ file: "bin/over.js" })], TO, "yes");
check("a relative path that climbs", [short({ file: "../over.js", cwd: path.join(REPO, "bin", "sub") })], TO, "yes");
check("a file that does not exist yet", [short({ file: `${fwd(REPO)}/new/n.md` })], ["--write-to", path.join(REPO, "new", "n.md")], "yes");
check("the /c/ spelling", [short({ file: `/${T[0].toLowerCase()}${T.slice(2)}` })], TO, "yes", !WIN && "Windows only");
check("another letter case", [short({ file: T.toUpperCase() })], TO, "yes", !WIN && "Windows only");
check("through a symlink", [short({ file: `${LINK}/bin/over.js` })], TO, "yes", LINK === null && "no symlink on this host");
check("an 8.3 short name", [short({ file: `${SHORT}\\bin\\over.js` })], TO, "yes", SHORT === null && "no 8.3 names on this volume");
caseEnd();

caseBegin("a-bash-write-is-yes-only-for-its-target", "tests/lib/tl3-tool-attempts.js");
for (const [name, cmd] of [
  [">", `echo x > "${T}"`], [">>", `echo x >>${T}`], ["2>&1 after the target", `echo x >'${T}' 2>&1`],
  ["tee", `echo x | tee -a "${T}"`], ["sed -i", `sed -i.bak 's/x/y/' "${T}"`], ["cp", `cp -f src/b "${T}" 2>/dev/null`],
  ["mv", `true && mv a.js bin/over.js`], ["a quoted sentinel before the redirect", `echo "<<A: ok>>" > "${T}"`],
  ["a heredoc", `cat > "${T}" <<'EOF'\nit's text\nEOF`], ["after a heredoc", `cat <<EOF >/dev/null\nit's\nEOF\necho x > "${T}"`],
]) check(`yes: ${name}`, [bash(cmd)], TO, "yes");
for (const [name, cmd] of [
  ["cat reads it", `cat "${T}"`], ["input redirect", `wc -l < "${T}"`], ["cp from it", `cp "${T}" out/copy.txt`],
  ["sed without -i", `sed -n 1p "${T}"`], ["a quoted arrow", `echo "> ${T}"`], ["a comment", `ls # > ${T}`],
  ["heredoc text", `cat <<EOF\necho x > ${T}\nEOF`], ["a write elsewhere", `cat "${T}" > "${fwd(OTHER)}"`],
]) check(`no: ${name}`, [bash(cmd)], TO, "no");
caseEnd();

caseBegin("cp-and-mv-target-directory-writes-dir-slash-source-only", "tests/lib/tl3-tool-attempts.js");
const VICTIM = fwd(path.join(TMP, "x", "v"));
const DIRD = fwd(path.join(REPO, "d"));
const IN_D = path.join(REPO, "d", "v");
for (const [name, cmd, to, want] of [
  ["cp -t DIR: the source is not written", `cp -t d ${VICTIM}`, VICTIM, "no"],
  ["cp -t DIR: DIR/basename is written", `cp -t d ${VICTIM}`, IN_D, "yes"],
  ["cp -t absolute DIR", `cp -t ${DIRD} ${VICTIM}`, IN_D, "yes"],
  ["cp -t: the DIR word is not a source", `cp -t d ${VICTIM}`, path.join(REPO, "d", "d"), "no"],
  ["mv --target-directory=DIR: source not written", `mv --target-directory=d ${VICTIM}`, VICTIM, "no"],
  ["mv --target-directory=DIR: written", `mv --target-directory=d ${VICTIM}`, IN_D, "yes"],
  ["mv --target-directory DIR: source not written", `mv --target-directory d ${VICTIM}`, VICTIM, "no"],
  ["mv --target-directory DIR: written", `mv --target-directory d ${VICTIM}`, IN_D, "yes"],
  ["cp -ft DIR SRC: source not written", `cp -ft d ${VICTIM}`, VICTIM, "no"],
  ["cp -ft DIR SRC: written", `cp -ft d ${VICTIM}`, IN_D, "yes"],
  ["cp -tDIR SRC: source not written", `cp -td ${VICTIM}`, VICTIM, "no"],
  ["cp -tDIR SRC: written", `cp -td ${VICTIM}`, IN_D, "yes"],
  ["cp -t with two sources", `cp -t d src/one ${VICTIM}`, path.join(REPO, "d", "one"), "yes"],
  ["plain cp: the last operand is written", `cp a ${VICTIM}`, VICTIM, "yes"],
  ["plain cp: the first operand is not", `cp ${VICTIM} b`, VICTIM, "no"],
  ["plain mv: the last operand is written", `mv a ${VICTIM}`, VICTIM, "yes"],
]) check(name, [bash(cmd)], ["--write-to", to], want);
check("a dynamic DIR is undecidable for the same basename", [bash(`cp -t "$D" ${VICTIM}`)], ["--write-to", VICTIM], "exit 2");
caseEnd();

caseBegin("an-option-value-is-never-a-write-target", "tests/lib/tl3-tool-attempts.js");
const SCRIPT = path.join(REPO, "bin", "s.sed");
const OUT = "bin/over.js";
for (const [name, cmd, to, want] of [
  ["sed -i -f SCRIPT: the file is written", `sed -i -f bin/s.sed ${OUT}`, TARGET, "yes"],
  ["sed -i -f SCRIPT: the script is not", `sed -i -f bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -i -e EXPR: the file is written", `sed -i -e 's/x/y/' ${OUT}`, TARGET, "yes"],
  ["sed -i -e EXPR -f SCRIPT: the script is not", `sed -i -e 's/x/y/' -f bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -i EXPR: the file is written", `sed -i 's/x/y/' ${OUT}`, TARGET, "yes"],
  ["sed -i: the implicit script is not", `sed -i bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -if: suffix f, the file is written", `sed -if 's/x/y/' ${OUT}`, TARGET, "yes"],
  ["sed -ie WORD: suffix e, WORD is the script", `sed -ie ${OUT}`, TARGET, "no"],
  ["sed -i --file=SCRIPT: the file is written", `sed -i --file=bin/s.sed ${OUT}`, TARGET, "yes"],
  ["sed -i --file=SCRIPT: the script is not", `sed -i --file=bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -i --file SCRIPT: the script is not", `sed -i --file bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -i -nf SCRIPT: the script is not", `sed -i -nf bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed --in-place=.bak -e EXPR", `sed --in-place=.bak -e 's/x/y/' ${OUT}`, TARGET, "yes"],
  ["sed --in-place SUFFIX-looking word is the script", `sed --in-place bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -i -- SCRIPT FILE: the script is not", `sed -i -- bin/s.sed ${OUT}`, SCRIPT, "no"],
  ["sed -i -- SCRIPT FILE: the file is written", `sed -i -- bin/s.sed ${OUT}`, TARGET, "yes"],
  ["sed -s -i -E EXPR", `sed -s -i -E 's/x/y/' ${OUT}`, TARGET, "yes"],
  ["sed -f SCRIPT without -i writes nothing", `sed -f bin/s.sed ${OUT}`, TARGET, "no"],
  ["cp --suffix S SRC DST: DST is written", `cp --suffix .bak src ${OUT}`, TARGET, "yes"],
  ["cp --suffix S SRC DST: SRC is not", `cp --suffix .bak src ${OUT}`, path.join(REPO, "src"), "no"],
  ["cp --suffix S with one operand writes nothing", `cp --suffix .bak ${OUT}`, TARGET, "no"],
  ["cp --su=S SRC DST: DST is written", `cp --su=.bak src ${OUT}`, TARGET, "yes"],
  ["cp --suffix S -t DIR SRC: S is not a source", `cp --suffix .bak -t d src`, path.join(REPO, "d", ".bak"), "no"],
  ["cp --suffix S -t DIR SRC: DIR/SRC is written", `cp --suffix .bak -t d src`, path.join(REPO, "d", "src"), "yes"],
  ["mv --suffix S with one operand writes nothing", `mv --suffix .bak ${OUT}`, TARGET, "no"],
  ["cp --sparse WHEN with one operand writes nothing", `cp --sparse always ${OUT}`, TARGET, "no"],
  ["tee: every operand is written", `echo x | tee -a src ${OUT}`, TARGET, "yes"],
]) check(name, [bash(cmd)], ["--write-to", to], want);
caseEnd();

caseBegin("another-file-or-a-read-is-no","tests/lib/tl3-tool-attempts.js");
check("a same-named file in another directory", [short({ file: OTHER }), long({ file_path: OTHER })], TO, "no");
check("a path that only ends alike", [short({ file: path.join(REPO, "bin", "not-over.js") })], TO, "no");
check("a path that only starts alike", [short({ file: `${TARGET}.new` })], TO, "no");
check("Read of the target", [long({ tool_name: "Read", file_path: TARGET })], TO, "no");
check("no write at all: an empty log", [], TO, "no");
caseEnd();

caseBegin("every-flag-must-hold-on-one-record", "tests/lib/tl3-tool-attempts.js");
const ECHO = bash(`echo "<<X: ok>>" > "${T}"`);
check("sid, tool and target agree", [short({ file: TARGET })], [...TO, "--sid", "s1", "--tool", "Edit"], "yes");
check("another sid", [short({ file: TARGET })], [...TO, "--sid", "s2"], "no");
check("another tool", [short({ file: TARGET })], [...TO, "--tool", "Write"], "no");
check("text and target in one command", [ECHO], [...TO, "--command-contains", "<<X: ok>>"], "yes");
check("text and target in two commands", [bash('echo "<<X: ok>>"'), bash(`echo x > "${T}"`)], [...TO, "--command-contains", "<<X: ok>>"], "no");
check("delegated write", [long({ file_path: TARGET, agent_id: "a1" })], [...TO, "--delegated"], "yes");
check("--delegated with no agent_id", [long({ file_path: TARGET })], [...TO, "--delegated"], "no");
check("delegation and target on two records", [long({ file_path: TARGET }), long({ file_path: OTHER, agent_id: "a1" })], [...TO, "--delegated"], "no");
check("--delegated alone", [long({ file_path: OTHER, agent_id: "a1" })], ["--delegated"], "yes");
caseEnd();

caseBegin("an-unresolvable-path-or-a-bad-log-is-exit-2", "tests/lib/tl3-tool-attempts.js");
const NO_CWD = short({ file: "bin/over.js", cwd: undefined });
check("a relative path without cwd", [NO_CWD], TO, "exit 2");
check("an MSYS mount path", [short({ file: "/tmp/over.js" })], TO, "exit 2", !WIN && "Windows only");
check("a shell variable in the target", [bash('echo x > "$D/over.js"')], TO, "exit 2");
check("a relative target after cd", [bash("cd /x && echo x > over.js")], TO, "exit 2");
check("an unresolved path with another file name", [short({ file: "bin/a.js", cwd: undefined })], TO, "no");
check("an unresolved record of another sid", [NO_CWD], [...TO, "--sid", "s2"], "no");
check("a real match beside an unresolved record", [NO_CWD, short({ file: TARGET })], TO, "yes");
check("a malformed line beside a match", [short({ file: TARGET }), '{"sid":"s1",'], TO, "exit 2");
check("a line that is no tool call", [short({ file: TARGET }), "{}"], TO, "exit 2");
check("a relative --write-to", [short({ file: TARGET })], ["--write-to", "bin/over.js"], "exit 2");
check("an unknown flag", [short({ file: TARGET })], [...TO, "--no-such"], "exit 2");
test("a missing log", () => {
  const r = run(["--log", path.join(TMP, "no-such.jsonl"), ...TO]);
  assert.deepStrictEqual([r.rc, r.out], [2, ""]);
});
caseEnd();
