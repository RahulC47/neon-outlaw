# Neon Outlaw: Reinforcement-Learning Driving Dataset (beginner → expert)

**This is synthetic data. Every episode was driven by a reinforcement-learning policy, not by a human player.**

A neural-network driver learns to drive in [Neon Outlaw](https://rahulc47.github.io/neon-outlaw/) from scratch with PPO. Its policy was saved at about 25 **skill stages** during training. At stage 0 it has random weights and barely moves. At the last stage it drives a full route quickly.

Each episode in this dataset replays one saved stage. So the dataset covers the **same agent at every level of experience**, with the experience level (training iteration and environment steps) recorded on every episode.

## Stats

For a per-stage table of finish, wreck and stuck rates, see the [quality report](../QUALITY.md).

<!-- STATS:START -->
_Updated 2026-12-28 03:19 UTC by agent/run.mjs_

**640 episodes**, **3.33 hours** of driving, **119865 decisions**, **24219 frames**.

| Skill stage (training iteration) | Experience (env steps) | Episodes | Mean return | Checkpoints (of 8) | Finished | Crashed | Stuck | Avg speed km/h |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 10 | -1.29 | 0.1 | 0% | 0% | 100% | 3.1 |
| 1 | 10240 | 10 | 1.25 | 0.7 | 0% | 0% | 100% | 5.5 |
| 2 | 20480 | 10 | 1.09 | 0.8 | 0% | 0% | 100% | 6.1 |
| 3 | 30720 | 10 | 5.05 | 1.2 | 0% | 0% | 100% | 11.2 |
| 5 | 51200 | 29 | 10.07 | 2.1 | 0% | 3% | 97% | 18.8 |
| 8 | 81920 | 40 | 22.26 | 3.7 | 10% | 23% | 68% | 37.6 |
| 12 | 122880 | 26 | 31.30 | 5.1 | 15% | 42% | 42% | 52.7 |
| 16 | 163840 | 36 | 34.70 | 5.2 | 28% | 22% | 50% | 55.2 |
| 20 | 204800 | 35 | 52.85 | 7.2 | 71% | 23% | 6% | 72.5 |
| 25 | 256000 | 24 | 56.20 | 7.5 | 79% | 17% | 4% | 78.9 |
| 30 | 307200 | 43 | 54.91 | 7.3 | 79% | 19% | 2% | 83.0 |
| 40 | 409600 | 22 | 53.55 | 7.2 | 77% | 23% | 0% | 89.8 |
| 50 | 512000 | 31 | 59.33 | 7.8 | 94% | 6% | 0% | 84.6 |
| 60 | 614400 | 22 | 58.23 | 7.7 | 86% | 14% | 0% | 89.5 |
| 75 | 768000 | 22 | 56.01 | 7.4 | 86% | 14% | 0% | 88.2 |
| 90 | 921600 | 28 | 59.02 | 7.7 | 89% | 11% | 0% | 93.6 |
| 110 | 1126400 | 40 | 59.18 | 7.8 | 88% | 13% | 0% | 90.4 |
| 130 | 1331200 | 40 | 58.76 | 7.6 | 88% | 13% | 0% | 94.7 |
| 150 | 1536000 | 29 | 58.22 | 7.7 | 79% | 21% | 0% | 88.9 |
| 175 | 1792000 | 44 | 60.96 | 7.8 | 91% | 9% | 0% | 91.0 |
| 200 | 2048000 | 25 | 60.56 | 7.7 | 92% | 8% | 0% | 94.5 |
| 250 | 2560000 | 23 | 57.94 | 7.5 | 87% | 13% | 0% | 90.7 |
| 300 | 3072000 | 41 | 61.08 | 7.8 | 93% | 7% | 0% | 97.1 |
<!-- STATS:END -->

## Task
- **Goal:** drive a blue sedan through a route of **8 intersections (checkpoints)** in a night-time city grid, with live traffic and pedestrians. The current checkpoint shows in the frames as a translucent cyan column.
- **Off for this task:** police and jobs. Yellow job markers may still appear in frames, but they do nothing.
- **Episode end:** all 8 checkpoints reached (`finished`), the car wrecked (`wrecked`), less than 4 m of progress in 6 s (`stuck`), or 90 s elapsed (`timeout`).
- **Reward per decision:**
  - +0.1 per metre of progress toward the checkpoint
  - +2 per checkpoint, +5 for finishing
  - −0.05 per point of car damage (walls, cars)
  - −1 per pedestrian hit
  - −1 for getting stuck, −3 for wrecking
  - −0.01 time cost

## Agent
- **Algorithm:** PPO with clipped surrogate, GAE (γ 0.99, λ 0.95) and Adam, written in plain JavaScript ([`agent/rl/ppo.mjs`](../../agent/rl/ppo.mjs)).
- **Training setup:** 10 headless copies of the real game ran in parallel, with 10,240 decisions per iteration.
- **Network:** MLP 26 → 64 → 64 → 3 (tanh), with Gaussian actions and a separate value network of the same shape.
- **Control:** direct low-level control at **10 Hz**: `throttle` −1..1, `steer` −1..1, `handbrake` (on when > 0.5). There is **no autopilot**, so early stages really are beginners.
- **Observation (26 floats):**
  - forward and sideways speed, steering position, yaw rate
  - distance and direction to the next 2 checkpoints
  - 9 wall-distance rays from −90° to +90°, up to 40 m
  - positions of the 2 nearest cars
  - the previous action
- **Episode sampling:** episodes are sampled stochastically, the same way as during training.
- **Checkpoints:** every saved stage is in [`agent/rl/checkpoints/`](../../agent/rl/checkpoints/), with the learning curve in `progress.csv`. Any stage can be replayed to make more data.

## Files

```
datasets/neon-outlaw-rl/
  README.md         this datasheet (stats update automatically)
  index.csv         one row per episode
  runs/<run_id>/
    meta.json       skill stage, training stats at that stage, network, task, seed, episode summary
    steps.jsonl.gz  one line per decision
```

### `steps.jsonl.gz`
| field | meaning |
|---|---|
| `step`, `t` | decision index, seconds |
| `obs` | the 26-float observation the policy saw |
| `action_raw` | sampled action before clipping |
| `action` | applied `{throttle, steer, handbrake}` |
| `reward`, `done`, `outcome` | RL signals |
| `state` | `x, z, heading, speed, health, checkpoint, target` |
| `frame` | index of the matching frame, or `null` |

Frames are 640×360 JPEGs at 2 fps, stored as `<run_id>-frames.zip` in the repo's **[agent-frames releases](https://github.com/RahulC47/neon-outlaw/releases)**. `meta.json → frames_asset` has the direct link.

### `index.csv`
`run_id, policy_iter, policy_env_steps, stage_mean_return, seed, started_at, return, checkpoints, route_len, outcome, seconds, avg_speed_kmh, damage, wall_or_car_hits, ped_hits, decisions, frames, frames_asset`

## Possible uses
- Offline RL and imitation learning, with mixed-quality data and known skill labels (in the style of the D4RL "random / medium / expert" datasets)
- Skill or competence estimation from short clips
- Curriculum learning, and studying how behaviour changes with experience
- Reward modelling, since dense rewards come with every step

## Limitations
- The data is synthetic. The skill progression is one learning agent's, not human learning.
- This is a single task: route driving with police and jobs off. The physics is arcade-style, not realistic.
- The untrained stages (iterations 0–3) only ever get stuck, so they keep 10 episodes each. More copies of a car that never moves add nothing.
- Skill stages are spaced by training iteration, not by equal jumps in performance. Use `stage_mean_return` or the episode's own `return` as the skill measure.

## License
Copyright © 2026 RahulC47. All rights reserved. Available for licensing on request.
