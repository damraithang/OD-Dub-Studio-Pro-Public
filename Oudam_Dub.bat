@echo off
chcp 65001 >nul
title OD Dub Studio Pro Launcher
cd /d "%~dp0"

echo ========================================================
echo   OD Dub Studio Pro - Chinese to Khmer AI Dubbing Studio
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js 18+ from https://nodejs.org/
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Node.js detected: %NODE_VER%

if not exist "node_modules" (
    echo [INFO] Installing dependencies into node_modules...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed!
        pause
        exit /b 1
    )
)

set "ELECTRON_RUN_AS_NODE="
echo [INFO] Launching OD Dub Studio Pro...
call npm start
if errorlevel 1 (
    echo [ERROR] Application exited with an error.
    pause
    exit /b 1
)
