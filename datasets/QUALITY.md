# Dataset quality report

**Both datasets are synthetic: every run was played by AI agents, not by human players.**

_Generated 2026-12-28 04:41 UTC by `agent/report.mjs`. It is rewritten after every run, so the numbers always match the data in this repo._

This report answers three questions a data buyer asks before using the data:
1. **Is more data still adding anything new?** See [Coverage](#coverage).
2. **Are the personas really different players?** See [Persona distinctness](#persona-distinctness).
3. **Does the RL data really go from beginner to expert?** See [RL skill stages](#rl-skill-stages).

## Size

| Dataset | Runs | Game hours | Decisions | Frames |
|---|---|---|---|---|
| [Persona agents](neon-outlaw-agents/) (LLM and rules) | 386 | 27.9 | 33420 | 100260 |
| [RL learning agents](neon-outlaw-rl/) | 690 | 3.6 | 128416 | 25950 |

## Collection targets

Collection stops by itself once these targets are met, because the coverage numbers below show that more runs of the same agents would mostly repeat existing situations.

- **Persona runs:** 30 per persona per brain (LLM and rules), so 60 per persona. Still filling: kid_5/llm 25, kid_5/rules 24, kid_8/llm 23, kid_8/rules 23, teen_15_thrill/llm 23, teen_15_thrill/rules 23, careful_adult_35/llm 25, careful_adult_35/rules 25, speedrunner_22/llm 24, speedrunner_22/rules 24, tourist_explorer_28/llm 24, tourist_explorer_28/rules 24, grandparent_70/llm 26, grandparent_70/rules 25, stunt_chaos_19/llm 24, stunt_chaos_19/rules 24.
- **RL episodes:** 30 per skill stage, or 10 for a stage where every episode got stuck (an untrained policy that never moves; more copies add nothing).

## Coverage

Each 10 Hz trace row is put in a "situation bin": the 16 m map square it is in, whether the agent is on foot or which car type it drives, its wanted stars and its speed (5 m/s steps). The table shows how many bins the dataset had reached after each number of runs, and how many new bins one run added on average.

| Runs | Map squares reached | Situation bins | New bins per run |
|---|---|---|---|
| 1–97 | 944 | 17428 | 179.7 |
| 98–194 | 1009 | 25774 | 86.0 |
| 195–291 | 1040 | 32332 | 67.6 |
| 292–386 | 1060 | 37076 | 49.9 |

The newest runs add about 28% as many new situations as the first ones did. The map itself is essentially covered: the last 97 runs reached 20 new map squares. This is why collection has a target instead of running forever.

## Persona distinctness

Behaviour per game minute, averaged over each persona's runs. "Closest persona" is the persona whose averages are nearest, measured in standard deviations across personas. Below 0.5 means the two play much alike.

| Persona | Runs | Crimes/min | Carjacks/min | Jobs/min | Crashes/min | % in car | Max stars | Closest persona |
|---|---|---|---|---|---|---|---|---|
| kid_5 | 49 | 2.20 | 0.17 | 0.01 | 4.35 | 69.35 | 2.51 | kid_8 (0.49) |
| kid_8 | 46 | 2.46 | 0.16 | 0.08 | 4.46 | 58.13 | 2.46 | teen_15_thrill (0.37) |
| teen_15_thrill | 46 | 2.31 | 0.20 | 0.11 | 4.04 | 62.26 | 2.20 | kid_8 (0.37) |
| careful_adult_35 | 50 | 0.79 | 0.06 | 0.18 | 1.44 | 44.20 | 1.36 | tourist_explorer_28 (0.51) |
| speedrunner_22 | 48 | 1.57 | 0.16 | 0.41 | 3.56 | 60.29 | 2.23 | teen_15_thrill (1.11) |
| tourist_explorer_28 | 48 | 0.81 | 0.11 | 0.07 | 1.27 | 43.75 | 1.23 | grandparent_70 (0.34) |
| grandparent_70 | 51 | 0.64 | 0.08 | 0.02 | 1.53 | 38.39 | 1.22 | tourist_explorer_28 (0.34) |
| stunt_chaos_19 | 48 | 3.12 | 0.24 | 0.06 | 5.53 | 70.52 | 2.71 | kid_5 (0.75) |

**Pairs that play much alike:** kid_5 and kid_8; kid_8 and teen_15_thrill; grandparent_70 and tourist_explorer_28. Treat each pair as close variants of one player type. Their LLM runs still differ in the reasons the agent gives.

| Brain | Runs | Crimes/run | Jobs/run | Avg game min |
|---|---|---|---|---|
| llm | 194 | 6.8 | 0.52 | 4.4 |
| rules | 192 | 8.2 | 0.53 | 4.3 |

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
