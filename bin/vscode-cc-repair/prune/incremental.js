// The incremental prune (#2508). A trusted per-root stamp lets the pass open only the
// depth-1 directories whose mtime moved past baseMs and classify only the session files that
// appeared or changed there; the real copies of those classified stub are then looked up by
// name in every depth-1 directory of every root. The launch folder's own directory is
// classified in full on every run. When any root lacks a trusted stamp or is past its
// full-scan interval, every root takes the ordinary full walk together, so grouping always
// spans roots. Verdicts and the acting half are shared with the full pass. Both walks leave
// out temp-derived depth-1 directories other than the launch folder's.
'use strict';

const fs = require('fs');
const path = require('path');

const { caseFoldPath, realPathKey } = require('../primitives');
const { SESSION_FILE_PATTERN, planPruneRoots, planGroups, classifySessionFile } = require('../prune');
const { executePrunePlan } = require('./execute');
const { tempDirSkip } = require('./temp-project-dirs');
const stamp = require('./stamp');

const HOUR_MS = 60 * 60 * 1000;
const BASE_MARGIN_MS = 10 * 60 * 1000;
// Up to this many names, one lstat per directory and name beats reading every directory.
const LSTAT_MAX_NAMES = 3;

const newest = (st) => Math.max(st.mtimeMs || 0, st.ctimeMs || 0, st.birthtimeMs || 0);

// The session-store directory name the launch folder's sessions live under, lower-cased, or
// null. A linked worktree resolves to its main worktree (dirname of the common .git dir).
function launchDirName(launchFolder) {
  if (!launchFolder) return null;
  try {
    const { classifyWorktreeLeftover } = require('../../../hooks/workflow-state/resolve-worktree-path.js');
    const { encodeCwd } = require('../../../hooks/lib/transcript-paths.js');
    let main = launchFolder;
    const c = classifyWorktreeLeftover(launchFolder);
    if (c.kind === 'owned' && c.commonDir && path.basename(c.commonDir) === '.git') main = path.dirname(c.commonDir);
    try { main = fs.realpathSync.native(main); } catch { /* keep the resolved spelling */ }
    return encodeCwd(main).toLowerCase();
  } catch {
    return null;
  }
}

// Depth-1 directories of root not skipped: [{ name, dir, root, mtimeMs }]; a read failure is a scan error.
function listTopDirs(root, skip, scanErrors) {
  let dirents;
  try {
    dirents = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    scanErrors.push({ root, path: root, code: error.code || 'EIO' });
    return [];
  }
  const dirs = [];
  for (const d of dirents) {
    if (!d.isDirectory() || d.isSymbolicLink() || skip(d.name)) continue;
    const dir = path.join(root, d.name);
    try {
      dirs.push({ name: d.name, dir, root, mtimeMs: fs.lstatSync(dir).mtimeMs });
    } catch (error) {
      scanErrors.push({ root, path: dir, code: error.code || 'EIO' });
    }
  }
  return dirs;
}

// Session files of dir: all of them (whole) or only those touched after baseMs.
function sessionFilesIn(root, dir, baseMs, whole, scanErrors) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    scanErrors.push({ root, path: dir, code: error.code || 'EIO' });
    return [];
  }
  const out = [];
  for (const name of names.sort()) {
    if (!SESSION_FILE_PATTERN.test(name)) continue;
    const file = path.join(dir, name);
    const st = lstatOrNull(root, file, scanErrors);
    if (st && st.isFile() && (whole || newest(st) > baseMs)) out.push({ file, root });
  }
  return out;
}

// lstat that is silent only for ENOENT (gone since the listing, or no copy there); any other
// failure is a scan error, so the run does not advance the stamp.
function lstatOrNull(root, file, scanErrors) {
  try {
    return fs.lstatSync(file, { throwIfNoEntry: false }) || null;
  } catch (error) {
    if (error.code !== 'ENOENT') scanErrors.push({ root, path: file, code: error.code || 'EIO' });
    return null;
  }
}

// Every depth-1 copy of the given names in dirs ([{ dir, root }], any root): lstat per name
// for a few, a readdir index for many.
function findCopies(dirs, names, scanErrors) {
  const found = [];
  if (names.length <= LSTAT_MAX_NAMES) {
    for (const { dir, root } of dirs) {
      for (const name of names) {
        const file = path.join(dir, name);
        const st = lstatOrNull(root, file, scanErrors);
        if (st && st.isFile()) found.push({ file, root });
      }
    }
    return found;
  }
  const wanted = new Set(names.map(caseFoldPath));
  for (const { dir, root } of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      scanErrors.push({ root, path: dir, code: error.code || 'EIO' });
      continue;
    }
    for (const e of entries) {
      if (e.isFile() && wanted.has(caseFoldPath(e.name))) found.push({ file: path.join(dir, e.name), root });
    }
  }
  return found;
}

// entries: [{ root, baseMs }], every root with a trusted stamp. Changed and launch dirs of
// every root feed one pool; only stub names are searched, in every root's depth-1 dirs.
function planIncremental(entries, launchName, acc) {
  const allDirs = [];
  const fresh = [];
  const skip = tempDirSkip(launchName);
  for (const { root, baseMs } of entries) {
    for (const d of listTopDirs(root, skip, acc.scanErrors)) {
      allDirs.push(d);
      const isLaunch = launchName !== null && d.name.toLowerCase() === launchName;
      if (isLaunch) acc.launchFound = true;
      if (d.mtimeMs > baseMs) acc.changedDirs += 1;
      if (isLaunch || d.mtimeMs > baseMs) fresh.push(...sessionFilesIn(root, d.dir, baseMs, isLaunch, acc.scanErrors));
    }
  }
  const stubNames = new Map();
  for (const e of fresh) {
    if (classifySessionFile(e.file).verdict === 'stub') stubNames.set(caseFoldPath(path.basename(e.file)), path.basename(e.file));
  }
  const names = Array.from(stubNames.values());
  acc.searched += names.length;
  const seen = new Set();
  const groups = new Map();
  for (const entry of fresh.concat(names.length ? findCopies(allDirs, names, acc.scanErrors) : [])) {
    const key = realPathKey(entry.file);
    if (seen.has(key)) continue;
    seen.add(key);
    const name = caseFoldPath(path.basename(entry.file));
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  }
  acc.scanned += seen.size;
  return planGroups(Array.from(groups.values()));
}

// runIncremental({ home, roots, launchFolder, dryRun, onEntry, now }) -> the pruneRoots result
// plus { mode, reason, changedDirs, launchDir, searched, commit() }; commit() writes the stamp.
function runIncremental(options) {
  const now = options.now == null ? Date.now() : options.now;
  const hours = stamp.fullScanHours();
  const current = stamp.readStamp(options.home);
  const acc = { scanErrors: [], scanned: 0, changedDirs: 0, searched: 0, launchFound: false };
  const entries = [];
  let fullReason = null;
  for (const root of options.roots) {
    const entry = stamp.rootEntry(current, root, now);
    let reason = null;
    if (!entry) reason = current ? 'no-root-entry' : 'no-stamp';
    else if (hours === 0) reason = 'always-full';
    else if (now - entry.fullScanMs >= hours * HOUR_MS) reason = 'interval';
    fullReason = fullReason || reason;
    entries.push({ root, baseMs: entry ? entry.baseMs : 0, fullScanMs: entry ? entry.fullScanMs : 0 });
  }
  let planned;
  const launchName = launchDirName(options.launchFolder);
  if (fullReason) {
    planned = planPruneRoots({ roots: options.roots, launchName });
    acc.scanErrors.push(...planned.scanErrors);
    acc.scanned = planned.scanned;
  } else {
    planned = planIncremental(entries, launchName, acc);
  }
  const updates = entries.map((e) => ({ root: e.root, baseMs: now - BASE_MARGIN_MS, fullScanMs: fullReason ? now : e.fullScanMs }));
  const tally = executePrunePlan({ plan: planned.plan, dryRun: options.dryRun === true, onEntry: options.onEntry });
  let launchDir = 'none';
  if (options.launchFolder && !fullReason) launchDir = acc.launchFound ? 'found' : 'not-found';
  return {
    roots: options.roots, scanned: acc.scanned, groups: planned.groups, scanErrors: acc.scanErrors, tally,
    mode: fullReason ? 'full' : 'incremental',
    reason: fullReason || 'fresh-stamp',
    changedDirs: acc.changedDirs, launchDir, searched: acc.searched,
    commit: () => stamp.writeStamp(options.home, updates),
  };
}

function modeLine(result) {
  return 'prune-mode: ' + result.mode + ' reason=' + result.reason + ' changed-dirs=' + result.changedDirs +
    ' launch-dir=' + result.launchDir + ' searched=' + result.searched;
}

module.exports = { runIncremental, modeLine, launchDirName, LSTAT_MAX_NAMES };
