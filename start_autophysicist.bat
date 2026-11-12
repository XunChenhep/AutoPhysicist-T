@echo off
setlocal
cd /d "%~dp0"

where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo Windows PowerShell was not found.
  pause
  exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\start-autophysicist.ps1" %*
if errorlevel 1 (
  echo AutoPhysicist could not finish starting. Review the message and log path above.
  pause
  exit /b 1
)
exit /b 0
