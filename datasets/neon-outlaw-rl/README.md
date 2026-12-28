# Neon Outlaw: Reinforcement-Learning Driving Dataset (beginner → expert)

**This is synthetic data. Every episode was driven by a reinforcement-learning policy, not by a human player.**

A neural-network driver learns to drive in [Neon Outlaw](https://rahulc47.github.io/neon-outlaw/) from scratch with PPO. Its policy was saved at about 25 **skill stages** during training. At stage 0 it has random weights and barely moves. At the last stage it drives a full route quickly.

Each episode in this dataset replays one saved stage. So the dataset covers the **same agent at every level of experience**, with the experience level (training iteration and environment steps) recorded on every episode.

## Stats

<!-- STATS:START -->
_Updated 2026-12-28 02:11 UTC by agent/run.mjs_

**629 episodes**, **3.35 hours** of driving, **120487 decisions**, **24342 frames**.

| Skill stage (training iteration) | Experience (env steps) | Episodes | Mean return | Checkpoints (of 8) | Finished | Crashed | Stuck | Avg speed km/h |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 32 | -1.40 | 0.1 | 0% | 0% | 100% | 3.1 |
| 1 | 10240 | 33 | 0.16 | 0.4 | 0% | 0% | 100% | 4.9 |
| 2 | 20480 | 24 | 1.48 | 0.8 | 0% | 0% | 100% | 6.2 |
| 3 | 30720 | 27 | 4.70 | 1.1 | 0% | 0% | 100% | 11.0 |
| 5 | 51200 | 24 | 10.31 | 2.1 | 0% | 4% | 96% | 19.2 |
| 8 | 81920 | 34 | 24.26 | 4.0 | 12% | 26% | 62% | 39.6 |
| 12 | 122880 | 25 | 30.10 | 5.0 | 12% | 44% | 44% | 52.8 |
| 16 | 163840 | 35 | 34.56 | 5.2 | 29% | 23% | 49% | 55.4 |
| 20 | 204800 | 31 | 52.72 | 7.2 | 71% | 23% | 6% | 72.2 |
| 25 | 256000 | 18 | 55.99 | 7.4 | 78% | 17% | 6% | 79.0 |
| 30 | 307200 | 35 | 55.61 | 7.4 | 80% | 20% | 0% | 84.4 |
| 40 | 409600 | 16 | 56.81 | 7.6 | 81% | 19% | 0% | 90.1 |
| 50 | 512000 | 27 | 59.65 | 7.9 | 96% | 4% | 0% | 85.0 |
| 60 | 614400 | 18 | 58.96 | 7.8 | 89% | 11% | 0% | 90.3 |
| 75 | 768000 | 19 | 55.11 | 7.3 | 84% | 16% | 0% | 87.7 |
| 90 | 921600 | 26 | 59.88 | 7.7 | 92% | 8% | 0% | 93.4 |
| 110 | 1126400 | 36 | 59.09 | 7.7 | 86% | 14% | 0% | 91.0 |
| 130 | 1331200 | 31 | 59.45 | 7.7 | 87% | 13% | 0% | 95.1 |
| 150 | 1536000 | 24 | 57.13 | 7.6 | 75% | 25% | 0% | 87.7 |
| 175 | 1792000 | 37 | 61.72 | 7.9 | 92% | 8% | 0% | 92.2 |
| 200 | 2048000 | 21 | 60.23 | 7.7 | 90% | 10% | 0% | 95.2 |
| 250 | 2560000 | 18 | 56.76 | 7.4 | 83% | 17% | 0% | 90.8 |
| 300 | 3072000 | 38 | 60.92 | 7.8 | 92% | 8% | 0% | 96.8 |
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
