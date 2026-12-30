# Aplicador de atualização (disparado solto pelo atualiza.js).
# Espera o servidor atual morrer, faz backup dos arquivos de código,
# copia o pacote novo por cima PRESERVANDO dados locais
# (dados.db, uploads/, .env) e reinicia o servidor.
# Se a cópia falhar, restaura o backup e reinicia a versão antiga.
param(
  [Parameter(Mandatory = $true)][string]$AppDir,
  [Parameter(Mandatory = $true)][string]$Staging,
  [int]$PidToWait = 0,
  [string]$NodeExe = 'node',
  [string]$Port = '3000'
)
$ErrorActionPreference = 'Stop'
# Esta tarefa do Windows é de um disparo só: remove a própria definição.
try { Unregister-ScheduledTask -TaskName 'EscalaAutoAtualizacao' -Confirm:$false -ErrorAction SilentlyContinue } catch {}
$updateDir = Join-Path $AppDir '.update'
New-Item -ItemType Directory -Force -Path $updateDir | Out-Null
$log = Join-Path $updateDir 'update.log'
function Registrar($msg) {
  $linha = "{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -Path $log -Value $linha -Encoding UTF8
  Write-Host $linha
}
function IniciarServidor {
  $env:PORT = $Port
  Start-Process -FilePath $NodeExe -ArgumentList 'server.js' -WorkingDirectory $AppDir -WindowStyle Minimized
  Registrar "Servidor iniciado ($NodeExe server.js, porta $Port)."
}

$backupDir = Join-Path $updateDir ('backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
try {
  Registrar "Aplicador iniciado. Aguardando o processo $PidToWait morrer..."
  if ($PidToWait -gt 0) {
    $espera = 0
    while ((Get-Process -Id $PidToWait -ErrorAction SilentlyContinue) -and $espera -lt 60) {
      Start-Sleep -Seconds 1; $espera++
    }
  }
  Start-Sleep -Seconds 1

  # Backup SOMENTE dos arquivos de código (nunca dos dados).
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  foreach ($item in @('server.js','db.js','versao.js','atualiza.js','atualizacao.json','package.json','package-lock.json','public','scripts','iniciar.bat','.env.example')) {
    $origem = Join-Path $AppDir $item
    if (Test-Path $origem) { Copy-Item -Path $origem -Destination $backupDir -Recurse -Force }
  }
  Registrar "Backup dos arquivos de código em $backupDir"

  # Cópia do pacote novo por cima, preservando os dados locais.
  $robo = robocopy $Staging $AppDir /E /XD (Join-Path $AppDir '.update') (Join-Path $AppDir 'uploads') (Join-Path $AppDir '.git') /XF 'dados.db' '.env' '*.db-journal' '*.db-wal' '*.db-shm' /NFL /NDL /NJH
  if ($LASTEXITCODE -ge 8) { throw "robocopy falhou com código $LASTEXITCODE" }
  Registrar "Arquivos atualizados (robocopy código $LASTEXITCODE). Reiniciando..."
  IniciarServidor
} catch {
  Registrar "ERRO na atualização: $($_.Exception.Message). Restaurando o backup..."
  try {
    if (Test-Path $backupDir) {
      foreach ($item in Get-ChildItem $backupDir) {
        Copy-Item -Path $item.FullName -Destination $AppDir -Recurse -Force
      }
      Registrar 'Backup restaurado.'
    }
  } catch { Registrar "Falha ao restaurar backup: $($_.Exception.Message)" }
  try { IniciarServidor } catch { Registrar "Falha ao reiniciar: $($_.Exception.Message)" }
  exit 1
}
