import * as THREE from 'three';
import { N, LANE, nodeCoord, nearestNode, inGrid, randomSidewalkPoint } from './city.js';
import { JOB_INFO } from './missions.js';
import { lerpAngle } from './player.js';
import { makeRng } from './rng.js';

// ---------------------------------------------------------------------------
// AI-agent interface.
// A language model picks one high-level ACTION every few seconds from a
// compact observation. A low-level autopilot turns that action into the same
// inputs a human would press (throttle/steer/handbrake, WASD/sprint/jump, F,
// horn, radio). A persona "style" shapes the autopilot: top speed, caution,
// lane discipline, steering jitter, reaction delay. That is how a 5-year-old
// and a careful adult drive differently even with the same plan.
// ---------------------------------------------------------------------------

export const ACTIONS = {
  go_to_job: 'Go to an available job marker (target_id = job id). Gets a car first if the job needs one.',
  follow_objective: 'Work on the active job objective (pink marker).',
  get_in_nearest_car: 'Walk to a car and get in (target_id = car id, or null for nearest). Carjacks if someone is driving.',
  get_out_of_car: 'Stop and get out of the car.',
  drive_around: 'Cruise around the city.',
  drive_fast: 'Floor it somewhere far away.',
  flee_police: 'Drive or run away from the police.',
  go_to_paint_shop: 'Go to the paint shop (clears wanted stars for $250 if no cops are close).',
  chase_police_car: 'Chase the nearest police car.',
  do_donuts: 'Spin the car in circles with the handbrake.',
  honk_horn: 'Honk the horn while rolling slowly.',
  toggle_radio: 'Turn the car radio on or off.',
  explore_on_foot: 'Get out (if driving) and walk somewhere nearby to look around.',
  look_around: 'Stop and look around (camera turns).',
  wait: 'Do nothing for a moment.',
};

const DEFAULT_STYLE = { speed: 0.75, caution: 0.5, lane: 0.6, jitter: 0.08, delay: 4, jumpRate: 0, hornRate: 0 };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const d2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const bearing = (from, to) => Math.atan2(-(to.x - from.x), -(to.z - from.z));

function dirWord(rel) {
  const a = Math.abs(rel);
  const side = rel > 0 ? 'left' : 'right';
  if (a < 0.35) return 'ahead';
  if (a < 1.15) return `ahead-${side}`;
  if (a < 2.0) return side;
  if (a < 2.8) return `behind-${side}`;
  return 'behind';
}

const EVENT_TEXT = {
  crime: (e) => `crime: ${String(e.type).replace(/_/g, ' ')} (wanted stars now ${e.stars})`,
  enter_car: (e) => `got into a ${e.type}${e.carjack ? ' (carjacked it!)' : ''}`,
  exit_car: () => 'got out of the car',
  job_start: (e) => `started job: ${JOB_INFO[e.type]?.title || e.type}`,
  job_done: (e) => `JOB COMPLETE: ${JOB_INFO[e.type]?.title || e.type}, earned $${e.pay}`,
  job_fail: (e) => `job failed: ${e.reason}`,
  checkpoint: (e) => `race checkpoint ${e.idx} reached`,
  evaded: () => 'lost the police, wanted stars cleared',
  arrested: (e) => `ARRESTED by police, lost $${e.lost}`,
  knocked_out: (e) => `KNOCKED OUT, lost $${e.lost}`,
  explosion: (e) => `a ${e.type} exploded`,
  respray: (e) => `paint shop: new paint for $${e.cost}`,
  hit_by_car: (e) => `got hit by a ${e.by === 'police' ? 'police car' : 'car'}`,
  crash: (e) => `crashed into a ${e.into}`,
};

export function createAgent(g) {
  const { state, player, vehicles, police, jobs, city, peds, telemetry, renderer, scene, camera, canvas, input } = g;
  let rng = makeRng(12345);
  const ids = new WeakMap();
  let nextId = 1;
  const idOf = (v) => {
    if (!ids.has(v)) ids.set(v, nextId++);
    return ids.get(v);
  };
  const byId = (id) => vehicles.find((v) => ids.get(v) === id);
  let eventCursor = 0;
  let gameTime = 0;
  let intent = null;
  let style = { ...DEFAULT_STYLE };
  const queue = [];
  const ctl = { noise: 0, stuck: 0, reverse: 0, route: [], routeClock: 0, routeKey: '', dest: null, pressedAction: 0 };

  const focus = () => (state.car ? state.car.pos : player.pos);
  const facing = () => (state.car ? state.car.heading : player.heading);
  const rel = (p) => {
    const f = focus();
    return { dist_m: Math.round(d2d(f, p)), dir: dirWord(wrap(bearing(f, p) - facing())) };
  };

  function newEvents() {
    const evs = telemetry.all;
    const out = evs.slice(eventCursor);
    eventCursor = evs.length;
    return out;
  }

  // ---------------- observation ----------------
  function observe() {
    const car = state.car;
    const f = focus();
    const speed = car ? car.speed : player.speed;
    const obs = {
      status: state.mode === 'down' ? 'arrested or knocked out, respawning' : 'playing',
      you: {
        on_foot: !car, health: Math.round(player.health), cash: g.save.cash,
        wanted_stars: police.stars, speed_kmh: Math.round(speed * 3.6),
      },
      car: car ? { type: car.type, damage_pct: Math.round(100 - (car.health / car.spec.hp) * 100), on_fire: car.ai === 'wrecked' } : null,
      nearby_cars: vehicles
        .filter((v) => v !== car && v.ai !== 'wrecked' && d2d(v.pos, f) < 45)
        .sort((a, b) => d2d(a.pos, f) - d2d(b.pos, f))
        .slice(0, 4)
        .map((v) => ({ id: idOf(v), type: v.type, ...rel(v.pos), has_driver: v.ai === 'lane' || v.ai === 'police', moving: v.speed > 1 })),
      police_cars: police.cops.filter((c) => !c.leaving).sort((a, b) => d2d(a.v.pos, f) - d2d(b.v.pos, f)).slice(0, 3).map((c) => rel(c.v.pos)),
      people_nearby: peds.list.filter((p) => d2d(p.pos, f) < 18).length,
      jobs_available: jobs.active ? [] : jobs.offers.map((o, i) => ({ id: i, name: JOB_INFO[o.type].title, needs_car: JOB_INFO[o.type].needCar, ...rel(o.pos) })),
      active_job: jobs.active
        ? { name: jobs.active.title, objective: jobs.active.objective, time_left_s: Math.round(jobs.active.timer), target: jobs.target ? rel(jobs.target) : null }
        : null,
      paint_shop: rel(city.sprayShops.slice().sort((a, b) => d2d(a, f) - d2d(b, f))[0]),
      recent_events: newEvents().map((e) => (EVENT_TEXT[e.event] ? EVENT_TEXT[e.event](e) : e.event)).slice(-6),
    };
    return obs;
  }

  // ---------------- navigation ----------------
  function computeRoute(from, to) {
    const si = nearestNode(from.x), sj = nearestNode(from.z);
    const ti = nearestNode(to.x), tj = nearestNode(to.z);
    const pts = [];
    let i = si, j = sj;
    pts.push(new THREE.Vector3(nodeCoord(i), 0, nodeCoord(j)));
    const xFirst = Math.abs(to.x - from.x) > Math.abs(to.z - from.z);
    const stepI = () => { while (i !== ti) { i += Math.sign(ti - i); pts.push(new THREE.Vector3(nodeCoord(i), 0, nodeCoord(j))); } };
    const stepJ = () => { while (j !== tj) { j += Math.sign(tj - j); pts.push(new THREE.Vector3(nodeCoord(i), 0, nodeCoord(j))); } };
    if (xFirst) { stepI(); stepJ(); } else { stepJ(); stepI(); }
    pts.push(new THREE.Vector3(to.x, 0, to.z));
    // already on the road between the first two points? skip the first one
    const onSeg = (p, a, b) => p.x >= Math.min(a.x, b.x) - 9 && p.x <= Math.max(a.x, b.x) + 9 && p.z >= Math.min(a.z, b.z) - 9 && p.z <= Math.max(a.z, b.z) + 9;
    // on foot, also skip a first corner that is behind us (walls just slide you along)
    const ahead = () => !state.car && d2d(from, pts[1]) < d2d(pts[0], pts[1]);
    while (pts.length > 2 && (onSeg(from, pts[0], pts[1]) || ahead())) pts.shift();
    return pts;
  }

  function routeTarget(to) {
    ctl.routeClock -= 1;
    const key = `${Math.round(to.x / 8)},${Math.round(to.z / 8)}`;
    if (!ctl.route.length || ctl.routeClock <= 0 || key !== ctl.routeKey) {
      ctl.route = computeRoute(focus(), to);
      ctl.routeClock = 600; // replanning often makes you turn back and forth
      ctl.routeKey = key;
    }
    const f = focus();
    const reach = state.car ? Math.max(9, state.car.speed * 0.75) : 4.5; // turn in earlier when fast
    // advance when close to a waypoint, or when already past it (stops orbiting a corner)
    const passed = () => {
      const a = ctl.route[0], b = ctl.route[1];
      return (b.x - a.x) * (f.x - a.x) + (b.z - a.z) * (f.z - a.z) > 0 && d2d(f, a) < 12;
    };
    while (ctl.route.length > 1 && (d2d(f, ctl.route[0]) < reach || passed())) ctl.route.shift();
    // close and in the open: go straight for it
    if (d2d(f, to) < (state.car ? 26 : 14) && ctl.route.length <= 2) return { aim: to, next: null, final: true };
    return { aim: ctl.route[0], next: ctl.route[1] || null, final: ctl.route.length === 1 };
  }

  function blockedAhead(range) {
    const car = state.car;
    const f = car.pos;
    const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
    const check = (x, z) => {
      const dx = x - f.x, dz = z - f.z;
      const along = dx * fx + dz * fz;
      return along > 0 && along < range && Math.abs(dx * fz - dz * fx) < 2.8;
    };
    return vehicles.some((v) => v !== car && check(v.pos.x, v.pos.z)) || peds.list.some((p) => p.state !== 'knocked' && check(p.pos.x, p.pos.z));
  }

  const out = { throttle: 0, steer: 0, handbrake: false, moveX: 0, moveZ: 0, sprint: false };

  function driveTo(to, speedMul = 1) {
    const car = state.car;
    const { aim, next, final } = routeTarget(to);
    // keep to the right-hand lane when following a road
    const p = aim.clone();
    if (!final && style.lane > 0) {
      const dx = aim.x - car.pos.x, dz = aim.z - car.pos.z, l = Math.hypot(dx, dz) || 1;
      p.x += (-dz / l) * LANE * style.lane;
      p.z += (dx / l) * LANE * style.lane;
    }
    const diff = wrap(bearing(car.pos, p) - car.heading);
    ctl.noise += (rng.next() - 0.5) * style.jitter * 0.6 - ctl.noise * 0.04;
    let steer = THREE.MathUtils.clamp(-diff * 2.4 + ctl.noise, -1, 1);
    // persona speed maps to an absolute target (m/s), capped by what the car can do
    let target = Math.min(car.spec.max, Math.pow(style.speed, 1.3) * 38 * speedMul);
    // brake early enough to make the next corner: v^2 = v_corner^2 + 2*a*d
    const decel = car.spec.brake * 0.4;
    const vCorner = 8 + 8 * (1 - style.caution);
    const distAim = d2d(car.pos, aim);
    if (next) {
      const turn = Math.abs(wrap(bearing(aim, next) - bearing(car.pos, aim)));
      if (turn > 0.5) target = Math.min(target, Math.sqrt(vCorner * vCorner + 2 * decel * Math.max(0, distAim - 4)));
    }
    // still turning? don't speed up until lined up with the road
    target = Math.min(target, vCorner + 30 * Math.max(0, 1 - Math.abs(diff) / 0.5));
    if (final) target = Math.min(target, Math.sqrt(36 + 2 * decel * Math.max(0, d2d(car.pos, to) - 4)));
    const sp0 = Math.max(0, car.vel.dot(car.forward()));
    if (style.caution > 0 && blockedAhead(8 + sp0 * (0.4 + 0.8 * style.caution))) target = Math.min(target, sp0 * (1 - style.caution) + 4);
    const sp = car.vel.dot(car.forward());
    let throttle = sp < target - 1 ? 1 : sp > target + 2 ? -0.6 : 0.25;
    let handbrake = false;
    if (ctl.reverse > 0) {
      ctl.reverse -= 1;
      throttle = -1;
      steer = -steer;
    } else {
      ctl.stuck = car.speed < 1.5 && throttle > 0 ? ctl.stuck + 1 : 0;
      if (ctl.stuck > 80) { ctl.reverse = 60; ctl.stuck = 0; }
    }
    if (style.caution < 0.2 && Math.abs(diff) > 0.9 && sp > 18) handbrake = true; // reckless drivers drift corners
    Object.assign(out, { throttle, steer, handbrake });
    return d2d(car.pos, to) < 6;
  }

  function walkTo(to) {
    const { aim } = routeTarget(to);
    const desired = bearing(player.pos, aim);
    state.camYaw = lerpAngle(state.camYaw, desired, 0.15);
    state.lastMouse = state.time;
    ctl.noise += (rng.next() - 0.5) * style.jitter * 0.4 - ctl.noise * 0.05;
    Object.assign(out, { moveZ: 1, moveX: THREE.MathUtils.clamp(ctl.noise, -0.5, 0.5), sprint: style.speed > 0.6 });
    // walking into a wall? sidestep and hop for a moment
    ctl.walkClock = (ctl.walkClock || 0) + 1;
    if (ctl.walkClock >= 60) {
      if (ctl.walkFrom && d2d(player.pos, ctl.walkFrom) < 1.5) { ctl.sidestep = 45; ctl.sideDir = rng.next() < 0.5 ? -1 : 1; input.jump = true; ctl.routeClock = 0; }
      ctl.walkFrom = player.pos.clone();
      ctl.walkClock = 0;
    }
    if (ctl.sidestep > 0) { ctl.sidestep--; out.moveX = ctl.sideDir; out.moveZ = 0.3; }
    if (style.jumpRate && rng.next() < style.jumpRate / 60) input.jump = true;
    return d2d(player.pos, to) < 1.6;
  }

  const moveTo = (to, speedMul) => (state.car ? driveTo(to, speedMul) : walkTo(to));

  function stopCar() {
    const car = state.car;
    out.throttle = car.vel.dot(car.forward()) > 1 ? -1 : 0;
    out.steer = 0;
    return car.speed < 3;
  }

  function pressAction() {
    if (ctl.pressedAction > 0) return;
    input.action = true;
    ctl.pressedAction = 30; // don't spam F
  }

  function getCar(targetId) {
    if (state.car) return true;
    let v = targetId != null ? byId(targetId) : null;
    if (!v || v.ai === 'wrecked') {
      let bd = Infinity;
      for (const o of vehicles) {
        if (o.ai === 'wrecked') continue;
        const d = d2d(o.pos, player.pos) + (o.ai === 'lane' ? 25 : 0) + (o.ai === 'police' ? 40 : 0);
        if (d < bd) { bd = d; v = o; }
      }
    }
    if (!v) return false;
    if (d2d(player.pos, v.pos) < 3.3) pressAction();
    else walkTo(v.pos);
    return false;
  }

  function wanderDest(far) {
    for (let k = 0; k < 20; k++) {
      const p = new THREE.Vector3(nodeCoord(rng.int(0, N)), 0, nodeCoord(rng.int(0, N)));
      const d = d2d(p, focus());
      if (d > (far ? 180 : 70) && d < (far ? 400 : 200)) return p;
    }
    return new THREE.Vector3(0, 0, 0);
  }

  function fleeDest() {
    let best = null, bs = -1;
    const f = focus();
    const fi = nearestNode(f.x), fj = nearestNode(f.z);
    for (let i = fi - 3; i <= fi + 3; i++) {
      for (let j = fj - 3; j <= fj + 3; j++) {
        if (!inGrid(i, j)) continue;
        const p = new THREE.Vector3(nodeCoord(i), 0, nodeCoord(j));
        const near = police.cops.reduce((m, c) => Math.min(m, d2d(c.v.pos, p)), 999);
        const score = near - d2d(p, f) * 0.3;
        if (score > bs) { bs = score; best = p; }
      }
    }
    return best || wanderDest(true);
  }

  // ---------------- per-frame controller ----------------
  function control(t) {
    Object.assign(out, { throttle: 0, steer: 0, handbrake: false, moveX: 0, moveZ: 0, sprint: false });
    if (ctl.pressedAction > 0) ctl.pressedAction--;
    const a = intent.action;
    const car = state.car;
    const result = (r) => { if (!intent.result) intent.result = r; };

    if (a === 'go_to_job') {
      if (jobs.active) { result('job already active'); return followObjective(result); }
      const o = jobs.offers[intent.targetId] || jobs.offers.slice().sort((p, q) => d2d(p.pos, focus()) - d2d(q.pos, focus()))[0];
      if (!o) return result('no jobs available');
      if (JOB_INFO[o.type].needCar && !car) return getCar(null);
      moveTo(o.pos);
    } else if (a === 'follow_objective') {
      followObjective(result);
    } else if (a === 'get_in_nearest_car') {
      if (car) return result(intent.startCar ? 'already in a car' : 'got into the car');
      getCar(intent.targetId);
    } else if (a === 'get_out_of_car') {
      if (!car) return result(intent.startCar ? 'got out of the car' : 'already on foot');
      if (stopCar()) pressAction();
    } else if (a === 'drive_around' || a === 'drive_fast') {
      if (!car) return getCar(null);
      if (!ctl.dest || d2d(focus(), ctl.dest) < 12) ctl.dest = wanderDest(a === 'drive_fast');
      const saved = style;
      if (a === 'drive_fast') style = { ...style, speed: 1, caution: Math.min(style.caution, 0.15) };
      driveTo(ctl.dest);
      style = saved;
    } else if (a === 'flee_police') {
      if (!police.cops.length && !police.stars) result('no police around');
      if (!ctl.dest || t % 3 < 1 / 60 || d2d(focus(), ctl.dest) < 12) ctl.dest = fleeDest();
      moveTo(ctl.dest, 1.2);
      if (!car) out.sprint = true;
    } else if (a === 'go_to_paint_shop') {
      if (!car) return getCar(null);
      const s = city.sprayShops.slice().sort((p, q) => d2d(p, focus()) - d2d(q, focus()))[0];
      if (driveTo(s)) stopCar();
    } else if (a === 'chase_police_car') {
      const c = police.cops.slice().sort((p, q) => d2d(p.v.pos, focus()) - d2d(q.v.pos, focus()))[0];
      if (!c) { result('no police car to chase'); intent.action = 'drive_around'; return; }
      if (!car) return getCar(null);
      driveTo(c.v.pos, 1.1);
    } else if (a === 'do_donuts') {
      if (!car) return getCar(null);
      Object.assign(out, { throttle: 1, steer: 1, handbrake: Math.floor(t * 2) % 2 === 0 });
    } else if (a === 'honk_horn') {
      if (car) {
        if (Math.floor(t / 0.7) !== Math.floor((t - 1 / 60) / 0.7)) input.horn = true;
        if (!ctl.dest || d2d(focus(), ctl.dest) < 12) ctl.dest = wanderDest(false);
        driveTo(ctl.dest, 0.4);
      } else result('no horn on foot');
    } else if (a === 'toggle_radio') {
      if (!car) return result('no radio on foot');
      if (!intent.didRadio) { input.radio = true; intent.didRadio = true; }
      if (!ctl.dest || d2d(focus(), ctl.dest) < 12) ctl.dest = wanderDest(false);
      driveTo(ctl.dest, 0.6);
    } else if (a === 'explore_on_foot') {
      if (car) { if (stopCar()) pressAction(); return; }
      if (!intent.dest) intent.dest = randomSidewalkPoint(rng, player.pos, 15, 60);
      if (walkTo(intent.dest)) intent.dest = randomSidewalkPoint(rng, player.pos, 15, 60);
    } else if (a === 'look_around') {
      if (car) stopCar();
      state.camYaw += 0.025;
      state.lastMouse = state.time;
    } else if (a === 'wait') {
      if (car) stopCar();
    }
  }

  function followObjective(result) {
    const a = jobs.active;
    if (!a) {
      result('no active job');
      const o = jobs.offers.slice().sort((p, q) => d2d(p.pos, focus()) - d2d(q.pos, focus()))[0];
      if (o) {
        if (JOB_INFO[o.type].needCar && !state.car) return getCar(null);
        moveTo(o.pos);
      }
      return;
    }
    if (a.type === 'boost' && a.stage === 'steal' || (a.type === 'boost' && state.car !== a.car)) {
      if (state.car && state.car !== a.car) {
        if (d2d(state.car.pos, a.car.pos) < 9) { if (stopCar()) pressAction(); return; }
        return driveTo(a.car.pos);
      }
      if (!state.car) {
        if (d2d(player.pos, a.car.pos) < 3.3) return pressAction();
        return walkTo(a.car.pos);
      }
    }
    if (JOB_INFO[a.type].needCar && !state.car) return getCar(null);
    if (a.target) moveTo(a.target);
  }

  // ---------------- public API ----------------
  return {
    actions: Object.keys(ACTIONS),
    actionHelp: ACTIONS,

    /** opts: { spawn: 'default' | 'random', cash, seed } — varies the starting situation between runs */
    start(opts = {}) {
      g.startGame();
      if (opts.seed != null) rng = makeRng(opts.seed ^ 0x9e3779b9);
      if (opts.cash != null) g.save.cash = opts.cash;
      if (opts.spawn === 'random') {
        const r = makeRng(opts.seed ?? 1);
        const p = randomSidewalkPoint(r, player.pos, 40, 300);
        player.spawn(p.x, p.z, r.next() * Math.PI * 2);
        state.camYaw = player.heading;
      }
      input.active = true;
      eventCursor = 0;
      gameTime = 0;
      return observe();
    },

    observe,

    /**
     * Run one decision: `action` for `seconds` of game time.
     * opts: { fps (frames per second to capture, 0 = none), traceHz, jpegQuality }
     */
    act(action, targetId = null, styleIn = {}, seconds = 3, opts = {}) {
      const { fps = 2, traceHz = 10, jpegQuality = 0.72 } = opts;
      style = { ...DEFAULT_STYLE, ...styleIn };
      if (!ACTIONS[action]) action = 'wait';
      if (!intent || intent.action !== action || intent.targetId !== targetId) {
        intent = { action, targetId, result: null };
        ctl.dest = null;
        ctl.route = [];
      } else intent.result = null;
      intent.startCar = !!state.car;
      input.active = true;
      const DT = 1 / 60;
      const frames = [];
      const trace = [];
      let traceClock = 0, frameClock = 0;
      const delay = Math.max(0, Math.round(style.delay));
      for (let t = 0; t < seconds - 1e-6; t += DT) {
        if (state.mode === 'playing') control(t);
        else Object.assign(out, { throttle: 0, steer: 0, handbrake: false, moveX: 0, moveZ: 0, sprint: false });
        // reaction delay: humans (and kids) respond late
        queue.push({ ...out });
        while (queue.length > delay + 1) queue.shift();
        Object.assign(input, queue[0]);
        if (style.hornRate && state.car && rng.next() < style.hornRate / 60) input.horn = true;
        const applied = { ...queue[0], action: input.action, horn: input.horn, jump: input.jump, radio: input.radio };
        g.step(DT);
        gameTime += DT;
        traceClock += DT;
        frameClock += DT;
        let frameIdx = null;
        if (fps && frameClock >= 1 / fps - 1e-6) {
          frameClock = 0;
          renderer.render(scene, camera);
          frames.push(canvas.toDataURL('image/jpeg', jpegQuality));
          frameIdx = frames.length - 1;
        }
        if (traceClock >= 1 / traceHz - 1e-6 || frameIdx !== null) {
          traceClock = 0;
          const car = state.car, f = focus();
          trace.push({
            t: +gameTime.toFixed(3), x: +f.x.toFixed(2), z: +f.z.toFixed(2), heading: +facing().toFixed(3),
            speed: +(car ? car.speed : player.speed).toFixed(2), in_car: car ? 1 : 0, car_type: car ? car.type : null,
            stars: police.stars, cash: g.save.cash, health: Math.round(player.health), mode: state.mode,
            in: { throttle: +applied.throttle.toFixed(2), steer: +applied.steer.toFixed(2), handbrake: applied.handbrake ? 1 : 0,
              move_x: +applied.moveX.toFixed(2), move_z: applied.moveZ, sprint: applied.sprint ? 1 : 0,
              action: applied.action ? 1 : 0, horn: applied.horn ? 1 : 0, jump: applied.jump ? 1 : 0, radio: applied.radio ? 1 : 0 },
            cam_yaw: +state.camYaw.toFixed(3), frame: frameIdx,
          });
        }
      }
      renderer.render(scene, camera);
      return { frames, trace, result: intent.result || 'ok', gameTime: +gameTime.toFixed(2) };
    },

    debug() {
      return { route: ctl.route.map((p) => [Math.round(p.x), Math.round(p.z)]), dest: ctl.dest && [Math.round(ctl.dest.x), Math.round(ctl.dest.z)], intent: intent && intent.action };
    },

    stats() {
      return { cash: g.save.cash, jobs: g.save.jobs, carsStolen: g.save.carsStolen, arrests: g.save.arrests, knockouts: g.save.knockouts, bestStars: g.save.bestStars };
    },
  };
}
