@echo off
chcp 65001 >nul 2>&1
title Resource Box - Scanner
color 0A

echo.
echo  ==========================================
echo        Resource Box - File Scanner
echo  ==========================================
echo.

set "ROOT=%~dp0"
set "ROOT=%ROOT:~0,-1%"

echo  Scan path: %ROOT%
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scan.ps1" -root "%ROOT%"

echo.
if exist "%ROOT%\filelist.js" (
    echo  [OK] filelist.js generated successfully
    echo.
    echo  ==========================================
    echo   Starting local server, do not close!
    echo  ==========================================
    echo.
    start "" http://localhost:8000
    python "%~dp0test_server.py" 8000
) else (
    echo  [ERROR] filelist.js generation failed!
)

echo.
echo  Press any key to close...
pause >nul
