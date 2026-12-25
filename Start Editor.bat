@echo off
title PromptVideoEditor
cd /d "%~dp0"
if not exist node_modules call Setup.bat
set EDITOR_OPEN=1
call npm start
pause
