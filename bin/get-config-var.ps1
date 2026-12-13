<#
.SYNOPSIS
  get-config-var — read a .env config var.
.DESCRIPTION
  --IsOff exit codes: 0 (OFF) | 1 (explicit ON) | 2 (unset, no default) |
  3 (unrecognized value) | 4 (internal failure).
  Usage error (missing Name): exit 64.
  Resolution: $PSScriptRoot/../hooks/lib/load-env.js (this script's own checkout).
  -Multi SPEC[] (#2508): SPEC is NAME or NAME=<enc default> (an element may hold several
  space-separated SPECs); prints the config block that
  hooks/lib/config-flag.js formats (begin line, one "var <NAME> <kind> =<enc value>" per
  SPEC, end line with the count), in one Node.js start. Exit 64 on a bad SPEC; prints
  nothing when config-flag.js cannot be loaded. Never writes the #2361 provenance warning.
#>
param(
  [switch]$IsOff,
  [string]$RepoRoot = "",
  [string[]]$Multi,
  [Parameter(Position=0)][string]$Name,
  [Parameter(Position=1)][string]$Default = ""
)

if ($PSBoundParameters.ContainsKey('Multi')) {
  $specRe = '^[A-Za-z_][A-Za-z0-9_]*(=([A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})*)?$'
  # The spec grammar admits no space, so one space-joined string splits back losslessly.
  $Multi = @($Multi | ForEach-Object { "$_" -split ' ' } | Where-Object { $_ -ne '' })
  if (-not $Multi -or $Multi.Count -eq 0) {
    Write-Error "usage: get-config-var -Multi <SPEC[]>"
    exit 64
  }
  foreach ($spec in $Multi) {
    if ($spec -cnotmatch $specRe) {
      [Console]::Error.WriteLine("get-config-var: invalid config spec: $spec")
      exit 64
    }
  }
  $multiPath = $MyInvocation.MyCommand.Path
  $multiItem = Get-Item $multiPath -ErrorAction SilentlyContinue
  if ($multiItem -and $multiItem.Target) { $multiPath = $multiItem.Target }
  $multiRoot = Split-Path (Split-Path $multiPath -Parent) -Parent
  $env:GETCV_CONFIG_FLAG = ((Join-Path $multiRoot 'hooks/lib/config-flag.js') -replace '\\', '/')
  $env:GETCV_SPECS = $Multi -join ' '
  $env:GETCV_REPO_ROOT = $RepoRoot
  $multiScript = @'
const e = process.env; let lib = null;
try { lib = require(e.GETCV_CONFIG_FLAG); } catch (_e) { lib = null; }
const a = { mode: "block", name: e.GETCV_SPECS || "", repoRoot: e.GETCV_REPO_ROOT || "", provenance: false };
for (const k of ["GETCV_CONFIG_FLAG", "GETCV_SPECS", "GETCV_REPO_ROOT"]) delete e[k];
if (lib) lib.runCli(a);
'@
  $blockLines = & node -e $multiScript
  $nodeExit = $LASTEXITCODE
  foreach ($k in @('GETCV_CONFIG_FLAG', 'GETCV_SPECS', 'GETCV_REPO_ROOT')) { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }
  if ($nodeExit -eq 64) { exit 64 }
  foreach ($line in @($blockLines)) { if ($null -ne $line) { Write-Output $line } }
  exit 0
}

if (-not $Name) {
  Write-Error "usage: get-config-var [--IsOff] <Name> [<Default>]"
  exit 64
}

$scriptPath = $MyInvocation.MyCommand.Path
$item = Get-Item $scriptPath -ErrorAction SilentlyContinue
if ($item -and $item.Target) { $scriptPath = $item.Target }
$SCRIPT_CHECKOUT_ROOT = Split-Path (Split-Path $scriptPath -Parent) -Parent
$loadEnv = ((Join-Path $SCRIPT_CHECKOUT_ROOT 'hooks/lib/load-env.js') -replace '\\', '/')

$kindFile = [System.IO.Path]::GetTempFileName()
try {
  $env:GETCV_NAME    = $Name
  $env:GETCV_DEFAULT = $Default
  $env:GETCV_LOADENV = $loadEnv
  $env:GETCV_KIND_FILE = $kindFile
  $env:GETCV_REPO_ROOT = $RepoRoot
  $nodeScript = @'
const fs = require("fs");
const name = process.env.GETCV_NAME;
const exported = process.env[name];
let mod = null;
try { mod = require(process.env.GETCV_LOADENV); mod.loadDefaultEnv(); fs.writeFileSync(process.env.GETCV_KIND_FILE, "loaded"); } catch (e) { fs.writeFileSync(process.env.GETCV_KIND_FILE, "unloaded"); }
let v;
if (exported && exported.length) { v = exported; }
else if (mod && process.env.GETCV_REPO_ROOT) { v = mod.readEffectiveEnvFile(process.env.GETCV_REPO_ROOT)[name]; }
else { v = process.env[name]; }
process.stdout.write(v && v.length ? v : (process.env.GETCV_DEFAULT || ""));
'@
  $val = & node -e $nodeScript
  if ($IsOff) {
    $kind = Get-Content $kindFile -Raw -ErrorAction SilentlyContinue
    if ($kind -ne 'loaded') { exit 4 }
    if ([string]::IsNullOrEmpty($val)) { exit 2 }
    switch -CaseSensitive ($val.ToLower()) {
      'off'   { exit 0 }
      'on'    { exit 1 }
      default {
        # Value withheld — see the bash sibling bin/get-config-var for why.
        Write-Error "get-config-var: unrecognized value for $Name (value withheld; caller-dependent: exit 3 — see usage header for ON vs OFF handling)"
        exit 3
      }
    }
  }
  Write-Output $val
} finally {
  Remove-Item $kindFile -ErrorAction SilentlyContinue
}
