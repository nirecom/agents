# Installer rerun judgement

After a PR is merged, `/worktree-end` tells the user whether to run the installer again. This page
records what that answer means and why it is judged the way it is. The declaration format and its
roles are owned by the header of
[install/deployed-sources.txt](../../../install/deployed-sources.txt).

## What is judged

A rerun is needed when a change does not take effect until the installer runs. That depends on how
a file is deployed, not on where it lives:

- A file behind a symlink takes effect at once; only its appearance or disappearance matters.
- A copied or assembled file takes effect only after a rerun, wherever it is kept.
- A file under `install/` that no installer runs, or that is read at run time, needs no rerun.

Each repo declares how its own files are deployed, in its own `install/deployed-sources.txt`.
The judge is [detect-restart-installer.js](../../../skills/worktree-end/scripts/detect-restart-installer.js).

## Why it leans toward asking

A needless rerun costs the user a few minutes; a missed one leaves a stale deployment that nothing
reports. So:

- An undeclared path keeps the location rule (`install/` means rerun), so a new script is never
  silently skipped.
- Declarations from before and after the change both count, so a PR cannot drop its own row to
  escape the judgement.
- Missing or malformed information (the file list, the declaration, a shebang) is reported as
  "could not be judged" and asks for a rerun.

## Known limits

- Only the primary PR of a session is judged; a sibling repo's PR is not.
- The declaration is maintained by hand: a file the installers start using outside `install/`
  is missed until it gets a row.
