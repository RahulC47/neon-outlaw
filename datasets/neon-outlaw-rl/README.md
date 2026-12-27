# Neon Outlaw: Reinforcement-Learning Driving Dataset (beginner → expert)

**This is synthetic data. Every episode was driven by a reinforcement-learning policy, not by a human player.**

A neural-network driver learns to drive in [Neon Outlaw](https://rahulc47.github.io/neon-outlaw/) from scratch with PPO. Its policy was saved at about 25 **skill stages** during training. At stage 0 it has random weights and barely moves. At the last stage it drives a full route quickly.

Each episode in this dataset replays one saved stage. So the dataset covers the **same agent at every level of experience**, with the experience level (training iteration and environment steps) recorded on every episode.

## Stats

<!-- STATS:START -->
_Updated 2026-12-27 23:36 UTC by agent/run.mjs_

**369 episodes**, **1.96 hours** of driving, **70503 decisions**, **14248 frames**.

| Skill stage (training iteration) | Experience (env steps) | Episodes | Mean return | Checkpoints (of 8) | Finished | Crashed | Stuck | Avg speed km/h |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 21 | -1.33 | 0.1 | 0% | 0% | 100% | 3.1 |
| 1 | 10240 | 20 | 0.30 | 0.5 | 0% | 0% | 100% | 4.9 |
| 2 | 20480 | 22 | 1.27 | 0.8 | 0% | 0% | 100% | 6.1 |
| 3 | 30720 | 18 | 4.77 | 1.2 | 0% | 0% | 100% | 11.3 |
| 5 | 51200 | 12 | 10.15 | 2.0 | 0% | 8% | 92% | 20.0 |
| 8 | 81920 | 20 | 22.05 | 3.8 | 5% | 35% | 60% | 39.5 |
| 12 | 122880 | 16 | 32.08 | 5.3 | 13% | 44% | 44% | 55.9 |
| 16 | 163840 | 26 | 32.32 | 5.0 | 23% | 23% | 54% | 53.9 |
| 20 | 204800 | 17 | 52.12 | 7.1 | 71% | 29% | 0% | 72.6 |
| 25 | 256000 | 4 | 57.43 | 7.8 | 75% | 25% | 0% | 74.4 |
| 30 | 307200 | 21 | 55.30 | 7.4 | 81% | 19% | 0% | 84.3 |
| 40 | 409600 | 6 | 55.55 | 7.5 | 83% | 17% | 0% | 91.7 |
| 50 | 512000 | 11 | 57.62 | 7.6 | 91% | 9% | 0% | 86.2 |
| 60 | 614400 | 10 | 60.23 | 7.9 | 90% | 10% | 0% | 89.0 |
| 75 | 768000 | 13 | 53.81 | 7.2 | 85% | 15% | 0% | 87.6 |
| 90 | 921600 | 9 | 59.50 | 7.7 | 89% | 11% | 0% | 90.9 |
| 110 | 1126400 | 21 | 57.78 | 7.6 | 81% | 19% | 0% | 90.9 |
| 130 | 1331200 | 20 | 61.23 | 7.8 | 95% | 5% | 0% | 95.9 |
| 150 | 1536000 | 15 | 55.44 | 7.4 | 67% | 33% | 0% | 84.8 |
| 175 | 1792000 | 27 | 61.39 | 7.9 | 89% | 11% | 0% | 93.0 |
| 200 | 2048000 | 9 | 64.68 | 8.0 | 100% | 0% | 0% | 100.6 |
| 250 | 2560000 | 10 | 52.03 | 6.9 | 70% | 30% | 0% | 89.5 |
| 300 | 3072000 | 21 | 61.17 | 7.8 | 90% | 10% | 0% | 96.2 |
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
- Skill stages are spaced by training iteration, not by equal jumps in performance. Use `stage_mean_return` or the episode's own `return` as the skill measure.

## License
Copyright © 2026 RahulC47. All rights reserved. Available for licensing on request.
