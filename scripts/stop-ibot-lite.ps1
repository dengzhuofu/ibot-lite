# Stop iBot Lite processes (ASCII-safe PowerShell)
$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root 'logs'

foreach ($name in @('backend', 'frontend')) {
    $pidFile = Join-Path $LogDir "$name.pid"
    if (Test-Path $pidFile) {
        $procId = (Get-Content $pidFile -Raw).Trim()
        if ($procId -match '^\d+$') {
            Stop-Process -Id ([int]$procId) -Force -ErrorAction SilentlyContinue
            Write-Host "[iBot Lite] Stopped $name (PID=$procId)"
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }
}
