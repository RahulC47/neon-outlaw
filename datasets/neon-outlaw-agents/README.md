# Neon Outlaw: AI-Agent Gameplay Dataset

**This is synthetic data: every run was played by AI agents, not by human players.** Every file and every row records which kind of agent produced it.

AI agents with different player personas, from a 5-year-old child to a 70-year-old first-time gamer, play the real browser build of [Neon Outlaw](https://rahulc47.github.io/neon-outlaw/). Each run records:
- what the agent saw
- what it decided, and (for LLM agents) why, in its own words
- the exact low-level controls it pressed, at 10 Hz
- screen frames that match the trace rows

## Stats

For coverage, persona distinctness and collection targets, see the [quality report](../QUALITY.md).

<!-- STATS:START -->
_Updated 2026-12-28 04:24 UTC by agent/run.mjs_

**370 runs**, **26.6 hours** of gameplay, **31980 decisions**, **95940 frames**.

| Persona | Runs | Game min | Cash/run | Jobs/run | Crimes/run | Max stars | Crashes/run | % in car |
|---|---|---|---|---|---|---|---|---|
| kid_5 | 47 | 201 | -123.9 | 0.0 | 9.6 | 2.5 | 19.1 | 69.0 |
| kid_8 | 44 | 195 | -53.1 | 0.3 | 11.1 | 2.5 | 20.4 | 58.5 |
| teen_15_thrill | 44 | 180 | 37.8 | 0.5 | 9.7 | 2.2 | 16.9 | 62.0 |
| careful_adult_35 | 48 | 214 | 540.4 | 0.8 | 3.7 | 1.4 | 6.6 | 44.4 |
| speedrunner_22 | 46 | 211 | 888.4 | 1.9 | 7.4 | 2.2 | 16.8 | 60.6 |
| tourist_explorer_28 | 46 | 189 | 174.8 | 0.3 | 3.4 | 1.2 | 5.2 | 44.7 |
| grandparent_70 | 49 | 215 | 12.3 | 0.1 | 2.7 | 1.2 | 6.6 | 38.4 |
| stunt_chaos_19 | 46 | 194 | -28.5 | 0.2 | 12.5 | 2.7 | 22.0 | 70.4 |
<!-- STATS:END -->

## How it is produced

```
observation (JSON) ──> brain ──> high-level action ──> autopilot ──> keyboard-level inputs ──> game
                        │                                │
             LLM persona or rules          persona driving style: speed, caution,
                                           lane discipline, steering jitter, reaction delay
```

- **Game:** Neon Outlaw v0.1.0 (this repo), fixed city seed `77031`, a new traffic/pedestrian seed for each run (`run_seed`). The game runs headless in Microsoft Edge with GPU rendering (RTX 4060, ANGLE D3D11) at a fixed 60 Hz simulation step, so game time does not depend on machine speed.
- **Brains:**
  - `llm`: a local open-weights model (default `qwen3:4b-instruct` via Ollama) is prompted with the persona description and the observation. It replies `{thought, action, target_id}` under a JSON schema, and the reply is stored in full. In the code it is labeled `kind: llm-persona-agent`.
  - `rules`: weighted per-persona habits plus simple reactions to police and jobs (`agent/personas.json` → `rules`). It uses no language model and produces no thoughts. In the code it is labeled `kind: scripted-persona-agent`.
- **Decision interval:** 3 s of game time. Each decision is run by the autopilot in `src/agent.js`, which presses the same controls a person would: throttle, steer, handbrake, move, sprint, jump, F, horn and radio.
- **Variation:** every run differs. The persona's driving style is randomly nudged (speed, caution, lane discipline, jitter and reaction delay vary by about 15–30%), and so is the LLM temperature. Sessions last 3–6 minutes. Half the runs start at a random sidewalk spot. Starting cash is $0, $300 or $1000. About 70% of runs also get an explicit **goal**: `earn_cash`, `win_race`, `steal_police_car`, `wanted_escape`, `explore`, `no_crash`, `paint_job` or `try_cars`. This gives goal-conditioned play. The exact values are stored in `meta.json → variation` and `agent.style`, and the goal is a column in `index.csv`.
- **Personas:** see [`personas.json`](personas.json) for the full prompt text, driving-style parameters and rule weights.

| id | Who |
|---|---|
| `kid_5` | 5-year-old: honks, goes fast, ignores jobs, very jittery, slow reactions |
| `kid_8` | 8-year-old: understands simple goals, loves sports cars |
| `teen_15_thrill` | Thrill seeker: wanted stars, drifting, carjacking |
| `careful_adult_35` | Relaxed driver: stays in lane, does jobs, avoids crime |
| `speedrunner_22` | Min-maxer: cash per minute |
| `tourist_explorer_28` | Sightseer: walks, looks around, tries cars, listens to the radio |
| `grandparent_70` | First-time gamer: very slow reactions, cautious, gets lost |
| `stunt_chaos_19` | Chaos/stunt streamer: donuts, crashes, police chases |

## Files

```
datasets/neon-outlaw-agents/
  README.md          this datasheet (stats update automatically)
  index.csv          one row per run, with summary metrics
  personas.json      persona definitions used
  runs/<run_id>/
    meta.json        agent kind, model, persona, seeds, settings, summary
    steps.jsonl.gz   one line per decision
    trace.jsonl.gz   10 Hz state + applied inputs
```

Frames are kept out of git so the repo stays small. Each run's frames are a zip on the **[agent-frames releases](https://github.com/RahulC47/neon-outlaw/releases)** (`agent-frames-v1`, `-v2`, …, up to 950 files each), named `<run_id>-frames.zip`. `meta.json → frames_asset` has the direct link. The frames are 640×360 JPEGs at 1 fps, and frame `N` matches the trace rows where `"frame": N`.

### `steps.jsonl.gz` (one decision per line)
| field | meaning |
|---|---|
| `step`, `t_game` | decision index, game seconds |
| `brain` | `llm` or `rules` |
| `observation` | what the agent was shown (you, car, nearby cars with ids, police, jobs, active job, paint shop, recent events) |
| `thought` | LLM's in-character reasoning, or `null` for rules |
| `rule` | which rule fired (rules brain only) |
| `action`, `target_id` | chosen high-level action and target |
| `fallback` | `true` if the LLM reply was invalid and the previous action was repeated |
| `action_result` | what the autopilot reported (e.g. `got into the car`, `no active job`) |
| `events` | game events that happened during the action |
| `frames` | `[first, last]` frame index captured during the action |
| `llm_latency_ms`, `llm_raw` | model timing and raw reply |

### `trace.jsonl.gz` (10 rows per second)
`t, x, z, heading, speed, in_car, car_type, stars, cash, health, mode, cam_yaw, frame, step` plus `in` = the inputs actually applied that tick: `throttle, steer, handbrake, move_x, move_z, sprint, action, horn, jump, radio`.

### `index.csv`
One row per run: `run_id, persona, brain, goal, spawn, start_cash, model, provider, seed, started_at, game_seconds, decisions, llm_parse_failures, cash_earned, jobs_done, carjacks, crimes, max_stars, arrests, knockouts, crashes, distance_m, pct_time_in_car, frames, frames_asset`.

## Possible uses
- Behaviour cloning or imitation learning from inputs paired with frames and state
- Player modelling: how age and play style change driving, risk and goal pursuit
- Vision-language-action data: LLM runs pair frames, a natural-language rationale and controls
- Game AI and QA: automated coverage of jobs, police, collisions and failure states

## Limitations
- The data is synthetic. Agent behaviour reflects the persona prompts, the rule tables and the autopilot, not real children or adults.
- The persona labels are role-play descriptions, not measurements of real people.
- High-level choices come from a 4B-parameter local model, which sometimes picks actions that don't fit the situation. The `action_result` field records this.
- Low-level control comes from a scripted autopilot, shaped by each persona's style parameters.
- Some personas play much alike (the [quality report](../QUALITY.md) names the pairs). Treat each pair as close variants of one player type.

## Reproduce
```powershell
git clone https://github.com/RahulC47/neon-outlaw; cd neon-outlaw; npm install
ollama pull qwen3:4b-instruct
node agent/run.mjs --runs 2 --minutes 1
```

## License
Copyright © 2026 RahulC47. All rights reserved. Available for licensing on request.
