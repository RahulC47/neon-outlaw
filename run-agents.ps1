# Neon Outlaw: generate AI-agent gameplay data and push it to GitHub.
# Usage (from this folder):  .\run-agents.cmd            -> nonstop until you press Ctrl+C, both brains
#                            .\run-agents.cmd 8          -> 8 hours
#                            .\run-agents.cmd 0 rules    -> nonstop, no LLM
# Press Ctrl+C once to stop after the current run (data so far is kept and pushed).
param(
  [double]$Hours = 0,
  [ValidateSet('mix', 'llm', 'rules')][string]$Brain = 'mix'
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Keep the laptop awake while this window runs (released automatically when it closes).
Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
[void][Win32.Power]::SetThreadExecutionState([uint32]'0x80000001') # ES_CONTINUOUS | ES_SYSTEM_REQUIRED

$len = if ($Hours -gt 0) { "up to $Hours hour(s)" } else { 'until the dataset targets are met (Ctrl+C to stop sooner)' }
Write-Host "== Neon Outlaw agent data run: $len, brain: $Brain" -ForegroundColor Cyan

# 1. Latest code
git pull --rebase --autostash -q
if (-not (Test-Path node_modules)) { npm install --no-audit --no-fund }

# 2. Local model (free). If Ollama is not running, the runner uses the rules brain only.
if ($Brain -ne 'rules') {
  try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 3 | Out-Null }
  catch {
    $ollama = Get-Command ollama -ErrorAction SilentlyContinue
    if ($ollama) {
      Write-Host 'Starting Ollama...'
      Start-Process $ollama.Source -ArgumentList 'serve' -WindowStyle Hidden
      Start-Sleep -Seconds 5
    }
  }
}

# 3. Play, save, commit and push (datasets/neon-outlaw-agents + frame zips on GitHub Releases)
if ($Hours -gt 0) { node agent/run.mjs --hours $Hours --brain $Brain --push }
else { node agent/run.mjs --forever --brain $Brain --push }

[void][Win32.Power]::SetThreadExecutionState([uint32]'0x80000000')
Write-Host '== Done. Data is in datasets/neon-outlaw-agents and on GitHub.' -ForegroundColor Green
