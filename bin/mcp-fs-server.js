#!/usr/bin/env node
'use strict';
// bin/mcp-fs-server.js — the MCP stdio server a codex reviewer reads one repository through (#2929 Step 20).
// This file is the RPC exchange and the tool list; bin/lib/mcp-fs-server/ holds the tools and the access rule.
// Error codes: -32000 refused (a denied name, outside the root, an unknown tool, a bad argument), -32001 the target cannot be
// returned (missing, too large, binary), -32603 a failure of the server or of its read record.

const readline = require('node:readline');
const { resolveRoot, statTarget, readTarget } = require('./lib/mcp-fs-server/access');
const { searchText } = require('./lib/mcp-fs-server/search');
const { served, unserved, appendRecords } = require('./lib/mcp-fs-server/read-log');

if (!process.env.REPO_ROOT) {
  process.stderr.write('REPO_ROOT not set\n');
  process.exit(2);
}
const ROOT = resolveRoot(process.env.REPO_ROOT);

const REFUSED = -32000;
const NOT_RETURNED = -32001;
const FAILED = -32603;
const CODE_OF = { denied: REFUSED, missing: NOT_RETURNED, 'too-large': NOT_RETURNED, binary: NOT_RETURNED, unreadable: FAILED };

const MCP_FS_DEBUG = process.env.MCP_FS_DEBUG === '1';
function dbg(msg) { if (MCP_FS_DEBUG) process.stderr.write('[mcp-fs] ' + msg + '\n'); }

// A tool returns { text, records? } or { error: { code, message }, records? }.
const refused = (message) => ({ error: { code: REFUSED, message } });

function notReturned({ status, rel, message }) {
  const code = CODE_OF[status];
  return { error: { code, message }, records: code === NOT_RETURNED ? [unserved(rel, 'target', status)] : [] };
}

function readFile(args) {
  if (typeof args.path !== 'string' || args.path === '') return refused('path argument required');
  const target = statTarget(ROOT, args.path);
  const read = target.status === 'ok' ? readTarget(target) : target;
  if (read.status !== 'ok') return notReturned(read);
  dbg('serve: ' + args.path);
  return { text: read.bytes.toString('utf8'), records: [served(read.rel, read.bytes)] };
}

function search(args) {
  const found = searchText(ROOT, args);
  if (found.status !== 'ok') return notReturned(found);
  return { text: found.text, records: found.unread.map(({ rel, reason }) => unserved(rel, 'search', reason)) };
}

const TOOLS = [
  {
    name: 'read_file',
    description: 'Read a text file from the repository (REPO_ROOT-confined)',
    run: readFile,
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Repo-relative or absolute path' } },
      required: ['path'],
    },
  },
  {
    name: 'search_text',
    description: 'Find a literal text (not a regular expression) in the repository, line by line; returns <path>:<line>: <text>',
    run: search,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The text to find, case-sensitive, within one line' },
        path: { type: 'string', description: 'The directory or file to search; the whole repository when omitted' },
      },
      required: ['query'],
    },
  },
];

// Loaded only when on: off must touch neither the command nor the index.
if (process.env.CODEGRAPH === 'on') {
  const { codegraphExplore } = require('./lib/mcp-fs-server/codegraph');
  TOOLS.push({
    name: 'codegraph_explore',
    description: 'Source, callers and call paths of the symbols a query names, from the index of the repository; the index can lag behind the files',
    run: (args) => codegraphExplore(ROOT.real, args),
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Symbol names, file names or a question (up to 1000 characters)' },
        max_files: { type: 'integer', minimum: 1, maximum: 20, description: 'The most files to return source from' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  });
}

if (process.env.MCP_FS_REVIEW_MANIFEST) {
  const { reviewInputTools } = require('./lib/mcp-fs-server/review-input');
  TOOLS.push(...reviewInputTools({ REFUSED, NOT_RETURNED }));
}

function callTool(params) {
  const { name, arguments: args } = params || {};
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return refused(`unknown tool: ${name}`);
  try {
    const reply = tool.run(args && typeof args === 'object' ? args : {});
    try {
      appendRecords(reply.records || []);
    } catch {
      return { error: { code: FAILED, message: 'the read record cannot be written' } };
    }
    return reply;
  } catch {
    return { error: { code: FAILED, message: `${name} failed` } };
  }
}

function handleToolsCall(id, params) {
  const { text, error } = callTool(params);
  if (error) {
    dbg('deny: ' + error.message);
    return { jsonrpc: '2.0', id, error };
  }
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } };
}

function handleToolsList(id) {
  const tools = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  return { jsonrpc: '2.0', id, result: { tools } };
}

function handleInitialize(id) {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'mcp-fs-server', version: '1.0.0' },
    },
  };
}

function dispatch(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
  }
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      return handleInitialize(id);
    case 'initialized':
      return null; // notification, no response
    case 'tools/list':
      return handleToolsList(id);
    case 'tools/call':
      return handleToolsCall(id, params);
    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

// stdin → line-delimited JSON RPC
process.stdin.resume();
process.stdin.setEncoding('utf8');

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const response = dispatch(trimmed);
  if (response !== null) {
    process.stdout.write(JSON.stringify(response) + '\n');
  }
});

rl.on('close', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
