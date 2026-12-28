# AI agents that play Neon Outlaw

`agent/run.mjs` plays the real game build in headless Edge and writes labeled datasets to `datasets/neon-outlaw-agents/`. See the [dataset datasheet](../datasets/neon-outlaw-agents/README.md).

## One command (morning run)

Double-click **`run-agents.cmd`** in the repo folder, or run:

```powershell
.\run-agents.cmd
```

This plays with all three brains (LLM, rules and RL), cycling through all 8 personas. Every run gets a new seed, a nudged driving style, a random length, start spot and starting cash, and often a goal. **It stops by itself when the dataset reaches its collection targets:** 60 runs per persona (30 LLM, 30 rules) and 30 RL episodes per skill stage, or 10 for a stage where every episode got stuck. Past that point new runs mostly repeat situations the dataset already has; [`datasets/QUALITY.md`](../datasets/QUALITY.md) shows the numbers. Running it again after that does nothing until you raise a target. Use `.\run-agents.cmd 8` to also stop after 8 hours. It keeps the laptop awake while the window is open, starts Ollama if needed, commits each run, pushes to GitHub every 10 minutes, and uploads frame zips to a GitHub Release. Press **Ctrl+C** once to stop after the current run. Everything recorded up to then is kept and pushed.

## Options

```
node agent/run.mjs [--forever | --hours 8 | --runs N] [--no-vary] [--out DIR] [--minutes 4] [--brain mix|llm|rules]
                   [--personas kid_5,kid_8] [--decision 3] [--fps 1] [--no-frames]
                   [--model qwen3:4b-instruct] [--provider ollama|openai] [--base-url URL]
                   [--push] [--push-every 10] [--headed]
                   [--persona-cap 60] [--rl-cap 30] [--no-caps]
```

- `--persona-cap 60`, `--rl-cap 30`: the collection targets above. `--no-caps` collects without limit.

- `--brain llm`: the local LLM picks every action and writes an in-character thought. It takes about 40 s of real time per 2 minutes of game time.
- `--brain rules`: no LLM. Each persona's weighted habits pick the actions. It takes about 7 s per 2 minutes of game time.
- `--brain mix` (default): alternates the two, run by run. If the LLM can't be reached, the runner uses rules only.
- `--headed`: shows the browser window so you can watch.

## Other models (DeepSeek, LM Studio, llama.cpp, vLLM…)

Any OpenAI-compatible server works:

```powershell
$env:AGENT_API_KEY="..."   # only if the server needs one
node agent/run.mjs --provider openai --base-url http://127.0.0.1:1234 --model your-model --runs 4
```

## Add a persona

Add an entry to `agent/personas.json` with these fields:
- `description`: the prompt for the LLM
- `temperature`
- `style`: autopilot settings
  - `speed`: 0–1
  - `caution`: 0–1
  - `lane`: 0–1, lane discipline
  - `jitter`: steering noise
  - `delay`: reaction delay in frames
  - `jumpRate`
  - `hornRate`
- `rules`: used by the rules brain
  - `job_focus`
  - `persistence`
  - `when_wanted`
  - `action_weights`

The game-side API is `window.__agent` in `src/agent.js`: `start()`, `observe()`, `act(action, targetId, style, seconds, {fps})` and `stats()`.
