# Reinforcement-learning drivers

A neural network learns to drive Neon Outlaw with PPO. Snapshots taken during training are replayed to record a beginner-to-expert dataset ([datasheet](../../datasets/neon-outlaw-rl/README.md)).

| File | What it does |
|---|---|
| `src/rl.js` | Game-side environment `window.__rl`: route task, observation, reward, and an in-page policy rollout |
| `ppo.mjs` | PPO in plain JavaScript (MLP, GAE, clipped surrogate, Adam) |
| `train.mjs` | Trains with N headless browser workers and saves checkpoints and `progress.csv` |
| `record.mjs` | Replays one checkpoint as a labeled dataset episode, with frames |
| `checkpoints/` | Saved skill stages (`iter_XXXX.json`) and the learning curve |

## Train

```powershell
node agent/rl/train.mjs --iters 300 --workers 10 --steps 1024
```

This takes about 8–13 s per iteration on a 16-thread laptop, so 300 iterations take about 45 minutes. It doesn't need a GPU or Python. Use `--resume` to continue from the last checkpoint. The game is built into `dist-rl/`, so a data generator that is already running isn't disturbed.

## Record

The nonstop generator (`run-agents.cmd`) uses RL as a third brain whenever checkpoints exist. On each RL turn it records 5 episodes (`--rl-per-slot`), each at a random skill stage. To record only RL episodes:

```powershell
node agent/run.mjs --brain rl --runs 50 --push
```
