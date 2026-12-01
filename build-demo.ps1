param(
    [string]$NodeExe = (Get-Command node.exe -ErrorAction Stop).Source
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$node = (Resolve-Path -LiteralPath $NodeExe).Path
$stage = Join-Path $root 'release\xishutai-demo-windows'
$zip = Join-Path $root 'release\xishutai-demo-windows.zip'

if (-not (Test-Path -LiteralPath (Join-Path $root 'ui\node_modules\webpack'))) {
    throw '请先在 ui 目录运行 npm install。'
}

Push-Location (Join-Path $root 'ui')
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败。' }
} finally {
    Pop-Location
}

if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
New-Item -ItemType Directory -Path (Join-Path $stage 'dist') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'samples') -Force | Out-Null

Copy-Item -LiteralPath $node -Destination (Join-Path $stage 'node.exe')
Copy-Item -LiteralPath (Join-Path $root 'server.cjs') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'account-store.cjs') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'ui\index.html') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'ui\style.css') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'ui\dist\main.js') -Destination (Join-Path $stage 'dist')
Copy-Item -LiteralPath (Join-Path $root 'ui\dist\main.js.LICENSE.txt') -Destination (Join-Path $stage 'dist')
Copy-Item -Path (Join-Path $root 'samples\*.csv') -Destination (Join-Path $stage 'samples')
Copy-Item -LiteralPath (Join-Path $root '.env.example') -Destination (Join-Path $stage '.env.example')
Copy-Item -LiteralPath (Join-Path $root '.env') -Destination (Join-Path $stage '.env')
Copy-Item -LiteralPath (Join-Path $root 'release\START.cmd') -Destination $stage
Copy-Item -LiteralPath (Join-Path $root 'release\课堂演示说明.txt') -Destination $stage

Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Optimal
Write-Host "已生成 $zip"
