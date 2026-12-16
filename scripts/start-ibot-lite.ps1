# iBot Lite starter (ASCII-safe PowerShell)
param(
    [int]$Port = 6173,
    [switch]$DevFrontend
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'
$LogDir = Join-Path $Root 'logs'
$Python = 'D:\ibot\open-webui\venv\Scripts\python.exe'
$NodeDir = 'D:\ibot\tools\node-v22.23.4-win-x64'

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# Ensure PostgreSQL is running
$pgBin = 'D:\ibot\pg\pgsql\bin'
$pgData = 'D:\ibot\pg\data'
if (Test-Path "$pgBin\pg_ctl.exe") {
    & "$pgBin\pg_ctl.exe" -D $pgData status 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host '[iBot Lite] Starting PostgreSQL...'
        & "$pgBin\pg_ctl.exe" -D $pgData -l 'D:\ibot\pg\pg.log' -w start
    }
}

# Run DB migrations
Push-Location $Backend
try {
    & $Python -m alembic upgrade head
} finally {
    Pop-Location
}

# Start FastAPI backend
$backendLog = Join-Path $LogDir 'backend.log'
$backendErr = Join-Path $LogDir 'backend.err.log'
$proc = Start-Process -FilePath $Python `
    -ArgumentList "run.py", "--host", "0.0.0.0", "--port", "$Port" `
    -WorkingDirectory $Backend `
    -RedirectStandardOutput $backendLog `
    -RedirectStandardError $backendErr `
    -PassThru

[System.IO.File]::WriteAllText((Join-Path $LogDir 'backend.pid'), "$($proc.Id)")
Write-Host "[iBot Lite] Backend started on http://127.0.0.1:$Port (PID=$($proc.Id))"

if ($DevFrontend) {
    $env:PATH = "$NodeDir;$env:PATH"
    $feProc = Start-Process -FilePath "$NodeDir\npm.cmd" `
        -ArgumentList "run", "dev" `
        -WorkingDirectory $Frontend `
        -RedirectStandardOutput (Join-Path $LogDir 'frontend.log') `
        -RedirectStandardError (Join-Path $LogDir 'frontend.err.log') `
        -PassThru
    [System.IO.File]::WriteAllText((Join-Path $LogDir 'frontend.pid'), "$($feProc.Id)")
    Write-Host "[iBot Lite] Frontend dev server started on http://127.0.0.1:5174 (PID=$($feProc.Id))"
}
