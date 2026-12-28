# Dataset quality report

**Both datasets are synthetic: every run was played by AI agents, not by human players.**

_Generated 2026-12-28 05:06 UTC by `agent/report.mjs`. It is rewritten after every run, so the numbers always match the data in this repo._

This report answers three questions a data buyer asks before using the data:
1. **Is more data still adding anything new?** See [Coverage](#coverage).
2. **Are the personas really different players?** See [Persona distinctness](#persona-distinctness).
3. **Does the RL data really go from beginner to expert?** See [RL skill stages](#rl-skill-stages).

## Size

| Dataset | Runs | Game hours | Decisions | Frames |
|---|---|---|---|---|
| [Persona agents](neon-outlaw-agents/) (LLM and rules) | 410 | 29.6 | 35520 | 106560 |
| [RL learning agents](neon-outlaw-rl/) | 690 | 3.6 | 128416 | 25950 |

## Collection targets

Collection stops by itself once these targets are met, because the coverage numbers below show that more runs of the same agents would mostly repeat existing situations.

- **Persona runs:** 30 per persona per brain (LLM and rules), so 60 per persona. Still filling: kid_5/llm 26, kid_5/rules 25, kid_8/llm 25, kid_8/rules 25, teen_15_thrill/llm 25, teen_15_thrill/rules 25, careful_adult_35/llm 27, careful_adult_35/rules 27, speedrunner_22/llm 26, speedrunner_22/rules 26, tourist_explorer_28/llm 25, tourist_explorer_28/rules 25, grandparent_70/llm 27, grandparent_70/rules 26, stunt_chaos_19/llm 25, stunt_chaos_19/rules 25.
- **RL episodes:** 30 per skill stage, or 10 for a stage where every episode got stuck (an untrained policy that never moves; more copies add nothing).

## Coverage

Each 10 Hz trace row is put in a "situation bin": the 16 m map square it is in, whether the agent is on foot or which car type it drives, its wanted stars and its speed (5 m/s steps). The table shows how many bins the dataset had reached after each number of runs, and how many new bins one run added on average.

| Runs | Map squares reached | Situation bins | New bins per run |
|---|---|---|---|
| 1–103 | 950 | 18178 | 176.5 |
| 104–206 | 1015 | 26448 | 80.3 |
| 207–309 | 1043 | 33074 | 64.3 |
| 310–410 | 1064 | 38248 | 51.2 |

The newest runs add about 29% as many new situations as the first ones did. The map itself is essentially covered: the last 103 runs reached 21 new map squares. This is why collection has a target instead of running forever.

## Persona distinctness

Behaviour per game minute, averaged over each persona's runs. "Closest persona" is the persona whose averages are nearest, measured in standard deviations across personas. Below 0.5 means the two play much alike.

| Persona | Runs | Crimes/min | Carjacks/min | Jobs/min | Crashes/min | % in car | Max stars | Closest persona |
|---|---|---|---|---|---|---|---|---|
| kid_5 | 51 | 2.15 | 0.17 | 0.01 | 4.32 | 69.12 | 2.47 | kid_8 (0.53) |
| kid_8 | 50 | 2.43 | 0.15 | 0.09 | 4.36 | 57.44 | 2.48 | teen_15_thrill (0.50) |
| teen_15_thrill | 50 | 2.30 | 0.20 | 0.12 | 4.06 | 62.84 | 2.14 | kid_8 (0.50) |
| careful_adult_35 | 54 | 0.78 | 0.06 | 0.18 | 1.51 | 47.19 | 1.33 | tourist_explorer_28 (0.52) |
| speedrunner_22 | 52 | 1.51 | 0.16 | 0.42 | 3.46 | 60.10 | 2.17 | teen_15_thrill (1.12) |
| tourist_explorer_28 | 50 | 0.83 | 0.11 | 0.08 | 1.31 | 43.88 | 1.28 | grandparent_70 (0.32) |
| grandparent_70 | 53 | 0.74 | 0.09 | 0.01 | 1.64 | 39.40 | 1.30 | tourist_explorer_28 (0.32) |
| stunt_chaos_19 | 50 | 3.10 | 0.23 | 0.06 | 5.51 | 71.00 | 2.72 | kid_5 (0.77) |

**Pairs that play much alike:** kid_8 and teen_15_thrill; grandparent_70 and tourist_explorer_28. Treat each pair as close variants of one player type. Their LLM runs still differ in the reasons the agent gives.

| Brain | Runs | Crimes/run | Jobs/run | Avg game min |
|---|---|---|---|---|
| llm | 206 | 6.5 | 0.54 | 4.4 |
| rules | 204 | 8.3 | 0.53 | 4.3 |

## RL skill stages

One row per saved training stage. Iteration 0 is an untrained network; iteration 300 is the final policy.

| Training iteration | Episodes | Finished | Wrecked | Stuck | Avg speed (km/h) | Mean return |
|---|---|---|---|---|---|---|
| 0 | 10 | 0% | 0% | 100% | 3 | -1.3 |
| 1 | 10 | 0% | 0% | 100% | 6 | 1.3 |
| 2 | 10 | 0% | 0% | 100% | 6 | 1.1 |
| 3 | 10 | 0% | 0% | 100% | 11 | 5.0 |
| 5 | 30 | 0% | 3% | 97% | 19 | 10.0 |
| 8 | 40 | 10% | 23% | 68% | 38 | 22.3 |
| 12 | 30 | 20% | 40% | 40% | 54 | 32.6 |
| 16 | 36 | 28% | 22% | 50% | 55 | 34.7 |
| 20 | 35 | 71% | 23% | 6% | 72 | 52.9 |
| 25 | 30 | 73% | 23% | 3% | 78 | 53.1 |
| 30 | 43 | 79% | 19% | 2% | 83 | 54.9 |
| 40 | 30 | 80% | 20% | 0% | 89 | 54.5 |
| 50 | 31 | 94% | 6% | 0% | 85 | 59.3 |
| 60 | 30 | 87% | 13% | 0% | 91 | 58.6 |
| 75 | 30 | 80% | 20% | 0% | 88 | 54.7 |
| 90 | 30 | 87% | 13% | 0% | 94 | 58.0 |
| 110 | 40 | 88% | 13% | 0% | 90 | 59.2 |
| 130 | 40 | 88% | 13% | 0% | 95 | 58.8 |
| 150 | 30 | 80% | 20% | 0% | 89 | 58.3 |
| 175 | 44 | 91% | 9% | 0% | 91 | 61.0 |
| 200 | 30 | 93% | 7% | 0% | 95 | 61.1 |
| 250 | 30 | 90% | 10% | 0% | 90 | 59.2 |
| 300 | 41 | 93% | 7% | 0% | 97 | 61.1 |

## Known limits

- **Synthetic.** No human played these runs. Use them for agent research, testing and pre-training, and pair them with human play before drawing conclusions about people.
- **One city, one game build.** All runs use the same map; spawns, cash, goals and traffic vary per run.
- **Small local LLM.** LLM agents use a 4B-parameter model (`qwen3:4b-instruct`) through Ollama. Its persona role-play is approximate.
- **RL agents only drive.** They train on a route-driving task with police and jobs turned off, so their data covers driving skill, not the whole game.
- **Early RL stages are trivial.** Untrained stages (iterations 0–3) only get stuck, so they are capped at a few episodes each.
