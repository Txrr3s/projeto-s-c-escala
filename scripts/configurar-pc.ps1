# Cria (ou remove, com -Remover) atalhos para o iniciar.bat:
# um na Área de Trabalho e outro na pasta Inicializar (abre com o login do Windows).
param([switch]$Remover)
$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
$alvo = Join-Path $appDir 'iniciar.bat'
$desktop = [Environment]::GetFolderPath('Desktop')
$startup = [Environment]::GetFolderPath('Startup')
$nome = 'Projeto S.C — Escala.lnk'
$wsh = New-Object -ComObject WScript.Shell

foreach ($pasta in @($desktop, $startup)) {
  $atalho = Join-Path $pasta $nome
  if ($Remover) {
    if (Test-Path $atalho) { Remove-Item $atalho -Force; Write-Host "Removido: $atalho" }
  } else {
    $sc = $wsh.CreateShortcut($atalho)
    $sc.TargetPath = $alvo
    $sc.WorkingDirectory = $appDir
    $sc.Description = 'Projeto S.C — Escala (servidor + site)'
    $sc.Save()
    Write-Host "Criado: $atalho"
  }
}
if (-not $Remover) {
  Write-Host 'Pronto: o app abre sozinho a cada login neste PC.'
} else {
  Write-Host 'Pronto: atalhos removidos.'
}
