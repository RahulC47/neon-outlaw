import * as THREE from 'three';
import { pushOut, groundY } from './city.js';

// Arcade car handling shared by the player, traffic (when knocked loose) and police.
export const TYPES = {
  sedan: { len: 4.4, wid: 2.0, hgt: 1.0, cabin: 0.55, accel: 21, max: 40, brake: 36, grip: 5.5, turn: 2.3, mass: 1.0, hp: 100,
    colors: [0x2f6fd6, 0xc0392b, 0xdedede, 0x2d2d2d, 0x2e8b57, 0x8e44ad, 0xd35400, 0x5d6d7e] },
  taxi: { len: 4.5, wid: 2.0, hgt: 1.0, cabin: 0.55, accel: 21, max: 41, brake: 36, grip: 5.5, turn: 2.3, mass: 1.0, hp: 100, colors: [0xf4c20d], sign: true },
  van: { len: 5.3, wid: 2.3, hgt: 1.7, cabin: 0.4, cabinZ: true, accel: 15, max: 32, brake: 30, grip: 4.6, turn: 1.9, mass: 1.6, hp: 150,
    colors: [0xffffff, 0x95a5a6, 0x34495e, 0x7f8c8d] },
  sports: { len: 4.3, wid: 2.05, hgt: 0.8, cabin: 0.45, accel: 34, max: 62, brake: 46, grip: 6.5, turn: 2.6, mass: 0.9, hp: 80,
    colors: [0xff2d55, 0xffcc00, 0x00e5ff, 0x111111, 0xff7a00] },
  police: { len: 4.6, wid: 2.05, hgt: 1.0, cabin: 0.55, accel: 31, max: 55, brake: 46, grip: 6.5, turn: 2.5, mass: 1.25, hp: 170, colors: [0x101828], police: true },
};

const geoCache = new Map();
const box = (w, h, d) => {
  const k = `${w.toFixed(2)},${h.toFixed(2)},${d.toFixed(2)}`;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(w, h, d));
  return geoCache.get(k);
};
const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12).rotateZ(Math.PI / 2);
const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x18202e, metalness: 0.7, roughness: 0.15 });
const headMat = new THREE.MeshBasicMaterial({ color: 0xfff6d0 });
const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2030 });
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4 });
const signMat = new THREE.MeshBasicMaterial({ color: 0xfff3a0 });

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _p = new THREE.Vector3();

export class Vehicle {
  constructor(scene, type = 'sedan', color) {
    const spec = (this.spec = TYPES[type]);
    this.type = type;
    this.scene = scene;
    this.color = color ?? spec.colors[Math.floor(Math.random() * spec.colors.length)];
    this.paint = new THREE.MeshStandardMaterial({ color: this.color, metalness: 0.55, roughness: 0.35 });

    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    const { len, wid, hgt } = spec;
    const bh = hgt * 0.55, ch = hgt * 0.5, base = 0.32;
    const lower = new THREE.Mesh(box(wid, bh, len), this.paint);
    lower.position.y = base + bh / 2;
    lower.castShadow = true;
    const cabLen = len * spec.cabin;
    const cz = spec.cabinZ !== undefined ? -len * (0.5 - spec.cabin / 2) + 0.2 : len * 0.06;
    const cabin = new THREE.Mesh(box(wid * 0.86, ch, cabLen), glassMat);
    cabin.position.set(0, base + bh + ch / 2, cz);
    cabin.castShadow = true;
    const roof = new THREE.Mesh(box(wid * 0.8, 0.08, cabLen * 0.86), this.paint);
    roof.position.set(0, base + bh + ch + 0.04, cz);
    this.body.add(lower, cabin, roof);
    if (type === 'van') {
      // cargo box behind the cab
      const cargo = new THREE.Mesh(box(wid * 0.98, ch, len * 0.55), this.paint);
      cargo.position.set(0, base + bh + ch / 2, len * 0.2);
      cargo.castShadow = true;
      this.body.add(cargo);
    }
    const hy = base + bh * 0.62;
    for (const sx of [-1, 1]) {
      const h = new THREE.Mesh(box(0.42, 0.16, 0.06), headMat);
      h.position.set(sx * wid * 0.32, hy, -len / 2 - 0.02);
      const t = new THREE.Mesh(box(0.42, 0.14, 0.06), tailMat);
      t.position.set(sx * wid * 0.32, hy, len / 2 + 0.02);
      this.body.add(h, t);
    }
    const roofY = base + bh + ch + 0.08;
    if (spec.sign) {
      const sign = new THREE.Mesh(box(0.9, 0.28, 0.4), signMat);
      sign.position.set(0, roofY + 0.14, cz);
      this.body.add(sign);
    }
    if (spec.police) {
      const door = new THREE.Mesh(box(wid + 0.03, bh * 0.55, len * 0.38), whiteMat);
      door.position.set(0, base + bh * 0.45, 0);
      this.lightL = new THREE.MeshBasicMaterial({ color: 0x550010 });
      this.lightR = new THREE.MeshBasicMaterial({ color: 0x000a55 });
      const l = new THREE.Mesh(box(0.55, 0.2, 0.32), this.lightL);
      const r = new THREE.Mesh(box(0.55, 0.2, 0.32), this.lightR);
      l.position.set(-0.3, roofY + 0.1, cz);
      r.position.set(0.3, roofY + 0.1, cz);
      this.body.add(door, l, r);
    }

    this.wheels = [];
    this.frontPivots = [];
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx * (wid / 2 - 0.12), 0.42, sz * len * 0.32);
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      pivot.add(w);
      this.group.add(pivot);
      this.wheels.push(w);
      if (sz < 0) this.frontPivots.push(pivot);
    }

    this.pos = this.group.position;
    this.heading = 0;
    this.vel = new THREE.Vector3();
    this.health = spec.hp;
    this.ai = 'parked'; // parked | lane | stalled | player | police | wrecked
    this.radius = len * 0.42;
    this.steerVis = 0;
    this.burn = 0;
    this.exploded = false;
    this.siren = false;
    this.mission = false;
    this.lastHitByPlayer = false;
    this.t = Math.random() * 10;
    scene.add(this.group);
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
  }

  place(x, z, heading) {
    this.pos.set(x, groundY(x, z), z);
    this.heading = heading;
    this.vel.set(0, 0, 0);
    this.sync(0, 0);
  }

  repaint(color) {
    this.color = color;
    this.paint.color.setHex(color);
  }

  damage(amount) {
    if (this.ai === 'wrecked' || amount <= 0) return;
    this.health -= amount;
    if (this.health <= 0) this.wreck();
  }

  wreck() {
    this.health = 0;
    this.ai = 'wrecked';
    this.burn = 5;
    this.siren = false;
    this.paint.color.multiplyScalar(0.25);
  }

  /** inp: { throttle -1..1, steer -1..1, handbrake }. Returns wall impact speed (0 if none). */
  drive(dt, inp) {
    const s = this.spec;
    let { throttle = 0, steer = 0, handbrake = false } = inp;
    if (this.ai === 'wrecked') { throttle = 0; steer = 0; handbrake = true; }

    // Steering first, using the current forward speed
    this.forward(_fwd);
    let vf = this.vel.dot(_fwd);
    this.steerVis += (steer - this.steerVis) * Math.min(1, 8 * dt);
    const sf = Math.min(1, Math.abs(vf) / 6);
    const yaw = (this.steerVis * s.turn * sf * Math.sign(vf) * (handbrake ? 1.5 : 1)) / (1 + Math.abs(vf) / 70);
    this.heading -= yaw * dt;

    // Then split world velocity into the new forward/side axes
    this.forward(_fwd);
    _right.set(-_fwd.z, 0, _fwd.x);
    vf = this.vel.dot(_fwd);
    let vs = this.vel.dot(_right);
    if (throttle > 0) vf += (vf < -0.5 ? s.brake : s.accel) * throttle * dt;
    else if (throttle < 0) vf += (vf > 0.5 ? -s.brake : -s.accel * 0.6) * -throttle * dt;
    else vf -= vf * 0.6 * dt;
    vf = THREE.MathUtils.clamp(vf, -s.max * 0.35, s.max);
    if (handbrake) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 9 * dt);
    vs -= vs * Math.min(1, (handbrake ? 1.0 : s.grip) * dt);
    this.vel.copy(_fwd).multiplyScalar(vf).addScaledVector(_right, vs);
    this.pos.addScaledVector(this.vel, dt);

    // Buildings: two circles approximate the car's rectangle
    let impact = 0;
    const r = s.wid * 0.55, off = s.len * 0.28;
    let ax = 0, az = 0;
    for (const sgn of [1, -1]) {
      _p.copy(this.pos).addScaledVector(_fwd, off * sgn);
      const ox = _p.x, oz = _p.z;
      if (pushOut(_p, r)) {
        const dx = _p.x - ox, dz = _p.z - oz;
        this.pos.x += dx;
        this.pos.z += dz;
        ax += dx;
        az += dz;
      }
    }
    const l = Math.hypot(ax, az);
    if (l > 1e-5) {
      const nx = ax / l, nz = az / l;
      const vn = this.vel.x * nx + this.vel.z * nz;
      if (vn < 0) {
        impact = -vn;
        this.vel.x -= nx * vn * 1.25;
        this.vel.z -= nz * vn * 1.25;
        this.vel.multiplyScalar(0.85);
      }
      if (impact > 7) this.damage(((impact - 7) * 2.5) / s.mass);
    }
    this.sync(dt, vf);
    return impact;
  }

  sync(dt, vf = this.vel.dot(this.forward(_fwd))) {
    const gy = groundY(this.pos.x, this.pos.z);
    this.pos.y += (gy - this.pos.y) * (dt ? Math.min(1, 15 * dt) : 1);
    this.group.rotation.y = this.heading;
    this.body.rotation.z = this.steerVis * Math.min(1, Math.abs(vf) / 25) * 0.06;
    for (const w of this.wheels) w.rotation.x -= (vf * dt) / 0.42;
    for (const p of this.frontPivots) p.rotation.y = -this.steerVis * 0.45;
    if (this.lightL) {
      this.t += dt;
      const on = Math.floor(this.t * 6) % 2 === 0;
      this.lightL.color.setHex(this.siren ? (on ? 0xff1030 : 0x330006) : 0x550010);
      this.lightR.color.setHex(this.siren ? (on ? 0x000833 : 0x1040ff) : 0x000a55);
    }
  }

  remove() {
    this.scene.remove(this.group);
    this.paint.dispose();
  }
}
