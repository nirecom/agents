"use strict";
// bin/lib/audit-test-debt/origin-access.js — how the audit's own git reaches origin (#2488).
// A scheduler-started run has no ssh-agent, so on a known forge the audit's git reads origin over HTTPS with
// the forge CLI's credential helper: -c insteadOf / pushInsteadOf keyed by the whole configured URL (longer than
// any user prefix rule) and a reset credential.helper list. AUDIT_TEST_DEBT_FORGE_HTTPS=off keeps origin as it is.
const FR = "../../../hooks/lib/forge-router";

function configured(git, repoDir) {
  const get = (args) => {
    const r = git(["config"].concat(args), { cwd: repoDir });
    return r.status === 0 ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  };
  return { fetch: get(["--get", "remote.origin.url"])[0] || "", push: get(["--get-all", "remote.origin.pushurl"]) };
}

function asIs(reason) {
  return { mode: "as-is", forge: null, configArgs: [], expectedUrl: null, reason };
}

// resolveOriginAccess({repoDir, git}) -> {mode: "forge-https"|"as-is", forge, configArgs, expectedUrl, reason}.
function resolveOriginAccess({ repoDir, git }) {
  const { resolveConfigVar } = require("../../../hooks/lib/load-env");
  const flag = String(resolveConfigVar("AUDIT_TEST_DEBT_FORGE_HTTPS", "on").value || "").trim().toLowerCase();
  if (flag === "off") return asIs("AUDIT_TEST_DEBT_FORGE_HTTPS=off");
  const urls = configured(git, repoDir);
  if (!urls.fetch) return asIs("origin has no URL");
  const fr = require(FR);
  const clean = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const settings = { gitlabHost: clean(fr.readGitlabHostConfig(repoDir)), gitlabSshHost: clean(fr.readGitlabSshHostConfig(repoDir)) };
  const desc = fr.resolveCodehostDescriptor(urls.fetch, repoDir);
  const a = typeof desc.gitHttpsAccess === "function" ? desc.gitHttpsAccess(urls.fetch, settings) : null;
  if (!a) return asIs(`origin is not on a forge this audit reaches over HTTPS (${desc.type})`);
  const configArgs = [];
  for (const u of Array.from(new Set([urls.fetch].concat(urls.push)))) {
    configArgs.push("-c", `url.${a.httpsUrl}.insteadOf=${u}`, "-c", `url.${a.httpsUrl}.pushInsteadOf=${u}`);
  }
  // Several pushurls would all rewrite to the one HTTPS URL and push it twice: reset the list (git >= 2.46) to it.
  if (urls.push.length > 1) configArgs.push("-c", "remote.origin.pushurl=", "-c", `remote.origin.pushurl=${a.httpsUrl}`);
  configArgs.push("-c", "credential.helper=", "-c", `credential.${a.credentialBase}.helper=${a.helper}`);
  return { mode: "forge-https", forge: desc.type, configArgs, expectedUrl: a.httpsUrl, reason: "" };
}

// withOriginAccess(git, access) -> a git that prefixes access.configArgs and never prompts for credentials.
function withOriginAccess(git, access) {
  const prefix = (access && access.configArgs) || [];
  return (args, opts = {}) => git(prefix.concat(args),
    Object.assign({}, opts, { env: Object.assign({}, opts.env || {}, { GIT_TERMINAL_PROMPT: "0" }) }));
}

module.exports = { resolveOriginAccess, withOriginAccess };
