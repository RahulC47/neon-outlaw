# Neon Outlaw: Reinforcement-Learning Driving Dataset (beginner → expert)

**This is synthetic data. Every episode was driven by a reinforcement-learning policy, not by a human player.**

A neural-network driver learns to drive in [Neon Outlaw](https://rahulc47.github.io/neon-outlaw/) from scratch with PPO. Its policy was saved at about 25 **skill stages** during training. At stage 0 it has random weights and barely moves. At the last stage it drives a full route quickly.

Each episode in this dataset replays one saved stage. So the dataset covers the **same agent at every level of experience**, with the experience level (training iteration and environment steps) recorded on every episode.

## Stats

<!-- STATS:START -->
_Updated 2026-12-28 00:37 UTC by agent/run.mjs_

**468 episodes**, **2.50 hours** of driving, **89832 decisions**, **18153 frames**.

| Skill stage (training iteration) | Experience (env steps) | Episodes | Mean return | Checkpoints (of 8) | Finished | Crashed | Stuck | Avg speed km/h |
|---|---|---|---|---|---|---|---|---|
| 0 | 0 | 26 | -1.37 | 0.2 | 0% | 0% | 100% | 3.1 |
| 1 | 10240 | 29 | 0.13 | 0.4 | 0% | 0% | 100% | 4.8 |
| 2 | 20480 | 22 | 1.27 | 0.8 | 0% | 0% | 100% | 6.1 |
| 3 | 30720 | 21 | 4.39 | 1.1 | 0% | 0% | 100% | 10.9 |
| 5 | 51200 | 16 | 9.25 | 1.9 | 0% | 6% | 94% | 18.6 |
| 8 | 81920 | 26 | 24.78 | 4.0 | 12% | 27% | 62% | 39.9 |
| 12 | 122880 | 18 | 30.93 | 5.1 | 11% | 44% | 44% | 53.9 |
| 16 | 163840 | 31 | 32.98 | 5.0 | 26% | 23% | 52% | 55.4 |
| 20 | 204800 | 23 | 51.20 | 7.1 | 65% | 30% | 4% | 70.3 |
| 25 | 256000 | 7 | 53.93 | 7.3 | 71% | 29% | 0% | 73.4 |
| 30 | 307200 | 27 | 54.38 | 7.3 | 78% | 22% | 0% | 83.5 |
| 40 | 409600 | 10 | 55.75 | 7.5 | 80% | 20% | 0% | 91.2 |
| 50 | 512000 | 14 | 58.17 | 7.7 | 93% | 7% | 0% | 85.4 |
| 60 | 614400 | 14 | 58.45 | 7.7 | 86% | 14% | 0% | 88.8 |
| 75 | 768000 | 15 | 54.90 | 7.3 | 87% | 13% | 0% | 87.1 |
| 90 | 921600 | 17 | 61.16 | 7.8 | 94% | 6% | 0% | 94.3 |
| 110 | 1126400 | 25 | 58.46 | 7.7 | 84% | 16% | 0% | 91.1 |
| 130 | 1331200 | 25 | 60.70 | 7.8 | 92% | 8% | 0% | 96.2 |
| 150 | 1536000 | 20 | 57.26 | 7.5 | 75% | 25% | 0% | 87.8 |
| 175 | 1792000 | 30 | 61.51 | 7.9 | 90% | 10% | 0% | 92.8 |
| 200 | 2048000 | 13 | 60.89 | 7.7 | 92% | 8% | 0% | 98.2 |
| 250 | 2560000 | 12 | 53.99 | 7.1 | 75% | 25% | 0% | 88.6 |
| 300 | 3072000 | 27 | 61.58 | 7.9 | 93% | 7% | 0% | 96.9 |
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
