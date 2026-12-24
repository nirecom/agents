# VS Code Worktree Repair

## Worktree session visibility

The `anthropic.claude-code` VS Code extension hardcodes `includeWorktrees:!1` in its
session-list call, so sessions whose cwd is inside a linked git worktree never appear in
the extension's session list — and every extension auto-upgrade overwrites a manual fix.

Launching VS Code with `codes` re-applies the patch automatically (best-effort; see
`bin/codes-launch.sh` / `bin/codes-launch.ps1`). That one Node.js start also prunes stub
sessions incrementally and prints the launcher's config block (see below). To run it by hand, use `bin/vscode-cc-repair/index.js`:

```sh
node bin/vscode-cc-repair/index.js           # apply for real (writes to disk)
node bin/vscode-cc-repair/index.js --dry-run # report without writing
```

The tool classifies each installed bundle and refuses rather than guessing when it sees a
shape it does not recognize. It writes `extension.js.bak` only when that file is absent —
a `.bak` left by an earlier run or an older version is preserved as-is, never refreshed.

### Patch site and refusal rules

The site is located by the `sessionListOptions(){return{` anchor. Only the single
`includeWorktrees:` directly in that object literal (depth 1) is flipped `!1` to `!0`; other
sites, such as the `includeWorktrees:!1` in `resolveSession` (2.1.300), are left alone.

| Situation | Result |
|-----------|--------|
| No anchor, but an `includeWorktrees` literal exists | refused, `reason=no-anchor` |
| No anchor and no literal | `absent` |
| More than one anchor | refused, `reason=multiple-anchors` |
| Anchor without the key | refused `reason=no-anchor-key` (`absent` when no literal exists) |
| Anchor not preceded by `{ } , ;` (or file start), method body not closed by `}` followed by `} , ;`, an identifier start, or file end, literal unscannable, or key not unique at depth 1 | refused, `reason=ambiguous-anchor` |

`--legacy-single-literal` opts into the pre-#2683 rule (exactly one boolean literal anywhere
in the bundle). It is an unsupported fallback, not the default, and applies consistently to the
initial classification, the race re-check, and the post-write verify.

Each per-directory report line carries ` anchor=<n> anchor-value=<v>` after `key=`, where
`<v>` is one of `falsy`, `truthy`, `dynamic`, `unsupported`, `unknown`, `none`, `ambiguous`,
or `-`. An unreadable extension root is reported as `failed  <root>  reason=root-unreadable`;
a candidate root counts as absent only on `ENOENT`/`ENOTDIR`, so any other stat error keeps it
and ends `failed` or refused instead of being skipped silently.

Patching the on-disk bundle does not touch the running extension host. After a successful
patch, run VS Code's **Developer: Reload Window** before worktree sessions become visible.

## Stub session cleanup

`codes` runs stub session cleanup automatically on every launch, before VS Code starts. To run it manually:

```sh
node bin/vscode-cc-repair/index.js --prune-stub-sessions --dry-run  # preview
node bin/vscode-cc-repair/index.js --prune-stub-sessions            # apply
```

A stub is removed only when another copy of the same session carries a real transcript
record for it; anything else is reported and kept. Removed stubs are renamed to
`<uuid>.jsonl.bak` (never deleted outright), so they can be recovered by dropping the suffix.

The prune is gated on the patch: when any extension directory ends `refused` or `failed`
(including an unreadable root), the prune pass is skipped even with `--dry-run`, the report
says `prune-skipped: the extension patch refused or failed — stub sessions left in place`, and
the exit code is 1. `absent` and `already` directories do not stop the prune.

`--prune-stub-sessions` is **destructive by default** — always run `--dry-run` first.

Project directories derived from the OS temp directory are not scanned, by a full scan or an
incremental run: sessions started by tests pile up there and would dominate the scan time.
The project directory of the folder passed as `--launch-folder` is the exception. Project
directory names are a lossy encoding of the path, so a sibling such as `/tmp-foo` is
skipped along with `/tmp`.

### Incremental prune

`--prune-incremental` (requires `--prune-stub-sessions`) classifies only the session files
changed since the last successful incremental run; for each of them classified as a stub,
every copy of the same session found by name in any projects root joins its group. `--launch-folder <abs dir>` (requires `--prune-incremental`) also classifies
the whole project directory of the folder `codes` opened (for a linked worktree, its main
checkout). One line before `prune-summary:` reports the run:
`prune-mode: <full|incremental> reason=<r> changed-dirs=<n> launch-dir=<none|found|not-found> searched=<m>`.

The stamp lives at `~/.claude/vscode-cc-repair/prune-stamp.json` (one entry per projects
root) and advances only after a run with no failure (a scan error included), outside
`--dry-run`. A run falls back to a full scan of every root when, for any root:

- the stamp is missing, unreadable, or invalid, or has no entry for the root (`no-stamp` / `no-root-entry`);
- `VSCODE_CC_PRUNE_FULL_SCAN_HOURS` hours passed since the last full scan (`interval`; default 24);
- `VSCODE_CC_PRUNE_FULL_SCAN_HOURS=0` (`always-full`).

Deleting the stamp file forces the next run to be a full scan.

### Config block

`--config-var <spec>` (repeatable; `NAME` or `NAME=<enc default>`) prints a block first,
before any report line, so the launcher reads its settings without another Node.js start:

```text
@@config-block v1 begin
var <NAME> <kind> =<enc value>
@@config-block v1 end <count>
```

`<enc>` percent-encodes every UTF-8 byte outside `[A-Za-z0-9._~-]` as `%XX`; `<kind>` is
`on`, `off`, `unset`, `unrecognized`, or `failed`. `bin/get-config-var --multi SPEC...` (`-Multi` in PowerShell)
prints the same block and is the launcher's fallback when the block is missing or invalid.
A bad spec exits 2 (64 for `get-config-var`) before anything is written; so does a repair run
whose `hooks/lib/config-flag.js` cannot be loaded to validate the specs.
