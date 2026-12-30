# dotfileslink.ps1 - Create ~/.claude/ symlinks, set git hooksPath, write profile snippet
# Usage: Called by install.ps1, or run manually in PowerShell

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
# test affordance — do not set DOTFILESLINK_HOME_OVERRIDE / DOTFILESLINK_SKIP_PRIV_CHECK / DOTFILESLINK_FAIL_AT_INDEX in production
$EffectiveHome = if ($env:DOTFILESLINK_HOME_OVERRIDE) { $env:DOTFILESLINK_HOME_OVERRIDE } else { $HOME }

$SCRIPT_CHECKOUT_ROOT = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

# Check Developer Mode / Admin for symlink capability
$regKey = Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock -ErrorAction SilentlyContinue
$devMode = if ($regKey -and ($regKey.PSObject.Properties.Name -contains "AllowDevelopmentWithoutDevLicense")) {
    $regKey.AllowDevelopmentWithoutDevLicense
} else { $false }
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$canSymlink = $devMode -or $isAdmin

if (-not $canSymlink) {
    if (-not $env:DOTFILESLINK_SKIP_PRIV_CHECK) {
        Write-Warning "Cannot create symlinks: Developer Mode not enabled and not running as Administrator."
        exit 1
    }
}

function Write-Launcher {
    param([string]$Path, [string]$Content, [string]$Label)
    $existingItem = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($existingItem -and ($existingItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $Path -Force
    }
    if ((Test-Path $Path) -and ([System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::ASCII) -eq $Content)) {
        Write-Host "Already generated: $Label" -ForegroundColor DarkGray
    } else {
        [System.IO.File]::WriteAllText($Path, $Content, [System.Text.Encoding]::ASCII)
        Write-Host "Generated: $Label" -ForegroundColor Green
    }
}

# --- ~/.claude/ symlinks ---
$ClaudeDir = "$EffectiveHome\.claude"
if (-not (Test-Path $ClaudeDir)) { New-Item -ItemType Directory -Path $ClaudeDir -Force | Out-Null }

$oldCommands = "$ClaudeDir\commands"
if ((Test-Path $oldCommands) -and (Get-Item $oldCommands -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    Write-Host "Removing obsolete symlink: $oldCommands" -ForegroundColor Yellow
    Remove-Item $oldCommands -Force
}

$links = @(
    @{ Source = "CLAUDE.md";            Dest = "$ClaudeDir\CLAUDE.md";            IsDir = $false }
    @{ Source = "skills";                Dest = "$ClaudeDir\skills";               IsDir = $true }
    @{ Source = "rules";                 Dest = "$ClaudeDir\rules";                IsDir = $true }
    @{ Source = "agents";                Dest = "$ClaudeDir\agents";               IsDir = $true }
    # /wf-init alias for /workflow-init (#1743): intra-repo symlink so autocomplete
    # picks up a short name — /workflow-launch-exec (an unowned built-in) otherwise
    # wins the `/wor` completion. Not a native Skill alias field (none exists);
    # this is a second directory name resolving to the same SKILL.md.
    @{ Source = "skills\workflow-init"; Dest = "$SCRIPT_CHECKOUT_ROOT\skills\wf-init";       IsDir = $true }
)

# Transactional symlink loop. Per-link failure logged + counted; loop continues to next link.
# Symmetric to install/linux/dotfileslink.sh _link_one contract (rules/core-principles.md CPR-ORTH).
$linkFailed = 0
$_failAfterN = if ($env:DOTFILESLINK_FAIL_AT_INDEX -match '^\d+$') { [int]$env:DOTFILESLINK_FAIL_AT_INDEX } else { -1 }
$_linkIdx = 0
foreach ($link in $links) {
    $source = Join-Path $SCRIPT_CHECKOUT_ROOT $link.Source
    $dest = $link.Dest
    if (-not (Test-Path $source)) { Write-Warning "Source not found: $source (skipping)"; continue }
    $rollback = "none"   # none | restore-symlink | restore-file
    $oldTarget = $null
    $oldLinkType = $null
    $backup = "$dest.bak"
    $tmpBackup = "$dest.bak.tmp.$PID"
    $item = Get-Item $dest -Force -ErrorAction SilentlyContinue
    $oldLinkType = if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $item.LinkType } else { $null }
    if ($item) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            $target = $item.Target
            if ($target -and [System.IO.Path]::GetFullPath($target) -eq [System.IO.Path]::GetFullPath($source)) { Write-Host "Already linked: $dest" -ForegroundColor DarkGray; continue }
            Write-Host "Relinking: $dest" -ForegroundColor Yellow
            $oldTarget = $target
            $rollback = "restore-symlink"
            Remove-Item $dest -Force
        } else {
            Write-Host "Backing up: $dest -> $backup" -ForegroundColor Yellow
            Rename-Item $dest $tmpBackup
            $rollback = "restore-file"
        }
    }
    $_curIdx = $_linkIdx; $_linkIdx++
    try {
        if ($_failAfterN -ge 0 -and $_curIdx -ge $_failAfterN) {
            throw [System.IO.IOException]::new("DOTFILESLINK_FAIL_AT_INDEX=$_failAfterN test injection at index $_curIdx")
        }
        New-Item -ItemType SymbolicLink -Path $dest -Target $source -ErrorAction Stop | Out-Null
    } catch {
        switch ($rollback) {
            "restore-symlink" {
                if ($oldTarget -and $oldLinkType) {
                    try { New-Item -ItemType $oldLinkType -Path $dest -Target $oldTarget -ErrorAction SilentlyContinue | Out-Null } catch {}
                }
            }
            "restore-file" {
                try { Rename-Item $tmpBackup $dest -ErrorAction SilentlyContinue } catch {}
            }
        }
        Write-Warning "Failed to create symlink: $dest (rollback applied)"
        $linkFailed++
        continue
    }
    # New-Item succeeded — promote the new backup transactionally so the old .bak
    # survives any failure of the final Rename-Item (HIGH-2 from codex review).
    if ($rollback -eq "restore-file") {
        $oldBackup = "$backup.old.$PID"
        $hadOldBackup = Test-Path -LiteralPath $backup
        if ($hadOldBackup) { Rename-Item $backup $oldBackup -ErrorAction Stop }
        try {
            Rename-Item $tmpBackup $backup -ErrorAction Stop
            if ($hadOldBackup) { Remove-Item -Recurse -Force $oldBackup -ErrorAction SilentlyContinue }
        } catch {
            if ($hadOldBackup) { Rename-Item $oldBackup $backup -ErrorAction SilentlyContinue }
            Write-Warning "Backup promotion failed: $dest (old .bak retained at $backup)"
            $linkFailed++
            continue
        }
    }
    Write-Host "Linked: $dest -> $source" -ForegroundColor Green
}
if ($linkFailed -gt 0) {
    Write-Warning "Symlink failures: $linkFailed"
    exit 1
}
# Test affordance — see tests/install/feature-697-dotfileslink-link-one.Tests.ps1
if ($env:DOTFILESLINK_LINKS_ONLY -eq "1") { exit 0 }

# --- Assemble ~/.claude/settings.json from base + extension ---
# Remove stale symlink that used to point settings.json directly into agents/
$staleSettings = "$ClaudeDir\settings.json"
$staleItem = Get-Item $staleSettings -Force -ErrorAction SilentlyContinue
if ($staleItem -and ($staleItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Remove-Item $staleSettings -Force
    Write-Host "Removed stale symlink: $staleSettings" -ForegroundColor Yellow
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "node not found. Install fnm and run: fnm install --lts"
}
& pwsh -NoProfile -File (Join-Path $SCRIPT_CHECKOUT_ROOT "install\lib\wait-cc-exit.ps1")
if ($LASTEXITCODE -eq 0) {
    & node (Join-Path $SCRIPT_CHECKOUT_ROOT "install\assemble-settings.js")
    if ($LASTEXITCODE -ne 0) { throw "assemble-settings.js failed (exit $LASTEXITCODE)" }
} else {
    Write-Warning "Claude Code still running — skipping settings.json write."
}

# --- git core.hooksPath ---
$_hooksPath = "$SCRIPT_CHECKOUT_ROOT\hooks"
$_currentHooksPath = git config --file "$EffectiveHome\.gitconfig" core.hooksPath 2>$null
if ($_currentHooksPath -eq $_hooksPath) {
    Write-Host "core.hooksPath already set: $_hooksPath" -ForegroundColor DarkGray
} else {
    git config --file "$EffectiveHome\.gitconfig" core.hooksPath $_hooksPath
    Write-Host "core.hooksPath -> $_hooksPath" -ForegroundColor Green
}

# --- ~/.local/bin/doc-append.cmd launcher ---
$LocalBin = "$EffectiveHome\.local\bin"
New-Item -ItemType Directory -Force -Path $LocalBin | Out-Null
$cmdContent = @"
@echo off
set "_ARG1=%~1"
if "%~1"=="" goto nopath
if "%_ARG1:~0,1%"=="-" goto nopath
goto haspath
:nopath
uv run "$SCRIPT_CHECKOUT_ROOT\bin\doc-append.py" docs/history.md %*
goto end
:haspath
uv run "$SCRIPT_CHECKOUT_ROOT\bin\doc-append.py" %*
:end
"@
Write-Launcher "$LocalBin\doc-append.cmd" $cmdContent "doc-append.cmd"

# --- ~/.local/bin/doc-append-plain.cmd launcher ---
$dapCmdContent = "@echo off`r`nuv run `"$SCRIPT_CHECKOUT_ROOT\bin\doc-append-plain.py`" %*`r`n"
Write-Launcher "$LocalBin\doc-append-plain.cmd" $dapCmdContent "doc-append-plain.cmd"

# --- ~/.local/bin/repo-visibility.cmd launcher ---
$rvCmdContent = "@echo off`r`nuv run `"$SCRIPT_CHECKOUT_ROOT\bin\repo-visibility.py`" %*`r`n"
Write-Launcher "$LocalBin\repo-visibility.cmd" $rvCmdContent "repo-visibility.cmd"

# --- pytest pre-fetch into uv's cache ---
# The test launcher runs pytest through `uv run --with pytest`; warming the cache here means a
# failing pytest run is a test failure, not uv being unable to supply pytest.
if (Get-Command uv -ErrorAction SilentlyContinue) {
    & uv run --no-project --with pytest python -c "import pytest"
    if ($LASTEXITCODE -ne 0) { Write-Warning "pytest pre-fetch via uv failed (exit $LASTEXITCODE); pytest tests will try to fetch it on first run" }
} else {
    Write-Warning "uv not found on PATH; pytest pre-fetch skipped"
}

# Convert SCRIPT_CHECKOUT_ROOT Windows path to bash-compatible Unix path
$agentsDrive = $SCRIPT_CHECKOUT_ROOT[0].ToString().ToLower()
$agentsUnixPath = "/$agentsDrive" + $SCRIPT_CHECKOUT_ROOT.Substring(2).Replace('\', '/')

# --- PATH-exposed bin/ commands (cmd + bash shim) ---
# Command set: install/path-exposed-commands.txt (CPR-SSOT; install/linux/dotfileslink.sh
# consumes the same file, CPR-ORTH). Do NOT hand-write a launcher pair — add to the list file.
# Shim's `exec <interpreter>` must match the target's own shebang; mirrors interpreterOf()
# in hooks/lib/allow-command-list.js (canonical bash/node detection).
function Resolve-PathExposedInterpreter {
    param([string]$Command)
    $scriptPath = Join-Path $SCRIPT_CHECKOUT_ROOT "bin\$Command"
    if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
        throw "install/path-exposed-commands.txt: entry `"$Command`" is not a file ($scriptPath)"
    }
    $firstLine = Get-Content -LiteralPath $scriptPath -TotalCount 1
    if (-not $firstLine -or -not $firstLine.StartsWith("#!")) {
        throw "install/path-exposed-commands.txt: entry `"$Command`" has no shebang, so its interpreter is unresolvable - fail-closed"
    }
    $tokens = @($firstLine.Substring(2).Trim() -split '\s+' | Where-Object { $_.Length -gt 0 })
    $name = if ($tokens.Length -gt 0) { Split-Path -Leaf ($tokens[0] -replace '\\', '/') } else { "" }
    if ($name -eq "env") {
        $name = if ($tokens.Length -gt 1) { Split-Path -Leaf ($tokens[1] -replace '\\', '/') } else { "" }
    }
    if ($name -ne "bash" -and $name -ne "node") {
        $shown = if ($name) { $name } else { "(none)" }
        throw "install/path-exposed-commands.txt: entry `"$Command`" resolves to interpreter `"$shown`", which is neither bash nor node - fail-closed"
    }
    return $name
}

# Read-CommandList <path> - the command names in a list file; a missing file warns and yields none.
function Read-CommandList {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        Write-Warning "Command list not found: $Path (skipping)"
        return
    }
    Get-Content -LiteralPath $Path |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ -and (-not $_.StartsWith("#")) }
}

$PathExposedList = Join-Path $SCRIPT_CHECKOUT_ROOT "install\path-exposed-commands.txt"
foreach ($command in @(Read-CommandList $PathExposedList)) {
    $interpreter = Resolve-PathExposedInterpreter $command
    $cmdContentLine = "@echo off`r`nwsl bash -c ""$command %*""`r`n"
    Write-Launcher (Join-Path $LocalBin "$command.cmd") $cmdContentLine "$command.cmd"
    $shimContent = "#!/usr/bin/env bash`nexec $interpreter `"$agentsUnixPath/bin/$command`" `"`$@`"`n"
    Write-Launcher (Join-Path $LocalBin $command) $shimContent "$command ($interpreter shim)"
}

# --- Terminal commands on the OS's node (.ps1 + .cmd + Git Bash launcher) ---
# Command set: install/native-path-commands.txt. Each launcher hands its arguments on unchanged, keeps stdin and
# returns the exit code. __argv: a plain parameter name would swallow any argument that is a prefix of it.
$nativePs1Template = @'
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$__argv)
if ($null -eq $__argv) { $__argv = [string[]]@() }
$json = ConvertTo-Json -Compress -InputObject $__argv
$global:LASTEXITCODE = 1
& node '{TARGET}' --argv-b64 ([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json)))
exit $LASTEXITCODE
'@
# mintty can hide the terminal from a native node, so winpty hands it over; any other run starts node directly.
# winpty itself rewrites an argument that starts with / into a Windows path, so it gets them encoded.
$nativeBashTemplate = @'
#!/usr/bin/env bash
export MSYS2_ARG_CONV_EXCL='*'
target='{TARGET}'
if [ -t 0 ] && [ -t 1 ] && command -v winpty >/dev/null 2>&1 && ! node -e 'process.exit(process.stdin.isTTY ? 0 : 1)'; then
    argv_b64="$(node -e 'process.stdout.write(Buffer.from(JSON.stringify(process.argv.slice(1))).toString("base64"))' -- "$@")" || exit 1
    exec winpty node "$target" --argv-b64 "$argv_b64"
fi
exec node "$target" "$@"
'@
foreach ($command in @(Read-CommandList (Join-Path $SCRIPT_CHECKOUT_ROOT "install\native-path-commands.txt"))) {
    $target = Join-Path $SCRIPT_CHECKOUT_ROOT "bin" $command
    $ps1Content = $nativePs1Template.Replace('{TARGET}', $target.Replace("'", "''")) + "`n"
    Write-Launcher (Join-Path $LocalBin "$command.ps1") $ps1Content "$command.ps1"
    Write-Launcher (Join-Path $LocalBin "$command.cmd") "@echo off`r`nnode `"$($target.Replace('%', '%%'))`" %*`r`n" "$command.cmd"
    $bashContent = $nativeBashTemplate.Replace("`r`n", "`n").Replace('{TARGET}', $target.Replace('\', '/').Replace("'", "'\''")) + "`n"
    Write-Launcher (Join-Path $LocalBin $command) $bashContent "$command (node launcher)"
}

# Get-BlockingPolicy - the execution policy that stops the .ps1 launchers in a new pwsh or Windows PowerShell, if any.
# test affordance: do not set DOTFILESLINK_EXECUTION_POLICY_OVERRIDE in production
function Get-BlockingPolicy {
    $policies = @($env:DOTFILESLINK_EXECUTION_POLICY_OVERRIDE)
    if (-not $policies[0]) {
        # Set by `-ExecutionPolicy` for this process only; a child would report it instead of the user's policy.
        $processPolicy = $env:PSExecutionPolicyPreference
        try {
            $env:PSExecutionPolicyPreference = $null
            $policies = @(foreach ($shell in 'pwsh', 'powershell.exe') {
                if (Get-Command $shell -CommandType Application -ErrorAction SilentlyContinue) {
                    & $shell -NoProfile -NonInteractive -Command 'Get-ExecutionPolicy' 2>$null
                }
            })
        } finally {
            $env:PSExecutionPolicyPreference = $processPolicy
            $global:LASTEXITCODE = 0
        }
    }
    $policies | Where-Object { $_ -in 'Restricted', 'AllSigned' } | Select-Object -First 1
}

$blockingPolicy = Get-BlockingPolicy
if ($blockingPolicy) {
    Write-Host "WARNING: execution policy '$blockingPolicy' stops the .ps1 launchers. In each PowerShell you use, run: Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned" -ForegroundColor Yellow
}
