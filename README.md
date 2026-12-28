# Neon Outlaw

**Steal rides. Run jobs. Outrun the heat.**

Neon Outlaw is a free open-world 3D action game that runs in your browser. Jack cars off the street, take getaway jobs and street races for cash, and shake off up to five stars of police heat in a neon-lit night city.

▶ **Play in your browser:** https://rahulc47.github.io/neon-outlaw/
▶ **itch.io:** _coming soon_

## Features
- **Open city:** 9×9 road grid with two-way traffic, sidewalks full of pedestrians, parks, downtown towers and a world-edge ring road
- **On foot or behind the wheel:** walk, sprint and jump; get into parked cars or carjack moving ones (police cruisers too)
- **5 vehicle types** with arcade physics: sedan, taxi, van, sports car, police cruiser. Includes handbrake drifts, damage, smoke, fire and explosions
- **Heat system:** crimes add stars. Police navigate the streets to chase and ram you, and arrest you if you stop. Lie low to cool off, or pay a paint shop to clear your heat
- **Jobs that pay:** Getaway Driver, Boost a Ride (deliver a gold sports car undamaged), Street Race (7 checkpoints against the clock)
- **Saved progress:** cash, jobs done, cars stolen and best heat
- **Rotating minimap**, objective arrow, synthesized engine and siren sounds, and **NEON FM**, a procedural synthwave radio station
- **No asset downloads:** geometry, textures, sound and music are all generated in code (~140 KB gzipped)
- **Gameplay data you own:** every session is logged on your device and can be exported as JSON (see [docs/GDD.md](docs/GDD.md#8-gameplay-data))

## Controls
| | On foot | Driving |
|---|---|---|
| Move / drive | W A S D | W/S gas & brake, A/D steer |
| Action | F: get in / carjack | F: get out |
| Extra | Shift sprint, Space jump | Space handbrake, H horn, R radio |
| Camera | Mouse (click to capture) or Q / E | auto-follows; mouse to look |
| Menu | P / Esc pause, M mute | |

## Run locally
```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build in dist/
npm run zip      # release/neon-outlaw-web.zip for itch.io
npm run deploy   # publish dist/ to GitHub Pages (gh-pages branch)
```

## Project layout
```
src/main.js       game loop, state, camera, collisions, UI wiring
src/city.js       seeded city generator, lanes, sidewalks, collision grid
src/vehicle.js    car models + arcade physics, damage and wrecks
src/traffic.js    lane-following civilian traffic (Bezier turns)
src/peds.js       pedestrians: walk, flee, get knocked over
src/police.js     heat/stars, police spawning, grid pursuit, arrests
src/missions.js   job offers and the three job types
src/player.js     on-foot controller       src/person.js  blocky people
src/hud.js        HUD + rotating minimap   src/effects.js particles
src/audio.js      synthesized SFX, siren, procedural radio
src/telemetry.js  local gameplay logging + JSON export
docs/GDD.md       game design document
```

## AI-agent dataset

AI agents play the game in different personas, from a 5-year-old to a 70-year-old first-timer, and record what they see, decide and press:
- an observation for each decision
- an LLM's in-character reasoning (LLM runs only)
- a 10 Hz control trace
- frames that match the trace

The data is all clearly labeled as synthetic.
- Dataset and datasheet: [`datasets/neon-outlaw-agents/`](datasets/neon-outlaw-agents/README.md)
- How it works and how to run it: [`agent/README.md`](agent/README.md). In short, double-click `run-agents.cmd`.
- **Quality report:** [`datasets/QUALITY.md`](datasets/QUALITY.md) measures, for both datasets, how much each new run still adds, how different the personas really are and how the RL skill stages compare. It is rewritten after every run.

## Reinforcement-learning dataset

A neural-network driver learns the game from scratch with PPO. It is saved at about 25 skill stages and replayed, which gives a **beginner → expert** driving dataset with observations, actions, rewards and frames.
- Dataset and datasheet: [`datasets/neon-outlaw-rl/`](datasets/neon-outlaw-rl/README.md)
- Training code: [`agent/rl/`](agent/rl/README.md)

## Tech
[three.js](https://threejs.org) · [Vite](https://vitejs.dev) · GitHub Pages (`npm run deploy`; an Actions workflow is ready in `ci/pages.yml`)

## License
Copyright © 2026 RahulC47. All rights reserved. The source is visible here so people can evaluate it; see [LICENSE](LICENSE).
