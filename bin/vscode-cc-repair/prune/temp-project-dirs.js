// Recognises session-store directories of sessions run under the OS temp directory (#2508),
// which the prune scans leave out. Names are matched as encodeCwd spells them
// (hooks/lib/transcript-paths.js), but by the rules of the requested platform.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function tempDirPrefixes(options) {
  const opts = options || {};
  const platform = opts.platform || process.platform;
  const tmpdir = 'tmpdir' in opts ? opts.tmpdir : os.tmpdir();
  const env = opts.env || process.env;
  const realpath = opts.realpath || fs.realpathSync.native;
  const api = platform === 'win32' ? path.win32 : path.posix;

  const spellings = (dir) => {
    if (!dir) return [];
    const out = [api.resolve(dir)];
    try { out.push(api.resolve(realpath(dir))); } catch { /* unresolved spelling only */ }
    return out;
  };
  const homes = spellings(opts.home === undefined ? os.homedir() : opts.home);
  // A temp root covering home would exclude every project below it.
  const tooBroad = (dir) => dir === api.parse(dir).root || homes.some((home) => {
    const rel = api.relative(dir, home);
    return !api.isAbsolute(rel) && rel.split(api.sep)[0] !== '..';
  });

  const candidates = [tmpdir];
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) candidates.push(api.join(env.LOCALAPPDATA, 'Temp'));
  } else {
    candidates.push('/tmp', platform === 'darwin' ? '/private/tmp' : '/var/tmp');
  }
  const names = candidates
    .flatMap(spellings)
    .filter((dir) => !tooBroad(dir))
    .map((dir) => dir.toLowerCase().replace(/[^a-z0-9]/g, '-'));
  return Array.from(new Set(names));
}

function isTempProjectName(name, prefixes) {
  const lower = String(name).toLowerCase();
  return prefixes.some((prefix) => lower === prefix || lower.startsWith(prefix + '-'));
}

// A predicate over depth-1 directory names; launchName (lower-case or null) is never skipped.
function tempDirSkip(launchName) {
  const prefixes = tempDirPrefixes();
  return (name) => name.toLowerCase() !== launchName && isTempProjectName(name, prefixes);
}

module.exports = { tempDirPrefixes, isTempProjectName, tempDirSkip };
