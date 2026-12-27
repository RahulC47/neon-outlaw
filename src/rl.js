import * as THREE from 'three';
import { N, DIRS, LIMIT, nodeCoord, lanePoint, inGrid, insideBuilding } from './city.js';
import { makeRng } from './rng.js';

// ---------------------------------------------------------------------------
// Reinforcement-learning driving environment.
//
// Task: drive a sedan through a route of 8 intersections (checkpoints) as fast
// as possible without hitting walls, cars or people. Police and jobs are off.
// The policy controls the car directly (throttle, steer, handbrake) at 10 Hz;
// there is no autopilot, so an untrained policy really is a beginner.
//
// The policy network runs inside the page (rollout) so a whole batch of steps
// costs one round trip. The trainer (agent/rl/train.mjs) owns the weights.
// ---------------------------------------------------------------------------

export const OBS_SIZE = 26;
export const ACT_SIZE = 3;
export const HIDDEN = 64;
export const ACTION_REPEAT = 6; // physics frames per decision (60 Hz / 6 = 10 Hz)
export const ROUTE_LEN = 8;
const CP_RADIUS = 10;
const MAX_EP_SECONDS = 90;
const RAYS = [-90, -60, -35, -15, 0, 15, 35, 60, 90].map((d) => (d * Math.PI) / 180);
const RAY_LEN = 40;

// flat weight layout shared with the trainer: pi MLP, logstd, value MLP
export const PI_SIZES = [OBS_SIZE, HIDDEN, HIDDEN, ACT_SIZE];
export const V_SIZES = [OBS_SIZE, HIDDEN, HIDDEN, 1];

function mlpForward(w, off, sizes, x) {
  let h = x;
  for (let l = 0; l < sizes.length - 1; l++) {
    const nin = sizes[l], nout = sizes[l + 1];
    const out = new Float64Array(nout);
    const last = l === sizes.length - 2;
    for (let o = 0; o < nout; o++) {
      let sum = w[off + nin * nout + o];
      const row = off + o * nin;
      for (let i = 0; i < nin; i++) sum += w[row + i] * h[i];
      out[o] = last ? sum : Math.tanh(sum);
    }
    off += nin * nout + nout;
    h = out;
  }
  return { out: h, off };
}

export function policyForward(w, obs) {
  const pi = mlpForward(w, 0, PI_SIZES, obs);
  const logstd = Array.from(w.slice(pi.off, pi.off + ACT_SIZE));
  const v = mlpForward(w, pi.off + ACT_SIZE, V_SIZES, obs);
  return { mean: pi.out, logstd, value: v.out[0] };
}

export function createRl(g) {
  const { state, player, vehicles, police, peds, renderer, scene, camera, canvas, input } = g;
  let rng = makeRng(1);
  let ep = null;
  const fwd = new THREE.Vector3();
  const probe = new THREE.Vector3();
  const prevAct = [0, 0, 0];
  // visible checkpoint marker (only shown during RL episodes) so frames show the goal
  const marker = new THREE.Mesh(
    new THREE.CylinderGeometry(CP_RADIUS * 0.6, CP_RADIUS * 0.6, 14, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x35f0ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
  );
  marker.position.y = 7;
  marker.visible = false;
  scene.add(marker);
  const placeMarker = () => {
    const c = ep && ep.route[Math.min(ep.cp, ep.route.length - 1)];
    if (c) { marker.position.x = c.x; marker.position.z = c.z; marker.visible = true; }
  };

  const gauss = () => {
    const u = Math.max(1e-9, rng.next()), v = rng.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  function makeRoute(i, j, d) {
    const route = [];
    let ci = i + DIRS[d][0], cj = j + DIRS[d][1], cd = d;
    for (let k = 0; k < ROUTE_LEN; k++) {
      route.push({ x: nodeCoord(ci), z: nodeCoord(cj) });
      const opts = [cd, (cd + 1) % 4, (cd + 3) % 4].filter((nd) => inGrid(ci + DIRS[nd][0], cj + DIRS[nd][1]));
      const nd = opts.includes(cd) && rng.next() < 0.55 ? cd : opts[Math.floor(rng.next() * opts.length)];
      cd = nd;
      ci += DIRS[cd][0];
      cj += DIRS[cd][1];
    }
    return route;
  }

  function reset(seed) {
    if (seed != null) rng = makeRng(seed);
    if (!state.started) g.startGame();
    state.training = true;
    input.active = true;
    if (state.car) {
      const old = state.car;
      state.car = null;
      g.removeVehicle(old);
    }
    police.reset();
    state.mode = 'playing';
    state.downTimer = 0;
    player.health = 100;
    let i, j, d;
    do {
      i = Math.floor(rng.next() * (N + 1));
      j = Math.floor(rng.next() * (N + 1));
      d = Math.floor(rng.next() * 4);
    } while (!inGrid(i + DIRS[d][0], j + DIRS[d][1]));
    const p = lanePoint(i, j, d, 12 + rng.next() * 30);
    const car = g.addParked({ x: p.x, z: p.z, heading: Math.atan2(-DIRS[d][0], -DIRS[d][1]) }, 'sedan', 0x2f6fd6);
    car.ai = 'player';
    state.car = car;
    player.group.visible = false;
    player.pos.copy(car.pos);
    state.camYaw = car.heading;
    const route = makeRoute(i, j, d);
    ep = {
      car, route, cp: 0, t: 0, steps: 0, ret: 0, hp: car.health, peds: state.pedHits,
      lastDist: Math.hypot(route[0].x - car.pos.x, route[0].z - car.pos.z),
      prevHeading: car.heading, progressClock: 0, progressRef: 0, progress: 0, damage: 0, pedHits: 0, wallHits: 0,
    };
    prevAct[0] = prevAct[1] = prevAct[2] = 0;
    placeMarker();
    return observe();
  }

  function rayDist(car, ang) {
    car.forward(fwd);
    const c = Math.cos(ang), s = Math.sin(ang);
    // right vector = (-f.z, f.x); positive angle turns right
    const dx = fwd.x * c - fwd.z * s, dz = fwd.z * c + fwd.x * s;
    for (let t = 1.5; t <= RAY_LEN; t += 1.5) {
      const x = car.pos.x + dx * t, z = car.pos.z + dz * t;
      if (Math.abs(x) > LIMIT - 0.5 || Math.abs(z) > LIMIT - 0.5) return t;
      if (insideBuilding(probe.set(x, 0.5, z), 0.2)) return t;
    }
    return RAY_LEN;
  }

  function observe() {
    const car = ep.car;
    car.forward(fwd);
    const rx = -fwd.z, rz = fwd.x;
    const vf = car.vel.x * fwd.x + car.vel.z * fwd.z;
    const vs = car.vel.x * rx + car.vel.z * rz;
    const yawRate = Math.atan2(Math.sin(car.heading - ep.prevHeading), Math.cos(car.heading - ep.prevHeading)) * (60 / ACTION_REPEAT);
    const o = [vf / 40, vs / 10, car.steerVis, yawRate * 0.5];
    for (let k = 0; k < 2; k++) {
      const c = ep.route[Math.min(ep.cp + k, ep.route.length - 1)];
      const dx = c.x - car.pos.x, dz = c.z - car.pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      o.push(Math.min(dist, 150) / 150, (dx * fwd.x + dz * fwd.z) / dist, (dx * rx + dz * rz) / dist);
    }
    for (const a of RAYS) o.push(rayDist(car, a) / RAY_LEN);
    const near = vehicles
      .filter((v) => v !== car)
      .map((v) => ({ v, d: Math.hypot(v.pos.x - car.pos.x, v.pos.z - car.pos.z) }))
      .filter((n) => n.d < 40)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2);
    for (let k = 0; k < 2; k++) {
      if (near[k]) {
        const dx = near[k].v.pos.x - car.pos.x, dz = near[k].v.pos.z - car.pos.z;
        o.push((dx * fwd.x + dz * fwd.z) / 40, (dx * rx + dz * rz) / 40);
      } else o.push(1, 0);
    }
    o.push(prevAct[0], prevAct[1], prevAct[2]);
    return o;
  }

  /** One decision: action = [throttle, steer, handbrake] in [-1, 1]. */
  function envStep(action) {
    const car = ep.car;
    const a = action.map((x) => Math.max(-1, Math.min(1, x)));
    Object.assign(input, { active: true, throttle: a[0], steer: a[1], handbrake: a[2] > 0.5, moveX: 0, moveZ: 0, sprint: false });
    ep.prevHeading = car.heading;
    for (let f = 0; f < ACTION_REPEAT; f++) g.step(1 / 60);
    const dt = ACTION_REPEAT / 60;
    ep.t += dt;
    ep.steps++;
    prevAct[0] = a[0]; prevAct[1] = a[1]; prevAct[2] = a[2];

    let r = -0.01;
    let done = false, outcome = null;
    const target = ep.route[ep.cp];
    const d = Math.hypot(target.x - car.pos.x, target.z - car.pos.z);
    const gain = ep.lastDist - d;
    r += gain * 0.1;
    ep.progress += Math.max(0, gain);
    ep.lastDist = d;
    if (d < CP_RADIUS) {
      r += 2;
      ep.cp++;
      if (ep.cp >= ep.route.length) { r += 5; done = true; outcome = 'finished'; }
      else ep.lastDist = Math.hypot(ep.route[ep.cp].x - car.pos.x, ep.route[ep.cp].z - car.pos.z);
    }
    const dmg = Math.max(0, ep.hp - car.health);
    if (dmg > 0) { r -= dmg * 0.05; ep.damage += dmg; ep.wallHits++; }
    ep.hp = car.health;
    const ph = state.pedHits - ep.peds;
    if (ph > 0) { r -= ph; ep.pedHits += ph; }
    ep.peds = state.pedHits;
    // stuck: less than 4 m of progress in 6 s
    ep.progressClock += dt;
    if (ep.progressClock >= 6) {
      if (ep.progress - ep.progressRef < 4 && !done) { done = true; outcome = 'stuck'; r -= 1; }
      ep.progressRef = ep.progress;
      ep.progressClock = 0;
    }
    if (!done && (car.ai === 'wrecked' || state.mode !== 'playing' || state.car !== car)) { done = true; outcome = 'wrecked'; r -= 3; }
    if (!done && ep.t >= MAX_EP_SECONDS) { done = true; outcome = 'timeout'; }
    ep.ret += r;
    placeMarker();
    return { obs: done ? null : observe(), reward: r, done, outcome };
  }

  function epSummary(outcome) {
    return {
      return: +ep.ret.toFixed(3), steps: ep.steps, seconds: +ep.t.toFixed(1), checkpoints: ep.cp, route_len: ep.route.length,
      outcome, damage: Math.round(ep.damage), wall_or_car_hits: ep.wallHits, ped_hits: ep.pedHits,
      avg_speed_kmh: +((ep.progress / Math.max(ep.t, 0.1)) * 3.6).toFixed(1),
    };
  }

  return {
    OBS_SIZE, ACT_SIZE, HIDDEN, ACTION_REPEAT, PI_SIZES, V_SIZES,

    /** Seed the episode stream (call once per worker). */
    init(seed) {
      rng = makeRng(seed);
      ep = null;
      return true;
    },

    /**
     * Run `n` decisions with the given weights. Episodes carry over between calls.
     * opts: { deterministic, record (trace rows + frames), fps (frames per second when recording), jpegQuality }
     */
    rollout(weights, n, opts = {}) {
      const { deterministic = false, record = false, fps = 2, jpegQuality = 0.72, stopAtEpisodeEnd = false } = opts;
      const w = Float64Array.from(weights);
      const out = { obs: [], act: [], logp: [], val: [], rew: [], done: [], episodes: [], lastVal: 0, trace: [], frames: [] };
      if (!ep) reset(Math.floor(rng.next() * 2 ** 31));
      let obs = observe();
      const frameEvery = record && fps ? Math.max(1, Math.round(60 / ACTION_REPEAT / fps)) : 0;
      for (let k = 0; k < n; k++) {
        const { mean, logstd, value } = policyForward(w, obs);
        const act = new Array(ACT_SIZE);
        let logp = 0;
        for (let a = 0; a < ACT_SIZE; a++) {
          const std = Math.exp(logstd[a]);
          const z = deterministic ? 0 : gauss();
          act[a] = mean[a] + std * z;
          logp += -0.5 * z * z - logstd[a] - 0.5 * Math.log(2 * Math.PI);
        }
        const res = envStep(act);
        out.obs.push(obs.map((x) => +x.toFixed(5)));
        out.act.push(act.map((x) => +x.toFixed(5)));
        out.logp.push(logp);
        out.val.push(value);
        out.rew.push(res.reward);
        out.done.push(res.done ? 1 : 0);
        if (record) {
          const car = ep.car;
          let frame = null;
          if (frameEvery && (ep.steps - 1) % frameEvery === 0) {
            renderer.render(scene, camera);
            out.frames.push(canvas.toDataURL('image/jpeg', jpegQuality));
            frame = out.frames.length - 1;
          }
          out.trace.push({
            t: +ep.t.toFixed(2), x: +car.pos.x.toFixed(2), z: +car.pos.z.toFixed(2), heading: +car.heading.toFixed(3),
            speed: +car.speed.toFixed(2), health: Math.round(car.health), checkpoint: ep.cp,
            target: ep.route[Math.min(ep.cp, ep.route.length - 1)],
            action: { throttle: +Math.max(-1, Math.min(1, act[0])).toFixed(3), steer: +Math.max(-1, Math.min(1, act[1])).toFixed(3), handbrake: act[2] > 0.5 ? 1 : 0 },
            reward: +res.reward.toFixed(4), done: res.done ? 1 : 0, outcome: res.outcome, frame,
          });
        }
        if (res.done) {
          out.episodes.push({ ...epSummary(res.outcome), route: ep.route });
          if (stopAtEpisodeEnd) { ep = null; break; }
          obs = reset(Math.floor(rng.next() * 2 ** 31));
        } else obs = res.obs;
      }
      if (ep) out.lastVal = policyForward(w, obs).value;
      return out;
    },

    reset,
  };
}
