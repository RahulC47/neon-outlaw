import * as THREE from 'three';
import './style.css';
import { buildCity, insideBuilding, randomSidewalkPoint, pushOut } from './city.js';
import { Vehicle } from './vehicle.js';
import { Traffic } from './traffic.js';
import { Peds } from './peds.js';
import { Police } from './police.js';
import { Jobs } from './missions.js';
import { Player, lerpAngle } from './player.js';
import { Effects } from './effects.js';
import { Hud } from './hud.js';
import { initInput, readInput, setKey, agentInput } from './input.js';
import { createAgent } from './agent.js';
import { createRl } from './rl.js';
import * as audio from './audio.js';
import { Telemetry, exportRuns, loadRuns } from './telemetry.js';
import { makeRng } from './rng.js';

// ---------- renderer / scene ----------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // cap for weaker laptops
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 700);
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- world ----------
const SEED = 77031;
const city = buildCity(scene, SEED);
const params = new URLSearchParams(location.search);
const rng = makeRng(params.has('seed') ? +params.get('seed') >>> 0 : (Date.now() ^ 0x5bd1e995) >>> 0);
const vehicles = [];
const effects = new Effects(scene);
const player = new Player(scene);
const traffic = new Traffic(scene, rng, vehicles);
const peds = new Peds(scene, rng);
const police = new Police(scene, rng, vehicles);
const jobs = new Jobs(scene, rng, city);
const hud = new Hud(city);
const telemetry = new Telemetry();
const SPAWN = new THREE.Vector3(22, 0, 9.4);

const SAVE_KEY = 'neon-outlaw.save.v1';
const save = Object.assign({ cash: 0, jobs: 0, bestStars: 0, arrests: 0, knockouts: 0, carsStolen: 0 }, safeParse(localStorage.getItem(SAVE_KEY)));
function safeParse(s) {
  try { return JSON.parse(s) || {}; } catch { return {}; }
}
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* blocked */ }
}

const PAINT = [0x2f6fd6, 0xc0392b, 0xdedede, 0x2d2d2d, 0x2e8b57, 0x8e44ad, 0xd35400, 0x00a8a8, 0xff4fd8];

// Objective arrow that floats above the player
const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.6, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4fd8 }));
arrow.visible = false;
scene.add(arrow);

const state = {
  mode: 'menu', started: false, car: null, camYaw: Math.PI, camPitch: 0.32, lastMouse: -99, time: 0, shake: 0,
  downTimer: 0, training: false, pedHits: 0, prompt: '', locked: false, atShop: false, houseClock: 0, smokeClock: 0, lastStars: 0, lifeStars: 0, lifeJobs: 0,
};
const camPos = new THREE.Vector3(0, 40, 60);
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const d2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// ---------- vehicles ----------
function addParked(spot, type, color) {
  const v = new Vehicle(scene, type, color);
  v.place(spot.x, spot.z, spot.heading);
  v.ai = 'parked';
  vehicles.push(v);
  return v;
}
function removeVehicle(v) {
  const k = vehicles.indexOf(v);
  if (k >= 0) vehicles.splice(k, 1);
  v.remove();
}
function housekeeping(focus) {
  for (let k = vehicles.length - 1; k >= 0; k--) {
    const v = vehicles[k];
    if (v === state.car || v.mission || v.ai === 'lane' || v.ai === 'police') continue;
    if (d2d(v.pos, focus) > 270) removeVehicle(v);
  }
  const parked = vehicles.filter((v) => v.ai === 'parked' && d2d(v.pos, focus) < 200).length;
  if (parked < 9) {
    const spots = city.parkingSpots.filter((s) => {
      const d = d2d(s, focus);
      return d > 70 && d < 200 && vehicles.every((v) => d2d(v.pos, s) > 8);
    });
    if (spots.length) addParked(rng.pick(spots), rng.pick(['sedan', 'sedan', 'taxi', 'van', 'sports']));
  }
}
function sidePoint(v, sgn) {
  const f = v.forward(tmp2);
  const off = v.spec.wid / 2 + 0.9;
  return new THREE.Vector3(v.pos.x - f.z * sgn * off, 0, v.pos.z + f.x * sgn * off);
}
function nearestCar(maxD = 3.8) {
  let best = null, bd = maxD;
  for (const v of vehicles) {
    if (v.ai === 'wrecked') continue;
    const d = d2d(v.pos, player.pos);
    if (d < bd) { bd = d; best = v; }
  }
  return best;
}

function crime(points, type) {
  if (state.training) return; // RL training: pure driving task, no police
  const before = police.stars;
  police.crime(points);
  telemetry.event('crime', { type, stars: police.stars });
  if (police.stars > before) audio.sfx.star();
}

function tryEnterCar() {
  const v = nearestCar();
  if (!v) return;
  if (v.speed > 9) return hud.say('Too fast to jump in!', '#ff5c7a', 1.2);
  const prev = v.ai;
  const jacked = prev === 'lane' || prev === 'police';
  if (jacked) {
    peds.eject(sidePoint(v, -1), v.pos);
    const witnessed = prev === 'police' || police.copsNear(v.pos, 90) || rng.next() < 0.55;
    if (witnessed) crime(prev === 'police' ? 9 : 1.5, prev === 'police' ? 'steal_cop_car' : 'carjack');
    save.carsStolen++;
  }
  v.ai = 'player';
  v.siren = false;
  v.vel.multiplyScalar(0.2);
  v.lastHitByPlayer = true;
  state.car = v;
  player.group.visible = false;
  audio.sfx.door();
  telemetry.event('enter_car', { type: v.type, carjack: jacked });
}

function exitCar() {
  const v = state.car;
  if (!v) return;
  const p = sidePoint(v, -1);
  if (insideBuilding(tmp.set(p.x, 0.5, p.z), 0.3)) p.copy(sidePoint(v, 1));
  pushOut(p, 0.45);
  player.spawn(p.x, p.z, v.heading);
  if (v.ai !== 'wrecked') v.ai = 'parked';
  if (v.speed > 10) player.knock(tmp.copy(v.vel).multiplyScalar(0.5), 10);
  state.car = null;
  audio.setRadio(false);
  audio.sfx.door();
  telemetry.event('exit_car', { speed: Math.round(v.speed) });
}

// ---------- collisions ----------
function collideVehicles() {
  const car = state.car;
  for (let a = 0; a < vehicles.length; a++) {
    const A = vehicles[a];
    for (let b = a + 1; b < vehicles.length; b++) {
      const B = vehicles[b];
      let aK = A.ai === 'lane', bK = B.ai === 'lane';
      if (aK && bK) continue;
      const dx = B.pos.x - A.pos.x, dz = B.pos.z - A.pos.z;
      const rr = A.radius + B.radius;
      const dd = dx * dx + dz * dz;
      if (dd >= rr * rr || dd < 1e-6) continue;
      const d = Math.sqrt(dd), nx = dx / d, nz = dz / d;
      const vrel = (B.vel.x - A.vel.x) * nx + (B.vel.z - A.vel.z) * nz;
      const impact = Math.max(0, -vrel);
      if (aK && impact > 4) { traffic.stall(A); aK = false; }
      if (bK && impact > 4) { traffic.stall(B); bK = false; }
      const iA = aK ? 0 : 1 / A.spec.mass, iB = bK ? 0 : 1 / B.spec.mass;
      const sum = iA + iB;
      if (!sum) continue;
      const overlap = rr - d;
      A.pos.x -= (nx * overlap * iA) / sum;
      A.pos.z -= (nz * overlap * iA) / sum;
      B.pos.x += (nx * overlap * iB) / sum;
      B.pos.z += (nz * overlap * iB) / sum;
      if (vrel < 0) {
        const j = (-1.3 * vrel) / sum;
        A.vel.x -= nx * j * iA;
        A.vel.z -= nz * j * iA;
        B.vel.x += nx * j * iB;
        B.vel.z += nz * j * iB;
      }
      if (impact > 6) {
        const dmg = (impact - 6) * 2.2;
        A.damage(dmg / A.spec.mass);
        B.damage(dmg / B.spec.mass);
        if (A === car || B === car) {
          const other = A === car ? B : A;
          other.lastHitByPlayer = true;
          telemetry.event('crash', { into: other.ai === 'police' ? 'police car' : other.type, impact: Math.round(impact) });
          audio.sfx.crash(impact);
          state.shake = Math.min(1, state.shake + impact / 25);
          effects.sparks(tmp.addVectors(A.pos, B.pos).multiplyScalar(0.5), 8);
          if (other.ai === 'police' && impact > 8) crime(2, 'ram_cop');
          else if (impact > 14 && rng.next() < 0.3) crime(0.6, 'reckless');
        }
      }
    }
  }
}

function hitPlayerOnFoot() {
  for (const v of vehicles) {
    const dx = player.pos.x - v.pos.x, dz = player.pos.z - v.pos.z;
    const rr = v.radius + 0.45;
    const dd = dx * dx + dz * dz;
    if (dd >= rr * rr) continue;
    const sp = v.speed;
    if (sp > 6.5 && player.knocked <= 0) {
      player.knock(v.vel, sp * 1.6);
      audio.sfx.thud();
      state.shake = 0.5;
      telemetry.event('hit_by_car', { by: v.ai, speed: Math.round(sp) });
    } else {
      const d = Math.sqrt(dd) || 1;
      player.pos.x = v.pos.x + (dx / d) * rr;
      player.pos.z = v.pos.z + (dz / d) * rr;
    }
  }
}

function onPedHit(p, v) {
  if (v === state.car) {
    state.pedHits++;
    crime(1.2, 'hit_pedestrian');
    audio.sfx.thud();
  }
  peds.scare(p.pos, 14, 3);
}

function explode(v) {
  v.exploded = true;
  effects.explosion(v.pos);
  audio.sfx.boom();
  telemetry.event('explosion', { type: v.type });
  if (d2d(v.pos, state.car ? state.car.pos : player.pos) < 60) state.shake = 1;
  if (v.lastHitByPlayer || v === state.car) crime(3, 'explosion');
  peds.scare(v.pos, 30, 5);
  for (const p of peds.list) {
    const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z, d = Math.hypot(dx, dz);
    if (d < 7 && p.state !== 'knocked') peds.knock(p, { vel: new THREE.Vector3((dx / (d || 1)) * 12, 0, (dz / (d || 1)) * 12), speed: 15, pos: v.pos });
  }
  for (const o of vehicles) {
    if (o === v) continue;
    const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z, d = Math.hypot(dx, dz);
    if (d > 9) continue;
    if (o.ai === 'lane') traffic.stall(o);
    o.vel.x += (dx / (d || 1)) * 10;
    o.vel.z += (dz / (d || 1)) * 10;
    o.damage(45);
  }
  if (state.car === v) player.hurt(100);
  else if (!state.car) {
    const d = d2d(player.pos, v.pos);
    if (d < 8) player.knock(tmp.set((player.pos.x - v.pos.x) * 2, 0, (player.pos.z - v.pos.z) * 2), 75 * (1 - d / 8));
  }
}

function updateWrecks(dt, focus) {
  state.smokeClock -= dt;
  const emit = state.smokeClock <= 0;
  if (emit) state.smokeClock = 0.08;
  for (const v of vehicles) {
    if (v.ai === 'wrecked' && !v.exploded) {
      v.burn -= dt;
      if (emit) {
        effects.fire(v.pos);
        effects.smoke(v.pos, true);
      }
      if (v.burn <= 0) explode(v);
    } else if (emit && v.health < v.spec.hp * 0.35 && d2d(v.pos, focus) < 120 && Math.random() < 0.5) effects.smoke(v.pos, v.exploded);
  }
}

function paintShop() {
  const car = state.car;
  if (!car || car.ai === 'wrecked' || car.mission) return;
  const shop = city.sprayShops.find((s) => d2d(car.pos, s) < 6.5);
  if (!shop || car.speed > 12) {
    state.atShop = false;
    return;
  }
  if (state.atShop) return;
  state.atShop = true;
  if (police.copsNear(car.pos, 35)) return hud.say("Can't paint with cops watching!", '#ff5c7a');
  const stars = police.stars;
  if (!stars && car.health >= car.spec.hp) return hud.say('Looking sharp. Come back when you are hot or banged up.', '#2bdc58');
  const cost = stars ? 250 : 100;
  if (save.cash < cost) return hud.say(`A paint job costs $${cost}. Go earn some cash!`, '#ff5c7a');
  save.cash -= cost;
  persist();
  police.clear();
  car.repaint(rng.pick(PAINT.filter((c) => c !== car.color)));
  car.health = car.spec.hp;
  audio.sfx.cash();
  hud.say(stars ? `New paint, new plates. Heat cleared! -$${cost}` : `Fixed and repainted. -$${cost}`, '#2bdc58', 3);
  telemetry.event('respray', { cost, stars });
}

const jobCtx = (focus) => ({
  playerPos: focus,
  car: state.car,
  stars: police.stars,
  police,
  spawnMissionCar(spot) {
    const v = addParked(spot, 'sports', 0xffc400);
    v.mission = true;
    return v;
  },
  removeCar(v) {
    if (state.car === v) exitCar();
    removeVehicle(v);
  },
  say: (t, c, time) => hud.say(t, c, time),
  reward(amount, title) {
    save.cash += amount;
    save.jobs++;
    state.lifeJobs++;
    persist();
    audio.sfx.cash();
    hud.say(`${title} complete! +$${amount}`, '#2bdc58', 3.5);
  },
  event(type, data) {
    telemetry.event(type, data);
    if (type === 'checkpoint') audio.sfx.check();
    if (type === 'job_fail') audio.sfx.fail();
  },
});

// ---------- game flow ----------
function startGame() {
  audio.initAudio();
  if (!state.started) {
    state.started = true;
    player.spawn(SPAWN.x, SPAWN.z, Math.PI);
    addParked({ x: 22, z: 6.4, heading: -Math.PI / 2 }, 'sports', 0xff2d55);
    for (const s of city.parkingSpots.slice(0, 12)) if (d2d(s, SPAWN) > 12) addParked(s, rng.pick(['sedan', 'taxi', 'van', 'sedan']));
    traffic.populate(SPAWN);
    peds.populate(SPAWN);
    jobs.init(SPAWN);
    telemetry.start(SEED);
    hud.say('Steal a ride. Take a job (yellow markers). Don\'t get caught.', '#4fe3ff', 5);
  }
  state.mode = 'playing';
  show('hud');
  lock();
}

function down(kind) {
  state.mode = 'down';
  state.downTimer = 3.5;
  const loss = kind === 'ARRESTED' ? Math.max(100, Math.round(save.cash * 0.1)) : 150;
  const lost = Math.min(save.cash, loss);
  save.cash -= lost;
  if (kind === 'ARRESTED') save.arrests++;
  else save.knockouts++;
  persist();
  const focus = state.car ? state.car.pos : player.pos;
  if (jobs.active) jobs.fail(jobCtx(focus), kind === 'ARRESTED' ? 'you were arrested' : 'you were knocked out');
  audio.sfx.down();
  audio.setRadio(false);
  audio.setEngine(0, false);
  audio.setSiren(0);
  telemetry.event(kind === 'ARRESTED' ? 'arrested' : 'knocked_out', { lost });
  telemetry.finish(lifeSummary());
  ui.downTitle.textContent = kind;
  ui.downTitle.className = kind === 'ARRESTED' ? 'arrested' : 'ko';
  ui.downSub.textContent = lost ? `-$${lost}` : '';
  show('down');
}

function respawn() {
  police.reset();
  if (state.car) {
    if (state.car.ai !== 'wrecked') state.car.ai = 'parked';
    state.car = null;
  }
  const p = randomSidewalkPoint(rng, SPAWN, 0, 70);
  player.spawn(p.x, p.z);
  player.health = 100;
  player.group.visible = true;
  state.mode = 'playing';
  state.lifeStars = 0;
  state.lifeJobs = 0;
  show('hud');
  telemetry.start(SEED);
  hud.say('Back on the street.', '#4fe3ff');
}

function lifeSummary() {
  return { cash: save.cash, maxStars: state.lifeStars, jobs: state.lifeJobs, seconds: Math.round(state.time) };
}

// ---------- main update ----------
function update(dt) {
  state.time += dt;
  const inp = readInput();
  if (inp.camDX || inp.camDY) {
    state.camYaw -= inp.camDX * 0.0028;
    state.camPitch = THREE.MathUtils.clamp(state.camPitch + inp.camDY * 0.002, 0.05, 1.1);
    state.lastMouse = state.time;
  }
  if (inp.camKeys) {
    state.camYaw += inp.camKeys * 2.4 * dt;
    state.lastMouse = state.time;
  }
  if (inp.action) (state.car ? exitCar : tryEnterCar)();
  if (inp.radio && state.car) {
    audio.setRadio(!audio.radioOn);
    hud.say(audio.radioOn ? 'NEON FM: synthwave all night' : 'Radio off', '#8a7dff', 1.5);
  }

  const car = state.car;
  let speed;
  let prompt = '';
  if (car) {
    if (inp.horn) {
      audio.sfx.horn();
      peds.scare(car.pos, 12, 2);
    }
    const impact = car.drive(dt, { throttle: inp.throttle, steer: inp.steer, handbrake: inp.handbrake });
    if (impact > 5) {
      if (impact > 9) telemetry.event('crash', { into: 'wall', impact: Math.round(impact) });
      audio.sfx.crash(impact);
      state.shake = Math.min(1, state.shake + impact / 30);
      effects.sparks(car.pos, 6);
    }
    player.pos.copy(car.pos);
    speed = car.speed;
    if (car.ai === 'wrecked') prompt = 'Your car is on fire. Press F to get out!';
  } else {
    speed = player.update(dt, inp, state.camYaw);
    const near = nearestCar();
    if (near) prompt = near.ai === 'lane' || near.ai === 'police' ? `F: carjack the ${near.type === 'police' ? 'police car' : near.type}` : `F: get in the ${near.type}`;
  }
  const focus = car ? car.pos : player.pos;
  const focusVel = car ? car.vel : player.vel;

  traffic.update(dt, focus, car ? null : player.pos);
  for (const v of vehicles) {
    if (v === car || v.ai === 'lane' || v.ai === 'police') continue;
    if (v.speed > 0.05) v.drive(dt, { throttle: 0, steer: 0, handbrake: true });
  }
  const pres = state.training ? null : police.update(dt, { target: focus, targetVel: focusVel, playerSpeed: speed, onFoot: !car });
  if (pres === 'arrested') return down('ARRESTED');
  if (pres === 'evaded') {
    audio.sfx.evaded();
    hud.say('You lost the cops!', '#2bdc58');
    telemetry.event('evaded');
  }
  collideVehicles();
  if (!car) hitPlayerOnFoot();
  peds.update(dt, focus, vehicles, car, onPedHit);
  updateWrecks(dt, focus);
  const jobPrompt = state.training ? '' : jobs.update(dt, jobCtx(focus));
  paintShop();
  effects.update(dt);
  if (player.health <= 0) return down('KNOCKED OUT');

  state.houseClock -= dt;
  if (state.houseClock <= 0) {
    state.houseClock = 2;
    housekeeping(focus);
  }

  const stars = police.stars;
  if (stars > state.lifeStars) state.lifeStars = stars;
  if (stars > save.bestStars) save.bestStars = stars;
  state.prompt = jobPrompt || prompt;

  // objective arrow
  const target = jobs.target;
  arrow.visible = !!target;
  if (target) {
    arrow.position.set(focus.x, focus.y + (car ? 3.2 : 2.9), focus.z);
    arrow.lookAt(target.x, arrow.position.y, target.z);
  }

  audio.setEngine(car ? car.speed : 0, !!car);
  audio.setSiren(stars > 0 && police.nearest < 150 ? 1 - police.nearest / 150 : 0);
  telemetry.sample(dt, [
    +focus.x.toFixed(2), +focus.z.toFixed(2), +(car ? car.heading : player.heading).toFixed(3), +speed.toFixed(2),
    car ? 1 : 0, stars, inp.throttle, inp.steer, car ? (inp.handbrake ? 1 : 0) : (inp.sprint ? 1 : 0), save.cash,
  ]);

  hud.update(dt, {
    cash: save.cash, stars, copsNear: police.nearest < 70, time: state.time, health: player.health,
    carHealth: car ? car.health / car.spec.hp : null,
    job: jobs.active ? { title: jobs.active.title, objective: jobs.active.objective, timer: jobs.active.timer } : null,
    prompt: state.prompt, radio: audio.radioOn && !!car, evade: police.evade, evadeNeeded: police.evadeNeeded(), arrest: police.arrest,
    heading: state.camYaw, arrow: state.camYaw - (car ? car.heading : player.heading), px: focus.x, pz: focus.z,
    offers: jobs.active ? [] : jobs.offers.map((o) => o.pos), cops: police.cops.map((c) => c.v.pos), target,
  });
}

function updateCamera(dt) {
  const car = state.car;
  const focus = car ? car.pos : player.pos;
  const idle = state.time - state.lastMouse;
  if (car && idle > 1 && car.vel.dot(car.forward(tmp2)) > 2) state.camYaw = lerpAngle(state.camYaw, car.heading, 1 - Math.exp(-3 * dt));
  else if (!car && idle > 2.5 && player.speed > 1) state.camYaw = lerpAngle(state.camYaw, player.heading, 1 - Math.exp(-1.2 * dt));
  const dist = car ? 9.5 + car.speed * 0.05 : 5.2;
  const lookH = car ? 1.6 : 1.7;
  const pitch = car ? Math.max(0.18, state.camPitch * 0.75) : state.camPitch;
  const fx = -Math.sin(state.camYaw), fz = -Math.cos(state.camYaw);
  for (let back = dist; back > 2; back -= 0.75) {
    tmp.set(focus.x - fx * back * Math.cos(pitch), focus.y + lookH + back * Math.sin(pitch), focus.z - fz * back * Math.cos(pitch));
    if (!insideBuilding(tmp, 0.6)) break;
  }
  camPos.lerp(tmp, dt ? 1 - Math.exp(-(car ? 8 : 14) * dt) : 1);
  if (insideBuilding(camPos, 0.2)) camPos.copy(tmp);
  camera.position.copy(camPos);
  if (state.shake > 0) {
    camera.position.x += (Math.random() - 0.5) * state.shake * 0.6;
    camera.position.y += (Math.random() - 0.5) * state.shake * 0.6;
    state.shake = Math.max(0, state.shake - dt * 2.5);
  }
  camera.lookAt(focus.x + fx * 2, focus.y + lookH, focus.z + fz * 2);
  const fov = 62 + (car ? Math.min(14, car.speed * 0.25) : 0);
  if (Math.abs(camera.fov - fov) > 0.1) {
    camera.fov += (fov - camera.fov) * Math.min(1, 4 * dt);
    camera.updateProjectionMatrix();
  }
  city.sun.position.set(focus.x + 60, 120, focus.z + 30);
  city.sun.target.position.copy(focus);
}

// ---------- UI ----------
const $ = (id) => document.getElementById(id);
const ui = {
  menu: $('menu'), hud: $('hud'), paused: $('paused'), down: $('down'),
  downTitle: $('down-title'), downSub: $('down-sub'), stats: $('menu-stats'), runCount: $('run-count'),
  muteBtns: document.querySelectorAll('.mute'), play: $('play'),
};
function show(which) {
  for (const n of ['menu', 'hud', 'paused', 'down']) ui[n].classList.toggle('hidden', n !== which && !(n === 'hud' && (which === 'paused' || which === 'down')));
  if (which === 'menu' || which === 'paused') refreshStats();
}
function refreshStats() {
  ui.stats.innerHTML = save.jobs || save.cash || save.carsStolen
    ? `<span><b>$${save.cash.toLocaleString('en-US')}</b> cash</span><span><b>${save.jobs}</b> jobs</span><span><b>${save.carsStolen}</b> cars stolen</span><span><b>${save.bestStars}★</b> best heat</span>`
    : '';
  const n = loadRuns().length;
  ui.runCount.textContent = n ? `${n} session${n === 1 ? '' : 's'} of play data saved on this device` : 'No play data recorded yet';
  ui.play.textContent = state.started ? 'Resume' : 'Play';
}
function lock() {
  if (document.pointerLockElement === canvas || !canvas.requestPointerLock) return;
  try {
    const r = canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  } catch { /* not allowed here */ }
}
function pause() {
  if (state.mode !== 'playing') return;
  state.mode = 'paused';
  audio.setEngine(0, false);
  audio.setSiren(0);
  audio.setRadio(false);
  show('paused');
}
function resume() {
  if (state.mode !== 'paused') return;
  state.mode = 'playing';
  show('hud');
  clock.getDelta();
  lock();
}
function toggleMute() {
  audio.setMuted(!audio.muted);
  ui.muteBtns.forEach((b) => (b.textContent = audio.muted ? 'Sound: off' : 'Sound: on'));
}

initInput(canvas, {
  onKey(code) {
    if (code === 'KeyP' || code === 'Escape') state.mode === 'paused' ? resume() : pause();
    if (code === 'KeyM') toggleMute();
    if (code === 'Enter' && state.mode === 'menu') startGame();
  },
  onLockChange(locked) {
    if (state.locked && !locked && state.mode === 'playing') pause();
    state.locked = locked;
  },
});
canvas.addEventListener('click', () => state.mode === 'playing' && lock());
ui.play.addEventListener('click', startGame);
$('resume').addEventListener('click', resume);
$('to-menu').addEventListener('click', () => { state.mode = 'menu'; show('menu'); });
document.querySelectorAll('.export').forEach((b) => b.addEventListener('click', () => {
  if (telemetry.run) { telemetry.finish(lifeSummary()); telemetry.start(SEED); }
  exportRuns();
  refreshStats();
}));
ui.muteBtns.forEach((b) => b.addEventListener('click', toggleMute));
window.addEventListener('pagehide', () => {
  persist();
  if (telemetry.run) telemetry.finish(lifeSummary());
});
if ('ontouchstart' in window) $('touch-note').classList.remove('hidden');
show('menu');

// ---------- loop ----------
const clock = new THREE.Clock();
function step(dt) {
  if (state.mode === 'playing') {
    update(dt);
    if (state.mode === 'playing') updateCamera(dt);
  } else if (state.mode === 'down') {
    state.downTimer -= dt;
    effects.update(dt);
    if (state.downTimer <= 0) respawn();
  } else if (state.mode === 'menu') {
    const t = clock.elapsedTime;
    camera.position.set(Math.sin(t * 0.06) * 190, 85, Math.cos(t * 0.06) * 190);
    camera.lookAt(0, 0, 0);
    city.sun.position.set(60, 120, 30);
    city.sun.target.position.set(0, 0, 0);
  }
}
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 20);
  // When an AI agent drives, it owns the clock: the game only advances inside agent steps,
  // so every simulated tick is recorded and nothing moves while the agent is thinking.
  if (!agentInput.active) {
    step(dt);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Hook for automated playtests: inspect state and step the simulation
// without requestAnimationFrame (which pauses in hidden tabs).
window.__game = {
  state, player, vehicles, police, jobs, traffic, peds, save, setKey, city,
  enter: tryEnterCar, exit: exitCar,
  tick(seconds, dt = 1 / 60) {
    for (let t = 0; t < seconds; t += dt) step(dt);
    renderer.render(scene, camera);
  },
};

// AI-agent API used by agent/run.mjs (see agent/README.md)
window.__agent = createAgent({
  state, player, vehicles, police, jobs, city, peds, telemetry, renderer, scene, camera, canvas, input: agentInput,
  step, startGame, save,
});

// Reinforcement-learning environment used by agent/rl/*.mjs (see agent/rl/README.md)
window.__rl = createRl({
  state, player, vehicles, police, city, peds, renderer, scene, camera, canvas, input: agentInput,
  step, startGame, addParked, removeVehicle,
});
