@echo off
title PromptVideoEditor setup
cd /d "%~dp0"
where node >nul 2>nul && goto run
echo.
echo   Node.js is needed first.
where winget >nul 2>nul || goto byhand
choice /c YN /m "  Install Node.js now with winget"
if errorlevel 2 goto byhand
winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
echo.
echo   Node.js is installed. Close this window and double-click Setup.bat again.
pause
exit /b
:byhand
echo   Get it from https://nodejs.org and run Setup.bat again.
pause
exit /b 1
:run
node setup.mjs %*
pause
