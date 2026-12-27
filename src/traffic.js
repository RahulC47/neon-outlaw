import * as THREE from 'three';
import { N, ROAD, LANE, DIRS, nodeCoord, rightOf, inGrid, lanePoint } from './city.js';
import { Vehicle } from './vehicle.js';

// Civilian traffic follows lanes kinematically: straight segments between
// intersections and quadratic Bezier turns through them. When a car is hit
// hard it is handed over to the physics ("stalled") and leaves this system.
const KINDS = ['sedan', 'sedan', 'sedan', 'taxi', 'taxi', 'van', 'sports'];

function bez(p0, p1, p2, t, out) {
  const u = 1 - t;
  return out.set(u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, 0, u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z);
}
function bezLen(p0, p1, p2) {
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  let len = 0;
  bez(p0, p1, p2, 0, a);
  for (let k = 1; k <= 8; k++) {
    bez(p0, p1, p2, k / 8, b);
    len += a.distanceTo(b);
    a.copy(b);
  }
  return len;
}

export class Traffic {
  constructor(scene, rng, vehicles, count = 26) {
    this.scene = scene;
    this.rng = rng;
    this.vehicles = vehicles;
    this.count = count;
    this.cars = [];
    this.tmp = new THREE.Vector3();
    this.onHonk = null;
  }

  pickSpot(car, center, minD, maxD) {
    for (let tries = 0; tries < 40; tries++) {
      const i = this.rng.int(0, N), j = this.rng.int(0, N);
      const dirs = [0, 1, 2, 3].filter((d) => inGrid(i + DIRS[d][0], j + DIRS[d][1]));
      this.startStraight(car, i, j, this.rng.pick(dirs));
      car.t = this.rng.range(0.1, 0.9);
      const p = bez(car.p0, car.p1, car.p2, car.t, this.tmp);
      const d = Math.hypot(p.x - center.x, p.z - center.z);
      if (d < minD || d > maxD) continue;
      if (this.vehicles.some((o) => o !== car.v && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 10)) continue;
      return true;
    }
    return false;
  }

  spawn(center, minD, maxD) {
    const car = { v: null, p0: new THREE.Vector3(), p1: new THREE.Vector3(), p2: new THREE.Vector3() };
    if (!this.pickSpot(car, center, minD, maxD)) return null;
    const v = new Vehicle(this.scene, this.rng.pick(KINDS));
    v.ai = 'lane';
    car.v = v;
    car.cruise = this.rng.range(11, 16) * (v.type === 'sports' ? 1.25 : 1);
    car.speed = car.cruise;
    car.blocked = 0;
    car.ignore = 0;
    this.vehicles.push(v);
    this.cars.push(car);
    this.apply(car, 0);
    return car;
  }

  populate(center) {
    for (let k = 0; k < this.count * 2 && this.cars.length < this.count; k++) this.spawn(center, 25, 230);
  }

  startStraight(car, i, j, d) {
    const [dx, dz] = DIRS[d];
    car.i = i;
    car.j = j;
    car.d = d;
    car.phase = 'straight';
    lanePoint(i, j, d, ROAD / 2, car.p0);
    lanePoint(i + dx, j + dz, d, -ROAD / 2, car.p2);
    car.p1.addVectors(car.p0, car.p2).multiplyScalar(0.5);
    car.len = car.p0.distanceTo(car.p2);
    car.t = 0;
  }

  startTurn(car) {
    const [dx, dz] = DIRS[car.d];
    const bi = car.i + dx, bj = car.j + dz;
    const back = (car.d + 2) % 4;
    const opts = [0, 1, 2, 3].filter((k) => k !== back && inGrid(bi + DIRS[k][0], bj + DIRS[k][1]));
    const d2 = opts.includes(car.d) && this.rng.next() < 0.45 ? car.d : this.rng.pick(opts);
    lanePoint(bi, bj, car.d, -ROAD / 2, car.p0);
    lanePoint(bi, bj, d2, ROAD / 2, car.p2);
    if (d2 === car.d) car.p1.addVectors(car.p0, car.p2).multiplyScalar(0.5);
    else {
      const [r1x, r1z] = rightOf(car.d), [r2x, r2z] = rightOf(d2);
      car.p1.set(nodeCoord(bi) + (r1x + r2x) * LANE, 0, nodeCoord(bj) + (r1z + r2z) * LANE);
    }
    car.i = bi;
    car.j = bj;
    car.nd = d2;
    car.phase = 'turn';
    car.len = bezLen(car.p0, car.p1, car.p2);
    car.t = 0;
  }

  apply(car, dt) {
    const v = car.v;
    bez(car.p0, car.p1, car.p2, car.t, this.tmp);
    v.pos.x = this.tmp.x;
    v.pos.z = this.tmp.z;
    const u = 1 - car.t;
    const tx = 2 * u * (car.p1.x - car.p0.x) + 2 * car.t * (car.p2.x - car.p1.x);
    const tz = 2 * u * (car.p1.z - car.p0.z) + 2 * car.t * (car.p2.z - car.p1.z);
    v.heading = Math.atan2(-tx, -tz);
    v.vel.set(-Math.sin(v.heading) * car.speed, 0, -Math.cos(v.heading) * car.speed);
    v.steerVis = car.phase === 'turn' && car.nd !== car.d ? ((car.nd - car.d + 4) % 4 === 1 ? 0.6 : -0.6) : 0;
    v.sync(dt, car.speed);
  }

  /** Hand a lane car over to physics (it was rammed). */
  stall(v) {
    v.ai = 'stalled';
  }

  update(dt, center, footPos) {
    for (let k = this.cars.length - 1; k >= 0; k--) {
      const car = this.cars[k];
      const v = car.v;
      if (v.ai !== 'lane') {
        this.cars.splice(k, 1);
        continue;
      }
      if (Math.hypot(v.pos.x - center.x, v.pos.z - center.z) > 250) {
        if (this.pickSpot(car, center, 120, 230)) {
          car.speed = car.cruise;
          this.apply(car, 0);
        }
        continue;
      }

      // Look ahead for anything in our lane
      let target = car.phase === 'turn' && car.nd !== car.d ? car.cruise * 0.55 : car.cruise;
      let byPlayer = false;
      if (car.ignore > 0) car.ignore -= dt;
      else {
        const fx = -Math.sin(v.heading), fz = -Math.cos(v.heading);
        let block = Infinity;
        const check = (x, z, isPlayer) => {
          const dx = x - v.pos.x, dz = z - v.pos.z;
          const along = dx * fx + dz * fz;
          if (along <= 0 || along > 13) return;
          if (Math.abs(dx * fz - dz * fx) < 2.6 && along < block) {
            block = along;
            byPlayer = isPlayer;
          }
        };
        for (const o of this.vehicles) if (o !== v) check(o.pos.x, o.pos.z, o.ai === 'player');
        if (footPos) check(footPos.x, footPos.z, true);
        if (block < Infinity) target = Math.min(target, Math.max(0, (block - 5.5) * 1.6));
        if (target < 1 && block < Infinity) {
          car.blocked += dt;
          if (byPlayer && car.blocked > 1.5 && this.onHonk) {
            this.onHonk(v);
            car.blocked = -2; // honk at most every few seconds
          } else if (!byPlayer && car.blocked > 3.5) {
            car.ignore = 1.2; // deadlock breaker
            car.blocked = 0;
          }
        } else car.blocked = 0;
      }
      const rate = target < car.speed ? 22 : 7;
      car.speed += Math.sign(target - car.speed) * Math.min(Math.abs(target - car.speed), rate * dt);
      car.t += (car.speed * dt) / car.len;
      if (car.t >= 1) {
        const over = (car.t - 1) * car.len;
        if (car.phase === 'straight') this.startTurn(car);
        else this.startStraight(car, car.i, car.j, car.nd);
        car.t = Math.min(0.99, over / car.len);
      }
      this.apply(car, dt);
    }
    if (this.cars.length < this.count) this.spawn(center, 100, 230);
  }
}
