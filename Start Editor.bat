@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
start "" /min cmd /c "timeout /t 4 >nul & start http://localhost:4310"
call npm start
pause
