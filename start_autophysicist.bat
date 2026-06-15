@echo off
setlocal

cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js / npm was not found.
  echo Please install Node.js 20 or newer from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)

where python >nul 2>nul
if errorlevel 1 (
  where py >nul 2>nul
  if errorlevel 1 (
    echo Python was not found.
    echo Please install Python 3.10 or newer and run this file again.
    pause
    exit /b 1
  )
)

if not exist "node_modules" (
  echo Installing frontend dependencies...
  call npm install
  if errorlevel 1 (
    echo Frontend dependency installation failed.
    pause
    exit /b 1
  )
)

if not exist "server\node_modules" (
  echo Installing backend dependencies...
  call npm --prefix server install
  if errorlevel 1 (
    echo Backend dependency installation failed.
    pause
    exit /b 1
  )
)

echo Starting AutoPhysicist...
start "AutoPhysicist local server" cmd /k "cd /d ""%~dp0"" && npm run dev"

timeout /t 5 /nobreak >nul
start "" "http://127.0.0.1:5173"

echo AutoPhysicist should open in your browser.
echo Keep the server window open while using the app.
echo Configure your own API model and API key in the web UI Model Registry.
pause
