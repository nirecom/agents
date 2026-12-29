# node.ps1 - Install Node.js LTS (fnm) and make it the default when npm is missing; otherwise change nothing.
# Exits non-zero when npm is still missing afterwards. Runs in-process, so later steps see npm on PATH.

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
# install.ps1 runs this in-process; a native non-zero exit must not throw (same as npm.ps1).
$PSNativeCommandUseErrorActionPreference = $false

$_nodeManual = "Run manually: fnm install --lts; fnm default lts-latest. Then restart your terminal and re-run install.ps1."

function Test-NpmAvailable {
    return [bool](Get-Command npm -ErrorAction SilentlyContinue)
}

function Invoke-Fnm {
    & fnm @args | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "fnm $($args -join ' ') failed (exit code: $LASTEXITCODE)" }
}

try {
    $_envError = ""
    if (-not (Test-NpmAvailable)) {
        try {
            $global:LASTEXITCODE = 0
            $_fnmEnv = & fnm env --shell powershell | Out-String
            if ($LASTEXITCODE -ne 0) { throw "exit code: $LASTEXITCODE" }
            Invoke-Expression $_fnmEnv
        } catch {
            $_envError = $_.Exception.Message
        }
    }

    if (Test-NpmAvailable) {
        Write-Host "npm is available; Node.js left unchanged." -ForegroundColor Green
        exit 0
    }
    if ($_envError) { throw "fnm env failed ($_envError)" }

    Write-Host "npm not found. Installing Node.js LTS..."
    Invoke-Fnm install --lts
    Invoke-Fnm default lts-latest
    Invoke-Fnm use lts-latest
    if (-not (Test-NpmAvailable)) { throw "npm is still not found after the install" }
    Write-Host "Node.js LTS installed and set as the default." -ForegroundColor Green
} catch {
    Write-Host "Node.js installation failed: $($_.Exception.Message). $_nodeManual" -ForegroundColor Red
    exit 1
}
exit 0
