<#
.SYNOPSIS
    Publica uma nova release compilada do PulseControl no repositório público de releases
    (GitHub Releases) com cálculo automático de SHA-256 e zero credenciais hardcoded.

.EXAMPLE
    .\scripts\publish-release.ps1 -Notes "Correções e melhorias de desempenho"
    .\scripts\publish-release.ps1 -DryRun
#>

param(
    [string]$Notes = "",
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$pkgPath = Join-Path $root "package.json"
if (-not (Test-Path $pkgPath)) {
    throw "package.json não encontrado em $pkgPath"
}

$pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
$version = [string]$pkg.version
$owner = [string]$pkg.pulseUpdater.owner
$repo = [string]$pkg.pulseUpdater.repo

if (-not $owner -or $owner -eq "SEU-USUARIO-GITHUB") {
    throw "Configure pulseUpdater.owner no package.json com seu usuário do GitHub antes de publicar."
}
if (-not $repo) {
    $repo = "PulseControl"
}

$setupName = "PulseControl-Setup-$version-x64.exe"
$setupPath = Join-Path $root "dist\$setupName"
if (-not (Test-Path $setupPath)) {
    throw "Instalador não encontrado em $setupPath. Execute primeiro: npm.cmd run build:setup"
}

$sha256 = (Get-FileHash -Path $setupPath -Algorithm SHA256).Hash.ToUpperInvariant()
$tag = "v$version"
$targetRepo = "$owner/$repo"

$bodyLines = @(
    "## PulseControl $tag",
    ""
)
if ($Notes) {
    $bodyLines += $Notes
    $bodyLines += ""
}
$bodyLines += @(
    "### Verificação de Integridade",
    "- Arquivo: ``$setupName``",
    "- SHA-256: ``$sha256``"
)
$releaseBody = ($bodyLines -join "`n")

Write-Host "Versão:     $tag" -ForegroundColor Cyan
Write-Host "Destino:    $targetRepo" -ForegroundColor Cyan
Write-Host "Instalador: $setupPath" -ForegroundColor Cyan
Write-Host "SHA-256:    $sha256" -ForegroundColor Green

if ($DryRun) {
    Write-Host "`n[DryRun] Notas da release:" -ForegroundColor Yellow
    Write-Host $releaseBody
    exit 0
}

$gh = Get-Command gh -ErrorAction SilentlyContinue
if (-not $gh) {
    Write-Warning "GitHub CLI (gh) não está instalado neste PC."
    Write-Host "Instale com: winget install GitHub.cli && gh auth login" -ForegroundColor Yellow
    Write-Host "Ou faça upload manual em: https://github.com/$targetRepo/releases/new?tag=$tag" -ForegroundColor Yellow
    Write-Host "`nCole o SHA-256 abaixo nas notas da release:" -ForegroundColor Cyan
    Write-Host "SHA-256: $sha256" -ForegroundColor Green
    exit 1
}

$notesFile = Join-Path $env:TEMP "pulsecontrol_release_notes_$version.md"
[System.IO.File]::WriteAllText($notesFile, $releaseBody, (New-Object System.Text.UTF8Encoding($false)))

try {
    & gh release create $tag $setupPath --repo $targetRepo --title "PulseControl $tag" --notes-file $notesFile
    if ($LASTEXITCODE -ne 0) {
        throw "gh release create falhou com código $LASTEXITCODE"
    }
    Write-Host "`nRelease $tag publicada com sucesso em https://github.com/$targetRepo/releases/tag/$tag" -ForegroundColor Green
} finally {
    if (Test-Path $notesFile) { Remove-Item $notesFile -Force -ErrorAction SilentlyContinue }
}
