#!/usr/bin/env node
// Claude Code PreToolUse hook: check Edit/Write content for private information
// Skips scanning for private repos (detected dynamically via GitHub API)

const { spawnSync } = require("./lib/limited-child-process");
const { armDecisionTimeLimit, checkDecisionTime } = require("./lib/decision-time-limit");
const { readStagedBlobs } = require("./lib/staged-blobs");
const fs = require("fs");
const path = require("path");
const { isPrivateRepo, resolveRepoDir, shouldScanAsPublicTarget, listPrivateRepoNames, findPrivateName, toNativePath } = require("./lib/is-private-repo");
const { isForgeScanTarget, isGithubForgeScanTarget, extractTexts, extractRepoFlag, isRepoWriteTarget } = require("./lib/forge-write-extract");
const { parseGitCArg, FLAGS_WITH_ARG } = require("./lib/parse-git-args");
const { parse } = require("./lib/command-ir");
const { resolveGitArgvForSegment } = require("./lib/bash-write-patterns/git-write-ir");
const { resolveCommitRepoDir, extractInlineBashWriteContent } = require("./lib/commit-target");
const { extractStagedFilesRelative } = require("./lib/bash-write-targets/staged");
const { readHookInput, readFailureReason, readFailOpenDiagnostic } = require("./lib/read-stdin");
const { isStrictSentinel, hasUnsafeSentinelBody } = require("./lib/sentinel-patterns");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..");

const HOOK_NAME = "scan-outbound";

const output = require("./lib/permission-decision-output");

// The hook input once read; approve() goes through the ask-protected guard with it (#3262), so an
// unread input or a call carrying an ask-protected sentinel prints none instead of approve.
let hookInput;

function approve() {
  console.log(JSON.stringify(output.approve({ input: hookInput })));
  process.exit(0);
}

function block(reason) {
  console.log(JSON.stringify({ decision: "block", reason }));
  process.exit(0);
}

// A strict sentinel echo whose double-quoted body cannot close the quote or expand (#3027);
// the single-quoted MARK_STEP form has a fixed body.
function isStandaloneSentinelEcho(cmd) {
  if (!isStrictSentinel(cmd)) return false;
  if (/^echo\s+'[^']*'$/.test(cmd)) return true;
  const m = cmd.match(/^echo\s+"([\s\S]*)"$/);
  return !!m && !hasUnsafeSentinelBody(m[1]);
}

// Normalize path for shell commands (Windows backslashes → forward slashes)
function shellPath(p) {
  return p.split(path.sep).join("/");
}

// Normalize Unix-style paths to native paths on Windows (Git Bash mktemp etc.)
function normalizePath(fp) {
  if (process.platform !== "win32") return fp;
  // "/<drive>/path" (either case) -> "<DRIVE>:/path". Written with a
  // placeholder rather than a literal drive letter so this comment does not
  // trip the scanner's own [msys-path] pattern at pre-commit.
  const driveMatch = fp.match(/^\/([a-z])\/(.*)$/i);
  if (driveMatch) return `${driveMatch[1].toUpperCase()}:/${driveMatch[2]}`;
  // /tmp/... -> resolve via TEMP env
  if (fp.startsWith("/tmp/")) {
    const tmpDir = process.env.TEMP || process.env.TMP || "C:/Windows/Temp";
    return fp.replace(/^\/tmp\//, `${tmpDir.replace(/\\/g, "/")}/`);
  }
  return fp;
}

const SCANNER = path.join(SCRIPT_CHECKOUT_ROOT, "bin", "scan-outbound.sh");
const OFFENSIVE_SCANNER = path.join(SCRIPT_CHECKOUT_ROOT, "bin", "scan-offensive");

// Main async logic wrapped in an IIFE to allow await on Promise-returning stubs
(async function main() {
  const r = readHookInput();
  armDecisionTimeLimit({ hookName: HOOK_NAME });
  if (r.kind === "read-error") block(readFailureReason(HOOK_NAME, r.error));
  if (r.kind === "json-invalid") {
    try { fs.writeSync(2, readFailOpenDiagnostic(HOOK_NAME, r, "check skipped") + "\n"); } catch (_) {}
    approve();
  }
  const input = r.input;
  hookInput = input;

  const toolName = input.tool_name;
  const toolInput = input.tool_input || {};

  // Only check Edit, Write, and Bash tools
  if (toolName !== "Edit" && toolName !== "Write" && toolName !== "Bash") {
    approve();
  }

  // Extract file path and content to scan
  const filePath = toolInput.file_path || "";
  let content = "";
  let isPrivate = false;

  if (toolName === "Write") {
    content = toolInput.content || "";
  } else if (toolName === "Edit") {
    content = toolInput.new_string || "";
  } else if (toolName === "Bash") {
    const command = toolInput.command || "";
    if (isStandaloneSentinelEcho(command)) approve();
    // Check forge write commands (gh issue/pr create|edit|close|comment|review)
    if (isForgeScanTarget(command)) {
      const { inline, filePaths } = extractTexts(command);
      const parts = [...inline];
      for (const fp of filePaths) {
        checkDecisionTime("forge body file read");
        const normalizedFp = normalizePath(fp);
        try {
          const stat = fs.statSync(normalizedFp);
          if (stat.size > 1024 * 1024) {
            // File too large to scan inline — fail-open, skip
          } else {
            parts.push(fs.readFileSync(normalizedFp, "utf8"));
          }
        } catch (e) {
          // File missing, unreadable, or stat error — fail-open
        }
      }
      content = parts.join("\n");
      if (!content) {
        approve();
      }

      // Target-visibility resolution for Bash forge-write branch
      const targetRepo = extractRepoFlag(command);
      if (targetRepo !== null) {
        // --repo flag present: resolve visibility from the explicit target.
        // Pass the command so non-GitHub tools (glab) always scan: their --repo
        // is not a GitHub path and must not be checked via gh api (#2307).
        isPrivate = !(await Promise.resolve(shouldScanAsPublicTarget(targetRepo, command)));
      } else {
        // No --repo flag: fall back to cwd-based resolution
        let repoDir = null;
        const cPath = parseGitCArg(command);
        if (cPath) {
          repoDir = cPath;
        } else if (toolInput.cwd) {
          repoDir = toolInput.cwd;
        } else if (process.env.HOOK_CWD) {
          repoDir = process.env.HOOK_CWD;
        } else {
          try {
            const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", timeout: 5000 });
            if (r.status === 0) repoDir = r.stdout.trim();
          } catch (_) { /* fall-open */ }
        }
        isPrivate = isPrivateRepo(repoDir);
        // Non-GitHub tracker commands (glab, JIRA) send data to a remote service
        // regardless of the CWD repo's GitHub visibility — always scan (#2307).
        if (isPrivate && !isGithubForgeScanTarget(command)) { isPrivate = false; }
      }
      // gh repo create/edit: target repo may not exist yet (create) or uses positional arg
      // without --repo (edit). Visibility resolution via extractRepoFlag/cwd is unreliable.
      // Fail-safe: always scan regardless of cwd visibility.
      if (isRepoWriteTarget(command)) { isPrivate = false; }
    } else {
      // IR-based commit detection and staged-content scan.
      const ir = parse(command);
      let foundCommit = false;
      for (const seg of (ir && !ir.parseFailure && ir.segments) || []) {
        const gitArgv = resolveGitArgvForSegment(seg);
        if (!gitArgv) continue;
        let i = 0;
        while (i < gitArgv.length && typeof gitArgv[i] === "string" && gitArgv[i][0] === "-") {
          const tok = gitArgv[i];
          const eq = tok.indexOf("=");
          const key = eq === -1 ? tok : tok.slice(0, eq);
          i += (FLAGS_WITH_ARG.has(key) && eq === -1) ? 2 : 1;
        }
        if (i < gitArgv.length && gitArgv[i] === "commit") { foundCommit = true; break; }
      }

      if (!foundCommit) {
        // Non-forge, non-commit: scan inline file-write content if present.
        content = extractInlineBashWriteContent(command);
        if (!content) { approve(); }
        let inlineRepoDir = null;
        const cPath = parseGitCArg(command);
        if (cPath) inlineRepoDir = cPath;
        else if (toolInput.cwd) inlineRepoDir = toolInput.cwd;
        else if (process.env.HOOK_CWD) inlineRepoDir = process.env.HOOK_CWD;
        isPrivate = isPrivateRepo(inlineRepoDir);
      } else {
        // git commit: scan staged files via manifest (message-independent).
        const commitRepoDir = resolveCommitRepoDir(command, toolInput.cwd);
        isPrivate = isPrivateRepo(toNativePath(commitRepoDir));

        if (!isPrivate) {
          const relFiles = extractStagedFilesRelative(toNativePath(commitRepoDir));
          if (relFiles === null) {
            block("Staged file enumeration failed (git error) — commit scan blocked fail-closed");
          }
          if (relFiles.length > 0) {
            const rs = Buffer.from("\x1e");
            const frames = [];
            const staged = readStagedBlobs(toNativePath(commitRepoDir), relFiles);
            if (!staged.blobs) {
              block(staged.unreadable === null
                ? "Staged file blobs unreadable (git cat-file failed)"
                : "Staged file blob unreadable: " + staged.unreadable);
            }
            for (const { rel, content: blobBuf } of staged.blobs) {
              checkDecisionTime("staged file scan");
              if (blobBuf.indexOf(0) !== -1) continue; // skip binary
              const pathBuf = Buffer.from(rel, "utf8");
              const lenBuf = Buffer.from(String(blobBuf.length), "utf8");
              frames.push(Buffer.concat([rs, pathBuf, rs, lenBuf, Buffer.from("\n"), blobBuf]));
            }
            if (frames.length > 0) {
              const mRes = spawnSync("bash", [shellPath(SCANNER), "--manifest"], {
                input: Buffer.concat(frames),
                timeout: 10000,
              });
              if (mRes.error || mRes.status === null) {
                block("Staged manifest scanner failed: " + (mRes.error ? mRes.error.message : "no status"));
              }
              const mStatus = mRes.status;
              const mOut = ((mRes.stdout || Buffer.alloc(0)).toString("utf8") + (mRes.stderr || Buffer.alloc(0)).toString("utf8")).trim();
              if (mStatus === 4) block("Private-info blocklist unresolvable (rc=4) — staged scan blocked");
              if (mStatus === 1) block("Private information detected in staged files (run git diff --cached to inspect). Unstage the file before committing.");
              if (mStatus === 2) block("Possible private information detected in staged files (run git diff --cached to inspect). Ask the user if safe to proceed.");
              if (mStatus !== 0) block("Staged scanner unexpected rc=" + mStatus + " — staged content not shown to avoid echoing private data");
            }
          }
        }

        // Also scan commit message if present (backward compat).
        const heredocMatch = command.match(/<<'?EOF'?\s*\n([\s\S]*?)\nEOF/);
        if (heredocMatch) {
          content = heredocMatch[1];
        } else {
          const msgMatch = command.match(/(?:-m\s+)(["'])([\s\S]*?)\1/);
          content = msgMatch ? msgMatch[2] : "";
        }
        if (!content) { approve(); }
      }
    }
  }

  if (!content) {
    approve();
  }

  // Resolve repo dir and private-status for Edit/Write tools.
  // Bash forge-write already resolved isPrivate above; Bash commit resolved above.
  if (toolName !== "Bash") {
    let repoDir = null;
    if (filePath) {
      // Edit/Write: resolve repo from file path
      try {
        const gitResult = spawnSync("git", ["-C", path.dirname(filePath), "rev-parse", "--show-toplevel"], {
          encoding: "utf8",
          timeout: 5000,
        });
        if (gitResult.status === 0 && gitResult.stdout) {
          repoDir = gitResult.stdout.trim();
        }
      } catch (e) {
        // Not in a git repo — continue with scan
      }
    }
    isPrivate = isPrivateRepo(repoDir);
  }

  // Run private-info scanner (skipped for private repos) and offensive scanner
  // (always), then merge results.
  {
    const label = filePath || "stdin";
    let outboundResult = null;
    if (!isPrivate) {
      outboundResult = spawnSync("bash", [shellPath(SCANNER), "--stdin", shellPath(label)], {
        input: content,
        encoding: "utf8",
        timeout: 10000,
      });
    }
    const offensiveResult = spawnSync("node", [shellPath(OFFENSIVE_SCANNER), "--stdin", shellPath(label)], {
      input: content,
      encoding: "utf8",
      timeout: 10000,
    });

    // Fail-closed: timeout / spawn error / unobservable status (either scanner)
    if (outboundResult && (outboundResult.error || outboundResult.status === null)) {
      const out = ((outboundResult.stdout || "") + (outboundResult.stderr || "")).trim();
      const msg = (outboundResult.error && outboundResult.error.message) || "no exit status";
      block(`Scanner failed (${msg}):\n${out}`);
    }
    if (offensiveResult.error || offensiveResult.status === null) {
      const out = ((offensiveResult.stdout || "") + (offensiveResult.stderr || "")).trim();
      const msg = (offensiveResult.error && offensiveResult.error.message) || "no exit status";
      block(`Offensive scanner failed (${msg}):\n${out}`);
    }

    const outboundStatus = outboundResult ? outboundResult.status : 0;
    const outboundOut = outboundResult
      ? ((outboundResult.stdout || "") + (outboundResult.stderr || "")).trim()
      : "";
    const offensiveStatus = offensiveResult.status;
    const offensiveOut = ((offensiveResult.stdout || "") + (offensiveResult.stderr || "")).trim();

    // Hard-block precedence: private-info hard > offensive hard > usage error >
    // private-info warn > offensive warn > approve.
    if (outboundStatus === 4) {
      block(`Private-info blocklist unresolvable (rc=4) — cannot scan:\n${outboundOut}`);
    }
    if (outboundStatus === 3) {
      block(`Scanner usage error (rc=3):\n${outboundOut}`);
    }
    if (offensiveStatus === 3) {
      block(`Offensive scanner usage error (rc=3):\n${offensiveOut}`);
    }
    if (outboundStatus === 1) {
      block(`Private information detected:\n${outboundOut}`);
    }
    if (offensiveStatus === 1) {
      block(`Offensive content detected:\n${offensiveOut}`);
    }
    if (outboundStatus === 2) {
      block(
        `Possible private information detected (warn-only):\n${outboundOut}\n\n` +
        `These patterns are flagged as likely false-positive-prone. ` +
        `Ask the user whether this content is safe to commit. ` +
        `If the user confirms it is safe, proceed. ` +
        `If genuinely safe long-term, suggest adding to .private-info-allowlist.`
      );
    }
    if (offensiveStatus === 2) {
      block(
        `Possible offensive content (warn-only):\n${offensiveOut}\n\n` +
        `Ask the user whether this content is safe to send. ` +
        `If the user confirms it is safe, proceed.`
      );
    }
    if (outboundStatus !== 0) {
      block(`Scanner unexpected rc=${outboundStatus}:\n${outboundOut}`);
    }
    if (offensiveStatus !== 0) {
      block(`Offensive scanner unexpected rc=${offensiveStatus}:\n${offensiveOut}`);
    }

    // JS dynamic WARN: only run when target is treated as PUBLIC.
    // Check content against known private repo names via the shared SSOT
    // matcher (hooks/lib/is-private-repo.js findPrivateName) — this and
    // bin/check-private-repo-name.js must never diverge on what counts as
    // a boundary (CPR-SSOT).
    if (!isPrivate) {
      const privateNames = await Promise.resolve(listPrivateRepoNames());
      const matched = findPrivateName(content, privateNames);
      if (matched !== null) {
        // Fixed literal — never interpolate `matched` (would leak the name).
        block(
          "warn: Private repository name detected in outbound content.\n" +
          "Do not include private repository names in public-facing content.\n" +
          "Remove or replace the private repo reference before proceeding."
        );
      }
    }

    approve();
  }
})().catch(function (e) {
  // Fail-open on unexpected async errors (approve() still goes through the ask-protected guard).
  approve();
});
