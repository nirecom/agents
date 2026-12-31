"use strict";
// Runs the aws CLI for bin/aws-scan (#3331). Refuses any operation that is not list-*, describe-* or get-*.
// A message of the CLI can name accounts and resources: it goes to the state file only, never into a ScanError.
const { spawnSync } = require("child_process");

const READ_ONLY = /^(list|describe|get)-/;
const DENIED = /denied|unauthorized|notauthorized|forbidden|authorizationerror/i;
const BAD_CREDENTIALS = /^(ExpiredToken(Exception)?|RequestExpired|InvalidClientTokenId|UnrecognizedClientException|AuthFailure|SignatureDoesNotMatch)$/;
const BAD_LOGIN = /unable to locate credentials|sso session|token has expired|error loading sso|config profile .* could not be found/i;
const MORE = ["NextToken", "nextToken", "NextMarker", "Marker", "ContinuationToken", "position", "IsTruncated"];
const MAX_ITEMS = "1000";

class ScanError extends Error {}

function run(args) {
  const r = spawnSync("aws", args, {
    encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024, timeout: 120000, env: { ...process.env, AWS_PAGER: "" },
  });
  if (r.error && r.error.code === "ENOENT") throw new ScanError("the aws CLI is not installed or not in PATH");
  if (r.error) return { code: r.error.code || "SpawnFailed", message: "" };
  if (r.status !== 0) {
    const message = (r.stderr || "").trim();
    const code = /An error occurred \(([\w.]+)\)/.exec(message);
    return { code: code ? code[1] : "CommandFailed", message };
  }
  try {
    return { ok: true, data: r.stdout.trim() ? JSON.parse(r.stdout) || {} : {} };
  } catch {
    return { code: "UnreadableOutput", message: "" };
  }
}

// createAws({profile, region}): region null sends no --region.
function createAws({ profile, region }) {
  const failures = []; // {operation, status: "denied" | "failed", code, message}
  const common = ["--profile", profile, ...(region ? ["--region", region] : []), "--output", "json"];

  // call("ecs list-clusters", [...]) -> {ok: true, data} | {ok: false, reason, code, message}.
  // tolerate(result): true for an error that is an answer, not a failure; it is not recorded.
  function call(operation, args = [], tolerate = () => false) {
    const words = operation.split(" ");
    if (!READ_ONLY.test(words[1])) throw new ScanError(`refused, not a read-only operation: ${operation}`);
    const r = run([...words, ...args, ...common]);
    if (r.ok) return r;
    if (BAD_CREDENTIALS.test(r.code) || BAD_LOGIN.test(r.message)) throw new ScanError("the AWS credentials have expired or are missing; log in again");
    const status = DENIED.test(r.code) ? "denied" : "failed";
    const result = { ok: false, code: r.code, message: r.message, reason: status === "denied" ? "access denied" : "call failed" };
    if (!tolerate(result)) failures.push({ operation, status, code: r.code, message: r.message });
    return result;
  }

  // limited(): one page; when the service has more, asks again for up to MAX_ITEMS. more: true when even that was cut.
  function limited(operation, args = []) {
    const hasMore = (data) => MORE.some((k) => data[k]);
    const first = call(operation, [...args, "--no-paginate"]);
    if (!first.ok || !hasMore(first.data)) return first;
    const again = call(operation, [...args, "--max-items", MAX_ITEMS]);
    return again.ok ? { ...again, more: hasMore(again.data) } : again;
  }

  function verify() {
    const r = run(["sts", "get-caller-identity", "--profile", profile, "--output", "json"]);
    if (!r.ok) throw new ScanError(`the AWS credentials of AWS_PROFILE could not be verified (${r.code}); log in again`);
  }

  return { call, limited, verify, failures };
}

module.exports = { createAws, ScanError };
