import * as THREE from 'three';
import { N, CURB, walkPoint, walkProject, WALK_LEN, pushOut, groundY, blockOf } from './city.js';
import { makePerson, animatePerson, randomLook } from './person.js';

// Pedestrians stroll around block sidewalks, flee from danger and get
// knocked over (slapstick, not gore) by fast cars.
export class Peds {
  constructor(scene, rng, count = 44) {
    this.scene = scene;
    this.rng = rng;
    this.list = [];
    this.w = {};
    for (let k = 0; k < count; k++) {
      const person = makePerson(randomLook(rng));
      scene.add(person.group);
      this.list.push({
        person, pos: person.group.position, heading: 0, state: 'walk', bi: 0, bj: 0, t: 0, dir: 1,
        speed: 1.4, timer: 0, vel: new THREE.Vector3(), spin: 0,
      });
    }
  }

  placeNear(p, center, minD, maxD) {
    const [cbi, cbj] = blockOf(center.x, center.z);
    for (let tries = 0; tries < 25; tries++) {
      const bi = Math.max(0, Math.min(N - 1, cbi + this.rng.int(-3, 3)));
      const bj = Math.max(0, Math.min(N - 1, cbj + this.rng.int(-3, 3)));
      const t = this.rng.range(0, WALK_LEN);
      const w = walkPoint(bi, bj, t, this.w);
      const d = Math.hypot(w.x - center.x, w.z - center.z);
      if (d < minD || d > maxD) continue;
      Object.assign(p, { bi, bj, t, state: 'walk', dir: this.rng.next() < 0.5 ? 1 : -1, speed: this.rng.range(1.1, 1.8) });
      p.pos.set(w.x, CURB, w.z);
      p.person.group.rotation.set(0, 0, 0);
      return true;
    }
    return false;
  }

  populate(center) {
    for (const p of this.list) this.placeNear(p, center, 8, 140);
  }

  flee(p, from, time = 4) {
    if (p.state === 'knocked') return;
    let dx = p.pos.x - from.x, dz = p.pos.z - from.z;
    const l = Math.hypot(dx, dz) || 1;
    if (l < 0.01) { dx = this.rng.range(-1, 1); dz = this.rng.range(-1, 1); }
    p.vel.set((dx / l) * 5.5, 0, (dz / l) * 5.5);
    p.state = 'flee';
    p.timer = time;
  }

  knock(p, v) {
    p.state = 'knocked';
    p.vel.copy(v.vel).multiplyScalar(0.7);
    p.vel.y = 4 + v.speed * 0.15;
    p.spin = this.rng.range(-8, 8);
    p.timer = 3.5;
    p.from = v.pos.clone();
  }

  scare(point, radius, time = 4) {
    for (const p of this.list) if (p.pos.distanceTo(point) < radius) this.flee(p, point, time);
  }

  /** Throw a driver out of a car (reuses the pedestrian furthest from the action). */
  eject(at, from) {
    let best = this.list[0], bd = -1;
    for (const p of this.list) {
      const d = p.pos.distanceToSquared(at);
      if (p.state !== 'knocked' && d > bd) { bd = d; best = p; }
    }
    best.pos.set(at.x, groundY(at.x, at.z), at.z);
    best.person.group.rotation.set(0, 0, 0);
    best.state = 'walk';
    this.flee(best, from, 6);
  }

  update(dt, center, vehicles, playerCar, onHit) {
    for (const p of this.list) {
      const dc = Math.hypot(p.pos.x - center.x, p.pos.z - center.z);
      if (dc > 170 && p.state !== 'knocked') {
        this.placeNear(p, center, 70, 150);
        continue;
      }
      if (p.state !== 'knocked') {
        for (const v of vehicles) {
          const sp = v.speed;
          if (sp < 1) continue;
          const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z;
          const rr = v.radius + 0.5;
          const d2 = dx * dx + dz * dz;
          if (d2 < rr * rr) {
            if (sp > 6) {
              this.knock(p, v);
              if (onHit) onHit(p, v);
              break;
            }
            const d = Math.sqrt(d2) || 1;
            p.pos.x = v.pos.x + (dx / d) * rr;
            p.pos.z = v.pos.z + (dz / d) * rr;
            this.flee(p, v.pos, 3);
          } else if (v === playerCar && sp > 12 && d2 < 70) this.flee(p, v.pos, 3);
        }
      }

      const g = p.person.group;
      if (p.state === 'walk') {
        p.t += p.dir * p.speed * dt;
        const w = walkPoint(p.bi, p.bj, p.t, this.w);
        p.pos.x = w.x;
        p.pos.z = w.z;
        p.pos.y = CURB;
        p.heading = Math.atan2(-w.dx * p.dir, -w.dz * p.dir);
        animatePerson(p.person, p.speed, dt);
      } else if (p.state === 'flee' || p.state === 'return') {
        if (p.state === 'return') {
          const w = walkPoint(p.bi, p.bj, p.t, this.w);
          const dx = w.x - p.pos.x, dz = w.z - p.pos.z;
          const l = Math.hypot(dx, dz);
          if (l < 0.4) p.state = 'walk';
          else p.vel.set((dx / l) * 2, 0, (dz / l) * 2);
        } else {
          p.timer -= dt;
          if (p.timer <= 0) {
            Object.assign(p, walkProject(p.pos.x, p.pos.z));
            p.state = 'return';
          }
        }
        p.pos.x += p.vel.x * dt;
        p.pos.z += p.vel.z * dt;
        if (pushOut(p.pos, 0.4) && p.state === 'flee') {
          // ran into a wall: veer along it
          p.vel.set(-p.vel.z, 0, p.vel.x);
        }
        p.pos.y = groundY(p.pos.x, p.pos.z);
        p.heading = Math.atan2(-p.vel.x, -p.vel.z);
        animatePerson(p.person, Math.hypot(p.vel.x, p.vel.z), dt);
      } else if (p.state === 'knocked') {
        p.vel.y -= 22 * dt;
        p.pos.addScaledVector(p.vel, dt);
        pushOut(p.pos, 0.4);
        const gy = groundY(p.pos.x, p.pos.z);
        if (p.pos.y <= gy) {
          p.pos.y = gy;
          p.vel.y = 0;
          p.vel.x *= Math.max(0, 1 - 6 * dt);
          p.vel.z *= Math.max(0, 1 - 6 * dt);
          p.spin *= Math.max(0, 1 - 6 * dt);
        }
        p.heading += p.spin * dt;
        g.rotation.x = THREE.MathUtils.lerp(g.rotation.x, -Math.PI / 2, Math.min(1, 8 * dt));
        p.timer -= dt;
        if (p.timer <= 0) {
          g.rotation.x = 0;
          p.state = 'walk';
          this.flee(p, p.from, 4);
        }
      }
      g.rotation.y = p.heading;
    }
  }
}
