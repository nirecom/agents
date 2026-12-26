"use strict";
// Is this checkout the current default branch of the target repository (#2708)?
// Asks the remote for its tip instead of trusting the local origin/<branch>; never fetches or pulls.
// lang-check: ignore (user-facing text)

const { parseOriginOwnerRepo } = require("../../hooks/lib/parse-remote-url");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { withDefaults } = require("./sweep-io");

const LS_REMOTE_TIMEOUT_MS = 30000;

// checkCheckout({repoRoot, repo}, io) -> {ok, reason, head, branch}; head and branch are the
// remote's, null until ls-remote answered. The first condition that fails names the reason.
function checkCheckout({ repoRoot, repo }, io) {
  const { run } = withDefaults(io);
  const git = (args, opts) => run("git", ["-C", toWindowsPath(repoRoot), ...args], opts);
  const failed = (reason, head = null, branch = null) => ({ ok: false, reason, head, branch });

  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return failed("not-a-repository");

  const origin = parseOriginOwnerRepo(git(["remote", "get-url", "origin"]).stdout);
  if (!origin.ok || origin.ownerRepo.toLowerCase() !== repo.toLowerCase()) return failed("origin-mismatch");

  const remote = git(["ls-remote", "--symref", "origin", "HEAD"], { timeoutMs: LS_REMOTE_TIMEOUT_MS });
  if (remote.error && remote.error.code === "ETIMEDOUT") return failed("ls-remote-timeout");
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(remote.stdout);
  const head = /^([0-9a-f]{40,64})\tHEAD$/m.exec(remote.stdout);
  if (remote.status !== 0 || !branch || !head) return failed("ls-remote-failed");

  const local = git(["rev-parse", "HEAD"]);
  if (local.status !== 0 || local.stdout.trim() !== head[1]) return failed("head-mismatch", head[1], branch[1]);

  // --no-optional-locks: `status` must not rewrite the index of a checkout someone is using.
  const changes = git(["--no-optional-locks", "status", "--porcelain", "--untracked-files=no"]);
  if (changes.status !== 0 || changes.stdout.trim() !== "") return failed("dirty", head[1], branch[1]);
  return { ok: true, reason: "", head: head[1], branch: branch[1] };
}

const DESCRIPTIONS = {
  "not-a-repository": () => ["指定した directory は git の checkout ではありません。", "対象リポジトリの checkout を --repo-root に指定してください。"],
  "origin-mismatch": () => ["checkout の origin が対象リポジトリと一致しません。", "対象リポジトリの checkout を --repo-root に指定してください。"],
  "ls-remote-failed": () => ["origin の最新コミットを取得できませんでした(git ls-remote の失敗)。", "ネットワークと git の認証を確かめて、もう一度実行してください。"],
  "ls-remote-timeout": () => [`origin の最新コミットを ${LS_REMOTE_TIMEOUT_MS / 1000} 秒以内に取得できませんでした。`, "ネットワークを確かめて、もう一度実行してください。"],
  "head-mismatch": ({ branch }) => [`checkout が default branch(${branch || "不明"})の最新コミットではありません。`, "default branch を最新にするか、最新の checkout を --repo-root に指定してください。"],
  dirty: () => ["checkout に commit していない変更があります。", "変更を commit するか、変更のない checkout を --repo-root に指定してください。"],
};

// describeCheckout(result) -> what is wrong and how to fix it, for the user; "" for a good checkout.
function describeCheckout(result) {
  return result.ok ? "" : DESCRIPTIONS[result.reason](result).join("\n");
}

module.exports = { checkCheckout, describeCheckout };
