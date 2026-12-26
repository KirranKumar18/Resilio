$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Start Docker Desktop in Linux-container mode, then run this script again.' }
if (Test-Path -LiteralPath './images.tar.gz') {
  docker load --input './images.tar.gz'
  if ($LASTEXITCODE -ne 0) { throw 'Image loading failed.' }
}
New-Item -ItemType Directory -Force '.secrets' | Out-Null
foreach ($name in @('db_owner', 'db_app', 'dashboard')) {
  $target = Join-Path '.secrets' $name
  if (-not (Test-Path -LiteralPath $target)) {
    $bytes = New-Object byte[] 24
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    $value = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot $target), $value)
  }
}
docker compose up -d --pull never --wait --wait-timeout 120
if ($LASTEXITCODE -ne 0) { throw 'Startup failed. Run docker compose logs for details.' }
Write-Output 'Store: http://localhost:3000'
Write-Output 'Dashboard: http://localhost:3000/monitor'
Write-Output 'Dashboard password: .secrets/dashboard'
