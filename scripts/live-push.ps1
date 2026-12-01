# Refresca el marcador desde este PC (IP residencial) y lo publica.
# Registro sugerido (cada 10 minutos, sin admin):
#   schtasks /Create /SC MINUTE /MO 10 /TN "SabermetriaLive" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File \"D:\Paginas web\sabermetria basketball NBA\scripts\live-push.ps1\"" /F
# Para quitarlo:
#   schtasks /Delete /TN "SabermetriaLive" /F

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

npm run live --silent | Out-Null

git diff --quiet -- site/data/live-live.json
if ($LASTEXITCODE -eq 0) { exit 0 }

git add site/data/live-live.json
git commit -m ("live: " + (Get-Date -Format 'HH:mm')) --quiet
if ($LASTEXITCODE -ne 0) { exit 0 }
git push --quiet
