"use strict";
// Loads of prompt files (Read calls, skill starts, agent starts) in Claude Code transcripts, which add up
// to several GB: files are read in chunks, and only a line that can hold a wanted record is parsed.
// A transcript that cannot be read fails the whole scan: a partial count looks like a real one.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { toNativeOrNull } = require("../../../hooks/lib/path-normalize");
const { IN_REPO_BASE_REL } = require("../../../hooks/lib/worktree-base");

const CHUNK_BYTES = 4 * 1024 * 1024;
const LF = 10;
const LINKED_WORKTREE = /^[^/]+\/([^/]+)\/(.+)$/s;
const LOAD_MARKS = ['"Read"', '"Skill"', '"Agent"', "<command-name>"];
// A typed command is the whole message; the same tags further inside are quoted text.
const TYPED_COMMAND = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\/([^<\s]+)<\/command-name>/;
const SKILL_ALIASES = new Map([["wf-init", "workflow-init"]]);

const pathKey = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
const slashKey = (p) => pathKey(path.resolve(p).replace(/\\/g, "/"));
const below = (key, dir) => (key.startsWith(`${dir}/`) ? key.slice(dir.length + 1) : null);

function isDirectory(entry, full) {
  return entry.isDirectory() || (entry.isSymbolicLink() && !entry.name.endsWith(".jsonl") && fs.statSync(full).isDirectory());
}

// mainOnly: the transcripts directly in a project directory, without those of subagents.
// Links are followed only at the project level, where a relocated profile may use them.
function listTranscripts(dir, { mainOnly = false } = {}) {
  const files = [];
  const walk = (at, depth) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (depth === 0 ? isDirectory(entry, full) : entry.isDirectory()) {
        if (!mainOnly || depth === 0) walk(full, depth + 1);
      } else if (entry.name.endsWith(".jsonl") && depth > 0) files.push(full);
    }
  };
  try {
    walk(dir, 0);
  } catch (error) {
    throw new Error(`cannot list the transcripts: ${error.message}`, { cause: error });
  }
  if (files.length === 0) throw new Error(`no .jsonl transcript under ${dir}`);
  return files;
}

// ~/.claude/{skills,rules,agents} that link into this repo, as [key of the link, repo-relative key].
function homeLinks(rootKey) {
  const links = [];
  for (const name of ["skills", "rules", "agents"]) {
    const link = path.join(os.homedir(), ".claude", name);
    let real;
    try {
      real = fs.realpathSync(link);
    } catch {
      continue;
    }
    const rel = below(slashKey(real), rootKey);
    if (rel !== null) links.push([slashKey(link), rel]);
  }
  return links;
}

// repoKeyOf(root, explicitBase) -> function from an absolute path to its repo-relative key, or null outside
// the repo. Judged by spelling alone, because a removed linked worktree can no longer be asked.
function repoKeyOf(root, explicitBase) {
  const rootKey = slashKey(root);
  const repoName = path.posix.basename(rootKey);
  const bases = [path.join(root, IN_REPO_BASE_REL), explicitBase].filter(Boolean).map(slashKey);
  const links = homeLinks(rootKey);
  return (filePath) => {
    const native = typeof filePath === "string" ? toNativeOrNull(filePath) : null;
    if (native === null || !path.isAbsolute(native)) return null;
    const key = slashKey(native);
    const rel = below(key, rootKey);
    for (const base of bases) {
      // Under a base that also holds the main worktree, a directory of that worktree is not a task.
      if (rel !== null && below(rootKey, base) !== null) continue;
      const linked = LINKED_WORKTREE.exec(below(key, base) || "");
      if (linked && linked[1] === repoName) return linked[2];
    }
    if (rel !== null) return rel;
    for (const [link, target] of links) {
      const inside = below(key, link);
      if (inside !== null) return `${target}/${inside}`;
    }
    return null;
  };
}

// Calls onLine(buffer, start, end, marked) for each line; the buffer is only valid during the call.
// marked: the line holds one of the marks.
function forEachLine(file, { chunk, marks, checkTime }, onLine) {
  const scan = (buf, isLast) => {
    const next = marks.map((mark) => buf.indexOf(mark));
    let start = 0;
    while (start < buf.length) {
      let end = buf.indexOf(LF, start);
      if (end === -1) {
        if (!isLast) break;
        end = buf.length;
      }
      let marked = false;
      for (let i = 0; i < marks.length; i++) {
        if (next[i] !== -1 && next[i] < start) next[i] = buf.indexOf(marks[i], start);
        if (next[i] !== -1 && next[i] < end) marked = true;
      }
      onLine(buf, start, end, marked);
      start = end + 1;
    }
    return Buffer.from(buf.subarray(start));
  };
  const fd = fs.openSync(file, "r");
  try {
    let rest = Buffer.alloc(0);
    for (let n = fs.readSync(fd, chunk); n > 0; n = fs.readSync(fd, chunk)) {
      checkTime();
      const fresh = chunk.subarray(0, n);
      rest = scan(rest.length > 0 ? Buffer.concat([rest, fresh]) : fresh, false);
    }
    scan(rest, true);
  } finally {
    fs.closeSync(fd);
  }
}

// scanRecords({ files, since, deadline, marks, wants }, onRecord) -> number of broken lines.
// onRecord(record, file) gets every parsable line that holds a mark, and any other line while wants(file) is
// true. A file last written before `since` (epoch ms) is skipped. Past `deadline` (epoch ms) the scan throws.
function scanRecords({ files, since, deadline = Infinity, marks, wants = () => false }, onRecord) {
  const checkTime = () => {
    if (Date.now() > deadline) throw new Error("the deadline passed while the transcripts were read");
  };
  const options = { chunk: Buffer.allocUnsafe(CHUNK_BYTES), marks: marks.map((mark) => Buffer.from(mark)), checkTime };
  let broken = 0;
  const failures = [];
  for (const file of files) {
    checkTime();
    const onLine = (buf, start, end, marked) => {
      // A line that is not wanted is only checked for being cut off: parsing every line would cost minutes.
      if (!marked && !wants(file) && buf[start] === 0x7b && buf[end - 1] === 0x7d && end - start > 1) return;
      const text = buf.toString("utf8", start, end);
      if (text.trim() === "") return;
      let record;
      try {
        record = JSON.parse(text);
      } catch {
        broken++;
        return;
      }
      if (record !== null && typeof record === "object") onRecord(record, file);
    };
    try {
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.mtimeMs >= since) forEachLine(file, options, onLine);
    } catch (error) {
      if (error.syscall === undefined) throw error;
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new Error(`cannot read ${failures.length} transcripts: ${failures[0].message}`);
  return broken;
}

function toolCalls(record) {
  const content = record.type === "assistant" && record.message && record.message.content;
  return Array.isArray(content) ? content.filter((c) => c && c.type === "tool_use" && c.input) : [];
}

const skillName = (name) => SKILL_ALIASES.get(name) || name;

// Skills the record starts: by the Skill tool as { id, name }, or by a typed command as { name }.
function skillStarts(record) {
  const content = record.type === "user" && record.message && record.message.content;
  if (typeof content === "string") {
    const typed = TYPED_COMMAND.exec(content);
    return typed ? [{ name: skillName(typed[1]) }] : [];
  }
  return toolCalls(record).filter((c) => c.name === "Skill" && typeof c.input.skill === "string")
    .map((c) => ({ id: c.id, name: skillName(c.input.skill) }));
}

// A resumed session copies the records of the one before it, with the same uuid.
function firstSight() {
  const seen = new Set();
  return (id) => {
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
}

// countLoads({ dir, root, worktreeBase, files, since, until, deadline })
//   -> { loads: Map of file to { reads, skillStarts, agentStarts }, broken }
// since / until are epoch milliseconds, both inclusive.
function countLoads({ dir, root, worktreeBase, files, since, until, deadline }) {
  const loads = new Map(files.map((file) => [file, { reads: 0, skillStarts: 0, agentStarts: 0 }]));
  const loadOfKey = new Map(files.map((file) => [pathKey(file), loads.get(file)]));
  const keyOf = repoKeyOf(root, worktreeBase);
  const isNew = firstSight();
  const count = (id, load, column) => {
    if (load !== undefined && isNew(id)) load[column]++;
  };
  const broken = scanRecords({ files: listTranscripts(dir), since, deadline, marks: LOAD_MARKS }, (record) => {
    const at = Date.parse(record.timestamp);
    if (!(at >= since && at <= until)) return;
    const calls = toolCalls(record).filter((c) => c.name === "Read" || c.name === "Agent");
    const skills = skillStarts(record);
    if (calls.length + skills.length === 0 || !isNew(record.uuid)) return;
    for (const { id, name } of skills) count(id, loads.get(`skills/${name}/SKILL.md`), "skillStarts");
    for (const { id, name, input } of calls) {
      if (name === "Read") count(id, loadOfKey.get(keyOf(input.file_path)), "reads");
      else count(id, loads.get(`agents/${input.subagent_type}.md`), "agentStarts");
    }
  });
  return { loads, broken };
}

module.exports = { listTranscripts, repoKeyOf, scanRecords, skillStarts, firstSight, countLoads };
