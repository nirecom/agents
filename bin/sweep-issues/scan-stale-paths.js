#!/usr/bin/env node
'use strict';

// bin/sweep-issues/scan-stale-paths.js — the only place that finds repository paths in issue text
// (extractPaths), the SSOT for what is a safe path token (tokenRejectReason), and the tier-2 scan.
// CLI: reads an issue JSON array on stdin and the state of each path from the moved-paths TSV of
// --moves; writes a headerless TSV: number / status / missing_count / total_count / tokens_csv.
// status: stale (every path gone), undetermined (some unknown, the rest gone), live, no-tokens.
// SECURITY: tokens derive from issue text anyone can write, so each consumer of a CSV of them
// (verify-candidate.sh, run-evidence-test.sh) re-applies this grammar through --check-tokens.
// tokens_csv is a TSV column of its own: it must never contain a TAB.

const fs = require('fs');
const { parseMoves } = require('./moves-tsv');

// Parser/regex SSOT for this file (registered in bin/check-table-driven.sh
// PARSER_TARGETS). Only these top-level directories and extensions are
// considered repository path tokens. The scanning form and the anchored
// validation form are derived from ONE pattern so they can never drift.
const TOKEN_PATTERN =
  '(bin|hooks|skills|tests|rules|agents|install|docs)/[A-Za-z0-9._/-]+\\.(js|sh|md|py|ps1|json)';
const TOKEN_RE = new RegExp(`\\b${TOKEN_PATTERN}\\b`, 'g');
const TOKEN_ANCHORED_RE = new RegExp(`^${TOKEN_PATTERN}$`);

// A path with one of these next to it is part of a URL or of a longer path.
const GLUED_BEFORE_RE = /[A-Za-z0-9_./\\:@$~%#?&=+-]$/;
const GLUED_AFTER_RE = /^(?:[A-Za-z0-9_/\\-]|\.[A-Za-z0-9])/;

// The single definition of "this token is not a usable repository path".
// Returns '' when the token is safe, otherwise a short machine-readable reason.
function tokenRejectReason(token) {
  if (typeof token !== 'string' || token.length === 0) return 'empty';
  if (token.split('/').includes('..')) return 'path-traversal';
  if (!TOKEN_ANCHORED_RE.test(token)) return 'not-a-repository-path-token';
  return '';
}

const USAGE = [
  'Usage: scan-stale-paths.js --moves <file> [--repo-root <dir>] [--all]',
  '       scan-stale-paths.js --check-tokens <csv>',
  '',
  'Reads a `gh issue list --json number,title,body` array on stdin and writes',
  'a headerless TSV: number / status / missing_count / total_count / tokens_csv.',
  '',
  '  --moves <file>       The TSV of moved-paths.js that holds the state of each path.',
  '  --repo-root <dir>    Accepted for compatibility; the disk is not probed.',
  '  --all                Also emit `live` and `no-tokens` rows (default: `stale` and',
  '                       `undetermined` only).',
  '  --check-tokens <csv> Validation mode: no stdin; emits accept/reject rows for',
  '                       each CSV token against this file\'s token grammar.',
].join('\n');

function fail(message) {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { moves: null, all: false, checkTokens: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (['--moves', '--repo-root', '--check-tokens'].includes(arg)) {
      if (i + 1 >= argv.length) fail(`${arg} requires an argument`);
      i += 1;
      if (arg === '--moves') opts.moves = argv[i];
      if (arg === '--check-tokens') opts.checkTokens = argv[i];
    } else if (arg === '--all') {
      opts.all = true;
    } else if (arg === '-h' || arg === '--help') {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

// extractPaths({title, body}) -> [{path, field, start, end, independent}], every occurrence, title
// first; start / end index the original string. A traversal token is never a repository path.
function extractPaths(issue) {
  const found = [];
  for (const field of ['title', 'body']) {
    const text = issue[field];
    if (typeof text !== 'string') continue;
    for (const match of text.matchAll(TOKEN_RE)) {
      if (tokenRejectReason(match[0]) !== '') continue;
      const start = match.index;
      const end = start + match[0].length;
      const independent =
        !GLUED_BEFORE_RE.test(text.slice(Math.max(0, start - 1), start)) &&
        !GLUED_AFTER_RE.test(text.slice(end, end + 2));
      found.push({ path: match[0], field, start, end, independent });
    }
  }
  return found;
}

const uniquePaths = (occurrences) => [...new Set(occurrences.map((o) => o.path))];

// classifyIssue(issue, moves) — a path the Map does not list counts as unknown.
function classifyIssue(issue, moves) {
  const tokens = uniquePaths(extractPaths(issue));
  const count = (state) =>
    tokens.filter((token) => (moves.has(token) ? moves.get(token).state : 'unknown') === state).length;
  const missing = count('gone');

  let status = 'live';
  if (tokens.length === 0) status = 'no-tokens';
  else if (missing === tokens.length) status = 'stale';
  else if (missing + count('unknown') === tokens.length) status = 'undetermined';

  return {
    number: issue.number,
    status,
    missing,
    total: tokens.length,
    tokensCsv: tokens.join(','),
  };
}

function writeLines(lines) {
  if (lines.length > 0) process.stdout.write(`${lines.join('\n')}\n`);
}

// --check-tokens: re-apply the grammar to a CSV produced elsewhere. Emits one
// row per non-blank token so the caller can log every rejection instead of
// silently dropping it. Always exit 0 — a rejected token is a finding, not an
// error of this tool.
function checkTokensMode(csv) {
  const lines = [];
  for (const raw of String(csv).split(',')) {
    const token = raw.trim();
    if (token === '') continue;
    const reason = tokenRejectReason(token);
    lines.push(reason === '' ? `accept\t${token}` : `reject\t${token}\t${reason}`);
  }
  writeLines(lines);
}

function readMoves(file) {
  try {
    return parseMoves(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fail(`cannot use --moves ${file}: ${err.message}`);
  }
}

function readIssues() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch (err) {
    fail(`cannot read stdin: ${err.message}`);
  }
  let issues;
  try {
    issues = JSON.parse(raw.trim() === '' ? '[]' : raw);
  } catch (err) {
    fail(`stdin is not valid JSON: ${err.message}`);
  }
  if (!Array.isArray(issues)) fail('stdin JSON must be an array of issues');
  return issues.filter((issue) => issue !== null && typeof issue === 'object');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.checkTokens !== null) {
    checkTokensMode(opts.checkTokens);
    return;
  }
  if (!opts.moves) fail('--moves <file> is required');

  const moves = readMoves(opts.moves);
  const shown = opts.all ? null : ['stale', 'undetermined'];
  const rows = readIssues().map((issue) => classifyIssue(issue, moves));
  writeLines(
    rows
      .filter((row) => shown === null || shown.includes(row.status))
      .map((row) => [row.number, row.status, row.missing, row.total, row.tokensCsv].join('\t')),
  );
}

module.exports = { extractPaths, uniquePaths, classifyIssue, tokenRejectReason };

if (require.main === module) main();
