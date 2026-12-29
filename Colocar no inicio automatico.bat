@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\configurar-pc.ps1"
echo.
echo Atalhos criados: Area de Trabalho + abertura automatica ao ligar o PC.
pause
