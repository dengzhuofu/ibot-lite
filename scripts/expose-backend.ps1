# Expose local iBot Lite FastAPI backend via Cloudflare Quick Tunnel (HTTPS)
# Usage:
#   powershell -ExecutionPolicy Bypass -File "D:\AI POC\ibot-lite\scripts\expose-backend.ps1" -Port 6173
param(
    [int]$Port = 6173,
    [string]$PagesUrl = 'https://dengzhuofu.github.io/ibot-lite/'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $PSScriptRoot 'bin'
$Cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source

if (-not $Cloudflared) {
    $LocalExe = Join-Path $BinDir 'cloudflared.exe'
    if (-not (Test-Path $LocalExe)) {
        New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
        Write-Host '[iBot Lite] Downloading cloudflared-windows-amd64.exe...'
        $Url = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
        Invoke-WebRequest -Uri $Url -OutFile $LocalExe
    }
    $Cloudflared = $LocalExe
}

Write-Host "[iBot Lite] Starting Cloudflare Tunnel for http://127.0.0.1:$Port ..."
Write-Host '[iBot Lite] Press Ctrl+C to stop the tunnel.'

$shown = $false
& $Cloudflared tunnel --url "http://127.0.0.1:$Port" --no-autoupdate 2>&1 | ForEach-Object {
    $line = "$_"
    if (-not $shown -and $line -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
        $tunnelUrl = $Matches[0]
        $shown = $true
        Write-Host ''
        Write-Host '==============================================================' -ForegroundColor Green
        Write-Host "  Backend HTTPS URL : $tunnelUrl" -ForegroundColor Green
        Write-Host "  Open GitHub Pages : $($PagesUrl)?backend=$tunnelUrl" -ForegroundColor Cyan
        Write-Host '==============================================================' -ForegroundColor Green
        Write-Host ''
    }
    Write-Host $line
}
