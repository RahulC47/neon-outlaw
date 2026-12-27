@echo off
rem Double-click to play nonstop (Ctrl+C to stop), or: run-agents.cmd [hours, 0 = nonstop] [mix|llm|rules]
set HOURS=%1
if "%HOURS%"=="" set HOURS=0
set BRAIN=%2
if "%BRAIN%"=="" set BRAIN=mix
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-agents.ps1" -Hours %HOURS% -Brain %BRAIN%
pause
