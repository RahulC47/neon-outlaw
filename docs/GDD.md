# Neon Outlaw — Game Design Document

**Version:** 0.1 · **Engine:** Three.js (WebGL) + Vite · **Platform:** Web, desktop browsers (keyboard + mouse)

## 1. Pitch
A pocket-sized open-world crime sandbox. You start on a sidewalk next to a red sports car in a neon night city. Steal it, take jobs for cash, cause trouble, and see how long you can stay ahead of the police. Sessions can last 2 minutes or an hour.

**Originality note:** the game uses the open-world driving/crime *genre* conventions: carjacking, a wanted level, police pursuit and a minimap. All names, characters, the city, art, audio and code are original. It doesn't reproduce any existing game's map, characters, branding or UI text.

## 2. Core loops
- **Moment to moment:** drive fast, dodge traffic, drift corners with the handbrake.
- **Short loop (1–3 min):** take a job → complete it under pressure → get paid.
- **Chaos loop:** crime → heat rises → police chase → evade, use a paint shop, or get arrested.
- **Long loop:** cash, jobs, cars stolen and best heat persist between sessions.

## 3. Player
- **On foot:** walk 4.6 m/s, sprint 9 m/s, jump. 100 HP; regenerates after 5 s without damage. Fast cars knock you down.
- **In a car:** F enters the nearest car within 3.8 m. Parked cars are free. Taking an occupied car ejects the driver; that's a crime if witnessed (55% chance, or always if a cop is within 90 m). Exiting at speed hurts.

## 4. Vehicles (`src/vehicle.js`)
| Type | Top speed | Accel | Grip | HP | Notes |
|---|---|---|---|---|---|
| Sedan | 40 | 21 | 5.5 | 100 | Common |
| Taxi | 41 | 21 | 5.5 | 100 | Roof sign |
| Van | 32 | 15 | 4.6 | 150 | Heavy (mass 1.6) |
| Sports | 62 | 34 | 6.5 | 80 | Fragile, fast |
| Police | 55 | 31 | 6.5 | 170 | Lightbar, stealable |

The handling splits velocity into forward and lateral parts. Grip bleeds off lateral speed, and the handbrake drops grip to 1 so the car drifts. Wall and car impacts above 6–7 m/s cause damage. Below 35% HP the car smokes. At 0 it catches fire and explodes 5 s later. The blast radius is 9 m: it knocks people down, damages cars, and counts as a crime if you caused it.

## 5. City and AI
- **City (`src/city.js`):** 8×8 blocks, 16 m roads, 4 m sidewalks, right-hand traffic. The layout is seeded, so it's the same city every time. Two blocks are **Quick Paint** shops.
- **Traffic (`src/traffic.js`):** 26 cars follow lanes. They drive straight segments between intersections and quadratic-Bezier turns through them, and pick a random direction at each intersection (no U-turns). They brake for anything in their lane and honk at the player. A deadlock breaker handles crossing traffic. A hard hit hands the car over to physics ("stalled").
- **Pedestrians (`src/peds.js`):** 44 people loop around block sidewalks. They flee from fast cars, horns, explosions and carjackings. Cars over 6 m/s knock them flying (slapstick, no gore); they get up and run.

## 6. Heat and police (`src/police.js`)
| Crime | Heat points |
|---|---|
| Carjacking (witnessed) | 1.5 |
| Hitting a pedestrian | 1.2 |
| Ramming a police car | 2 |
| Causing an explosion | 3 |
| Stealing a police car | 9 |
| Getaway job | sets minimum 2 stars |

The stars are 1 / 4 / 9 / 16 / 26 points, which gives 1–5 stars. The number of cops on duty is 0 / 1 / 2 / 3 / 5 / 7.
- **Pursuit:** cops spawn 100–190 m away. They hop between intersections, picking the neighbour that gets them closest to you. Within 42 m they aim straight at your predicted position. If they get stuck they reverse.
- **Arrest:** a slow cop within 7 m while you are stopped, or within 9 m while you are on foot, for 2.2 s. You lose 10% of your cash (minimum $100).
- **Evasion:** stay more than 70 m from every cop for 5 + 2×stars seconds and the heat clears.
- **Paint shop:** drive in with no cop within 35 m. $250 clears your heat and repairs the car. A repair alone costs $100.

## 7. Jobs (`src/missions.js`)
| Job | Requirement | Goal | Pay |
|---|---|---|---|
| Getaway Driver | car | Reach a safehouse 230 m or more away in 150 s, starting with 2 stars | $500 + $150 × stars on arrival |
| Boost a Ride | — | Steal the gold sports car and deliver it to the farther paint shop | $300 + up to $700 for condition |
| Street Race | car | 7 intersection checkpoints in the time limit | $300 + $15 × seconds left |

Three offers are always on the map, shown as yellow markers. A new one appears whenever a job ends. Jobs fail if you are arrested or knocked out, if the job car is wrecked, or if time runs out.

## 8. Gameplay data
`src/telemetry.js` stores each "life" (spawn → arrest, knockout or quit) **only on the player's device**. The player can download it from **Export my play data**.
- **Events:** enter_car / exit_car (carjack flag), crime (type, stars), job_start / job_done / job_fail, checkpoint, evaded, arrested, knocked_out, explosion, respray, hit_by_car.
- **Trace (4 Hz):** `t_ms, x, z, heading, speed, in_car, stars, throttle, steer, handbrake_or_sprint, cash`.
- The city seed is fixed (`SEED` in `src/main.js`), so every trace replays on the same map.
- **AI-agent play:** `src/agent.js` exposes `window.__agent`, which gives an observation, runs a high-level action through an autopilot, and returns frames plus a 10 Hz input trace. `agent/run.mjs` drives it with an LLM or with rule-based personas. The output goes to `datasets/neon-outlaw-agents/` (see the datasheet there).

## 9. Roadmap
- Mobile touch controls
- More job types: taxi fares, chase-and-takedown, time-trial deliveries
- Garages to save cars, upgrades (engine, armor), more paint colours
- Day/night cycle and rain
- Leaderboard for highest heat survived (free-tier backend)
- Steam/desktop build (Tauri wrapper) once web retention is proven
