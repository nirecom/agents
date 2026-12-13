// --config-var (#2508): lets the `codes` launcher read its config through the repair run it
// already makes, instead of one extra Node.js start per variable. The block format and the
// value resolution are owned by hooks/lib/config-flag.js; this module only bridges to it.
// Fails closed: when that module cannot be loaded, --config-var specs cannot be validated, so
// the run exits 2 before touching anything; a run without --config-var never loads it.
'use strict';

const { warn } = require('./primitives');

const CONFIG_FLAG = '../../hooks/lib/config-flag.js';

function loadConfigFlag() {
  try {
    return require(CONFIG_FLAG);
  } catch {
    return null;
  }
}

// validateSpecs(specs) -> null when acceptable, else the exit code 2 (an invalid spec, or a
// config-flag.js that cannot be loaded to judge it).
function validateSpecs(specs) {
  if (specs.length === 0) return null;
  const lib = loadConfigFlag();
  if (!lib || typeof lib.parseConfigSpecs !== 'function' || typeof lib.formatConfigBlock !== 'function') {
    warn('--config-var: hooks/lib/config-flag.js could not be loaded — specs cannot be validated');
    return 2;
  }
  try {
    lib.parseConfigSpecs(specs);
    return null;
  } catch (error) {
    warn('--config-var: ' + error.message);
    return 2;
  }
}

// writeConfigBlock(specs) — the block on stdout, never the #2361 provenance warning.
function writeConfigBlock(specs) {
  if (specs.length === 0) return;
  const lib = loadConfigFlag();
  if (!lib || typeof lib.formatConfigBlock !== 'function') {
    warn('--config-var: hooks/lib/config-flag.js could not be loaded — no config block written');
    return;
  }
  try {
    process.stdout.write(lib.formatConfigBlock(lib.parseConfigSpecs(specs), { repoRoot: '' }));
  } catch (error) {
    warn('--config-var: config block not written (' + error.message + ')');
  }
}

module.exports = { validateSpecs, writeConfigBlock };
