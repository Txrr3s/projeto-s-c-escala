@echo off
chcp 65001 >nul
title Projeto S.C — Escala
cd /d "%~dp0"

set "PORTA=%PORT%"
if "%PORTA%"=="" set "PORTA=3000"

REM Node: prefere o portátil embutido no pacote (runtime\node.exe); senão, o do sistema.
set "NODE="
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if not defined NODE (
  where node >nul 2>nul && set "NODE=node"
)
if not defined NODE (
  echo.
  echo Nao encontrei o Node.js neste computador.
  echo Instale com o comando abaixo ^(ou baixe em https://nodejs.org^) e rode este arquivo de novo:
  echo   winget install OpenJS.NodeJS.LTS
  echo.
  pause
  exit /b 1
)

REM Dependências: o pacote já vem com node_modules; este passo cobre uma pasta "crua".
if not exist "%~dp0node_modules\express\package.json" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo.
    echo Faltam as dependencias ^(node_modules^) e nao encontrei o npm para instala-las.
    echo Rode "winget install OpenJS.NodeJS.LTS" e tente de novo.
    echo.
    pause
    exit /b 1
  )
  echo Instalando dependencias pela primeira vez...
  call npm install --omit=dev
  if errorlevel 1 (
    echo.
    echo A instalacao das dependencias falhou. Verifique a internet e tente de novo.
    pause
    exit /b 1
  )
)

echo Iniciando o servidor do Projeto S.C na porta %PORTA%...
echo Nao feche esta janela enquanto estiver usando o app.
start "" /b powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:%PORTA%'"
"%NODE%" server.js
echo.
echo O servidor foi encerrado.
pause
