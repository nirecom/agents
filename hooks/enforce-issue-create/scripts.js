"use strict";
// The filing scripts. issue-create.sh is reached only from inside the dispatcher, so a Bash call
// to a path ending in bin/github-issues/issue-create.sh is always refused; a same-named script
// elsewhere is not judged. The dispatcher and the bulk runner pass when they carry a
// literal --final-artifact that is reviewed, unclaimed, and names the repo the call targets. Without a
// completed review, the user's approval of that very file is needed; the claim CLI compares the content.
// The hook only peeks at the claim; the dispatcher takes it (hooks/lib/issue-create-artifact.js).
const { judgeFinalArtifact, peek } = require("../lib/issue-create-artifact");
const { isOsTempPath } = require("../lib/command-ir");

const CHOKE = "bin/github-issues/issue-create.sh";
const ENTRIES = {
  "issue-create-dispatch.sh": "bin/github-issues/issue-create-dispatch.sh",
  "run-bulk-dispatch.sh": "skills/issue-create/scripts/run-bulk-dispatch.sh",
};
const NON_LITERAL_RE = /[$`]/;
const REPO_FLAGS = new Set(["--repo", "-R"]);

const fwd = (p) => String(p).replace(/\\/g, "/");
const baseOf = (p) => fwd(p).split("/").pop();

function optionValue(args, name) {
  for (let i = 0; i < args.length; i++) {
    const t = args[i].value;
    if (t === "--") return null;
    if (t === name) return args[i + 1] || { value: "", raw: "" };
    if (t.startsWith(`${name}=`)) return { value: t.slice(name.length + 1), raw: args[i].raw.slice(name.length + 1) };
  }
  return null;
}

function repoTargets(args, env) {
  const out = [];
  if (Object.prototype.hasOwnProperty.call(env, "GH_REPO")) out.push(env.GH_REPO);
  for (let i = 0; i < args.length; i++) {
    const t = args[i].value;
    if (REPO_FLAGS.has(t)) out.push(args[i + 1] ? args[i + 1].raw : "");
    else if (t.startsWith("--repo=")) out.push(args[i].raw.slice("--repo=".length));
  }
  return out.map((r) => String(r).replace(/^["']|["']$/g, ""));
}

function judgeEntry(path, args, env, sid) {
  const suffix = ENTRIES[baseOf(path)];
  if (!fwd(path).endsWith(suffix) || /(^|\/)\.\.(\/|$)/.test(fwd(path)) || isOsTempPath(fwd(path))) {
    return { reason: `${baseOf(path)} outside the agents checkout (temp dir, \`..\`, or a relative copy)` };
  }
  const art = optionValue(args, "--final-artifact");
  if (!art) return { reason: `${baseOf(path)} without --final-artifact <path>` };
  if (art.value === "" || NON_LITERAL_RE.test(art.raw) || art.value.startsWith("~")) {
    return { reason: "--final-artifact must be a literal path (no $VAR, substitution, or ~)" };
  }
  const v = judgeFinalArtifact(art.value, { sid });
  if (!v.ok) return { reason: `final artifact rejected: ${v.reason}` };
  const state = peek(v.sha);
  if (state !== "unclaimed") return { reason: `final artifact already used (claim ${state}); review a new draft` };
  const want = v.targetRepo.toLowerCase();
  const other = repoTargets(args, env).find((r) => r.toLowerCase() !== want);
  if (other !== undefined) return { reason: `target repo ${other || "<empty>"} differs from the artifact's target_repo ${v.targetRepo}` };
  return null;
}

// path: the script word as written; args: the {value, raw} tokens after it; env: prefix assignments.
function judgeScript(path, args, env, sid) {
  const p = fwd(path);
  if (p === CHOKE || p.endsWith(`/${CHOKE}`)) return { reason: `${CHOKE} runs only inside issue-create-dispatch.sh` };
  if (!Object.prototype.hasOwnProperty.call(ENTRIES, baseOf(p))) return null;
  return judgeEntry(p, args, env, sid);
}

module.exports = { judgeScript };
