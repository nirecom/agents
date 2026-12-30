# session-env.ps1 - Persist AGENTS_MAIN_ROOT and a stable node folder in the user's Path (#3380)
# Usage: .\session-env.ps1 [-EnvStore <json file>]
# -EnvStore: read and write { "<name>": { "kind": "ExpandString"|"String", "value": "..." } } in that file instead of
# the user environment (HKCU:\Environment). The node folder goes last, so a shell's own fnm choice wins.
# Everything is resolved before the first write. POSIX: install/linux/session-env.sh.

[CmdletBinding()]
param([string]$EnvStore = '')

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib' 'stable-node.ps1')

# Get-MainRoot - the main checkout: the parent of git's common dir. hooks/lib/main-worktree.js is the canonical rule.
function Get-MainRoot {
    $encoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
        $common = [string](& git -C $PSScriptRoot rev-parse --path-format=absolute --git-common-dir)
    } finally {
        [Console]::OutputEncoding = $encoding
    }
    if ($LASTEXITCODE -ne 0 -or -not $common -or (Split-Path -Leaf $common) -ne '.git') {
        throw "Cannot find the main checkout of $PSScriptRoot; nothing was changed."
    }
    [System.IO.Path]::GetFullPath((Split-Path -Parent $common))
}

# Read-UserValue <name> - its unexpanded value and kind; both $null when it is not set.
function Read-UserValue([string]$Name) {
    if ($EnvStore) {
        $entry = $script:store.PSObject.Properties[$Name]
        if ($entry) { return @{ Value = [string]$entry.Value.value; Kind = [string]$entry.Value.kind } }
    } elseif ($script:key.GetValueNames() -contains $Name) {
        return @{
            Value = [string]$script:key.GetValue($Name, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
            Kind  = [string]$script:key.GetValueKind($Name)
        }
    }
    @{ Value = $null; Kind = $null }
}

function Write-UserValue([string]$Name, [string]$Value, [string]$Kind) {
    if ($EnvStore) {
        $script:store | Add-Member -NotePropertyName $Name -NotePropertyValue ([pscustomobject]@{ kind = $Kind; value = $Value }) -Force
    } else {
        $script:key.SetValue($Name, $Value, [Microsoft.Win32.RegistryValueKind]$Kind)
    }
    $script:changed = $true
    Write-Host "Recorded in the user environment: $Name" -ForegroundColor Green
}

# Test-SameFolder <Path entry> <folder> - ignores case, a trailing separator and an unexpanded %...%.
function Test-SameFolder([string]$Entry, [string]$Folder) {
    [Environment]::ExpandEnvironmentVariables($Entry.Trim()).TrimEnd('\', '/') -ieq $Folder.TrimEnd('\', '/')
}

$nodeDir = Split-Path -Parent (Resolve-StableNode)
$mainCheckout = Get-MainRoot

$changed = $false
$store = $null
$key = $null
if ($EnvStore) { $store = Get-Content -LiteralPath $EnvStore -Raw | ConvertFrom-Json }
else { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
try {
    if ((Read-UserValue 'AGENTS_MAIN_ROOT').Value -cne $mainCheckout) { Write-UserValue 'AGENTS_MAIN_ROOT' $mainCheckout 'String' }

    $path = Read-UserValue 'Path'
    if (-not (@($path.Value -split ';') | Where-Object { Test-SameFolder $_ $nodeDir })) {
        $kind = if ($path.Kind) { $path.Kind } else { 'ExpandString' }
        $joined = if (-not $path.Value) { $nodeDir } elseif ($path.Value.EndsWith(';')) { $path.Value + $nodeDir } else { "$($path.Value);$nodeDir" }
        Write-UserValue 'Path' $joined $kind
    }
} finally {
    if ($key) { $key.Dispose() }
}

if (-not $changed) {
    Write-Host 'The user environment is already up to date.' -ForegroundColor DarkGray
} elseif ($EnvStore) {
    [System.IO.File]::WriteAllText((Resolve-Path -LiteralPath $EnvStore).Path, ($store | ConvertTo-Json -Depth 5))
} else {
    # Removing a variable that never exists makes .NET broadcast WM_SETTINGCHANGE, so new terminals see the values.
    [Environment]::SetEnvironmentVariable('AGENTS_ENVIRONMENT_CHANGED', $null, 'User')
}
