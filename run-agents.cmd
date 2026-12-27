@echo off
rem Double-click to run 8 hours of AI-agent play, or: run-agents.cmd [hours] [mix|llm|rules]
set HOURS=%1
if "%HOURS%"=="" set HOURS=8
set BRAIN=%2
if "%BRAIN%"=="" set BRAIN=mix
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-agents.ps1" -Hours %HOURS% -Brain %BRAIN%
pause
