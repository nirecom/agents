# global-gitignore.ps1 — agents installer: global gitignore setup (Windows)
#
# Applies the agents-managed block to the global ignore layer (the default
# %XDG_CONFIG_HOME%\git\ignore or ~\.config\git\ignore, and the core.excludesFile target)
# by delegating to bin/global-ignore-apply, the single owner of the block (#3166).
# Usage: called from install.ps1, or directly as .\install\win\global-gitignore.ps1

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Warning "global-gitignore.ps1: node not found; global ignore block not applied (SessionStart applies it later)."
    exit 0
}

$Cli = Join-Path $PSScriptRoot "..\..\bin\global-ignore-apply"
& node $Cli
exit $LASTEXITCODE
