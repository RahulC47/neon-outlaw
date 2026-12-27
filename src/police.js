import * as THREE from 'three';
import { N, DIRS, nodeCoord, nearestNode, inGrid, lanePoint } from './city.js';
import { Vehicle } from './vehicle.js';

// Heat (wanted level): crimes add points, points map to 0-5 stars.
// Police cars navigate the road grid toward the player, then chase directly.
const THRESHOLDS = [1, 4, 9, 16, 26];
const COPS_FOR_STARS = [0, 1, 2, 3, 5, 7];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Police {
  constructor(scene, rng, vehicles) {
    this.scene = scene;
    this.rng = rng;
    this.vehicles = vehicles;
    this.points = 0;
    this.cops = [];
    this.evade = 0;
    this.arrest = 0;
    this.spawnClock = 0;
    this.nearest = Infinity;
  }

  get stars() {
    let s = 0;
    for (const t of THRESHOLDS) if (this.points >= t) s++;
    return s;
  }

  crime(points, minStars = 0) {
    this.points = Math.min(40, this.points + points);
    if (minStars) this.points = Math.max(this.points, THRESHOLDS[minStars - 1]);
    this.evade = 0;
  }

  /** Clear heat; cops break off and drive away. */
  clear() {
    this.points = 0;
    this.evade = 0;
    this.arrest = 0;
    for (const c of this.cops) {
      c.leaving = true;
      c.v.siren = false;
    }
  }

  /** Remove every cop immediately (respawn after arrest / knockout). */
  reset() {
    this.clear();
    for (const c of this.cops) this.despawn(c);
    this.cops = [];
  }

  despawn(c) {
    const k = this.vehicles.indexOf(c.v);
    if (k >= 0) this.vehicles.splice(k, 1);
    c.v.remove();
  }

  copsNear(p, r) {
    return this.cops.some((c) => !c.leaving && c.v.pos.distanceTo(p) < r);
  }

  spawn(target) {
    for (let tries = 0; tries < 30; tries++) {
      const i = this.rng.int(0, N), j = this.rng.int(0, N);
      const x = nodeCoord(i), z = nodeCoord(j);
      const d = Math.hypot(x - target.x, z - target.z);
      if (d < 100 || d > 190) continue;
      const dirs = [0, 1, 2, 3].filter((k) => inGrid(i + DIRS[k][0], j + DIRS[k][1]));
      dirs.sort((a, b) => {
        const da = Math.hypot(x + DIRS[a][0] * 64 - target.x, z + DIRS[a][1] * 64 - target.z);
        const db = Math.hypot(x + DIRS[b][0] * 64 - target.x, z + DIRS[b][1] * 64 - target.z);
        return da - db;
      });
      const dir = dirs[0];
      const p = lanePoint(i, j, dir, 9);
      if (this.vehicles.some((o) => o.pos.distanceTo(p) < 8)) continue;
      const v = new Vehicle(this.scene, 'police');
      v.ai = 'police';
      v.siren = true;
      v.place(p.x, p.z, Math.atan2(-DIRS[dir][0], -DIRS[dir][1]));
      this.vehicles.push(v);
      this.cops.push({ v, wp: { i: i + DIRS[dir][0], j: j + DIRS[dir][1] }, prev: { i, j }, stuck: 0, reverse: 0, leaving: false });
      return true;
    }
    return false;
  }

  nextNode(c, target) {
    const { i, j } = c.wp;
    let best = null, bd = Infinity;
    for (const [dx, dz] of DIRS) {
      const ni = i + dx, nj = j + dz;
      if (!inGrid(ni, nj)) continue;
      const back = c.prev && ni === c.prev.i && nj === c.prev.j;
      const d = Math.hypot(nodeCoord(ni) - target.x, nodeCoord(nj) - target.z) + (back ? 200 : 0);
      if (d < bd) { bd = d; best = { i: ni, j: nj }; }
    }
    c.prev = c.wp;
    c.wp = best;
  }

  /**
   * ctx: { target (Vector3), targetVel, playerSpeed, onFoot }
   * Returns 'arrested' when the player is caught.
   */
  update(dt, ctx) {
    const stars = this.stars;
    // drop cops whose car the player stole or that got wrecked
    this.cops = this.cops.filter((c) => c.v.ai === 'police');

    const want = COPS_FOR_STARS[stars];
    const active = this.cops.filter((c) => !c.leaving).length;
    this.spawnClock -= dt;
    if (active < want && this.spawnClock <= 0) {
      this.spawn(ctx.target);
      this.spawnClock = 1.5;
    }

    let nearest = Infinity, nearestSpeed = 0;
    const aim = new THREE.Vector3();
    for (let k = this.cops.length - 1; k >= 0; k--) {
      const c = this.cops[k];
      const v = c.v;
      const toT = Math.hypot(v.pos.x - ctx.target.x, v.pos.z - ctx.target.z);
      if ((c.leaving && toT > 170) || toT > 320) {
        this.despawn(c);
        this.cops.splice(k, 1);
        continue;
      }
      if (!c.leaving && toT < nearest) { nearest = toT; nearestSpeed = v.speed; }

      if (c.leaving) aim.set(v.pos.x * 2 - ctx.target.x, 0, v.pos.z * 2 - ctx.target.z);
      else if (toT < 42) aim.copy(ctx.target).addScaledVector(ctx.targetVel, 0.4);
      else {
        if (Math.hypot(v.pos.x - nodeCoord(c.wp.i), v.pos.z - nodeCoord(c.wp.j)) < 11) this.nextNode(c, ctx.target);
        aim.set(nodeCoord(c.wp.i), 0, nodeCoord(c.wp.j));
      }
      const desired = Math.atan2(-(aim.x - v.pos.x), -(aim.z - v.pos.z));
      const diff = wrap(desired - v.heading);
      let steer = THREE.MathUtils.clamp(-diff * 2.2, -1, 1);
      let throttle = 1;
      let handbrake = false;
      const sp = v.speed;
      if (Math.abs(diff) > 1.0 && sp > 20) { throttle = 0.2; handbrake = Math.abs(diff) > 1.4; }
      if (!c.leaving && toT < 9 && ctx.playerSpeed < 4) throttle = sp > 2 ? -0.6 : 0;
      if (c.reverse > 0) {
        c.reverse -= dt;
        throttle = -1;
        steer = -steer;
      } else {
        if (sp < 2 && toT > 9 && throttle > 0) c.stuck += dt;
        else c.stuck = 0;
        if (c.stuck > 1.2) { c.reverse = 1.1; c.stuck = 0; }
      }
      v.drive(dt, { throttle, steer, handbrake });
    }
    this.nearest = nearest;

    // Arrest: player stopped (or on foot) next to a slow cop car
    // (on foot the officers jump out and grab you, so moving doesn't save you)
    const close = ctx.onFoot ? nearest < 9 : nearest < 7 && ctx.playerSpeed < 3;
    if (stars > 0 && close && nearestSpeed < 10) this.arrest += dt;
    else this.arrest = Math.max(0, this.arrest - dt * 2);
    if (this.arrest > 2.2) {
      this.arrest = 0;
      return 'arrested';
    }

    // Evade: stay away from every cop long enough and the heat clears
    if (stars > 0) {
      if (nearest > 70) this.evade += dt;
      else this.evade = Math.max(0, this.evade - dt * 2);
      if (this.evade > this.evadeNeeded()) {
        this.clear();
        return 'evaded';
      }
    }
    return null;
  }

  evadeNeeded() {
    return 5 + this.stars * 2;
  }
}
