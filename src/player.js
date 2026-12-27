import * as THREE from 'three';
import { makePerson, animatePerson } from './person.js';
import { pushOut, groundY } from './city.js';

const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export class Player {
  constructor(scene) {
    this.person = makePerson({ skin: 0xc68642, shirt: 0xff7a1a, pants: 0x22304a, hair: 0x15100c }, true);
    this.group = this.person.group;
    this.pos = this.group.position;
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.health = 100;
    this.knocked = 0;
    this.grounded = true;
    this.hurtClock = 99;
    scene.add(this.group);
  }

  spawn(x, z, heading = 0) {
    this.pos.set(x, groundY(x, z), z);
    this.vel.set(0, 0, 0);
    this.heading = heading;
    this.knocked = 0;
    this.group.visible = true;
    this.group.rotation.set(0, heading, 0);
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  /** inp: { moveX, moveZ, sprint, jump }. camYaw: camera heading. Returns ground speed. */
  update(dt, inp, camYaw) {
    this.hurtClock += dt;
    if (this.hurtClock > 5) this.health = Math.min(100, this.health + 4 * dt);
    const gy = groundY(this.pos.x, this.pos.z);

    if (this.knocked > 0) {
      this.knocked -= dt;
      this.vel.y -= 22 * dt;
      this.pos.addScaledVector(this.vel, dt);
      if (this.pos.y <= gy) {
        this.pos.y = gy;
        this.vel.y = 0;
        this.vel.x *= Math.max(0, 1 - 5 * dt);
        this.vel.z *= Math.max(0, 1 - 5 * dt);
      }
      pushOut(this.pos, 0.45);
      this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, -Math.PI / 2, Math.min(1, 10 * dt));
      if (this.knocked <= 0) this.group.rotation.x = 0;
      return 0;
    }

    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
    let wx = fx * inp.moveZ + rx * inp.moveX;
    let wz = fz * inp.moveZ + rz * inp.moveX;
    const len = Math.hypot(wx, wz);
    const top = inp.sprint ? 9 : 4.6;
    if (len > 0.01) {
      wx /= len;
      wz /= len;
      this.heading = lerpAngle(this.heading, Math.atan2(-wx, -wz), Math.min(1, 12 * dt));
    }
    const k = Math.min(1, (this.grounded ? 12 : 3) * dt);
    this.vel.x += ((len > 0.01 ? wx * top : 0) - this.vel.x) * k;
    this.vel.z += ((len > 0.01 ? wz * top : 0) - this.vel.z) * k;
    if (inp.jump && this.grounded) {
      this.vel.y = 7;
      this.grounded = false;
    }
    this.vel.y -= 22 * dt;
    this.pos.addScaledVector(this.vel, dt);
    if (this.pos.y <= gy) {
      this.pos.y = gy;
      this.vel.y = 0;
      this.grounded = true;
    }
    pushOut(this.pos, 0.45);
    this.group.rotation.set(0, this.heading, 0);
    const hs = this.speed;
    animatePerson(this.person, this.grounded ? hs : 0, dt);
    return hs;
  }

  knock(fromVel, dmg) {
    if (this.knocked > 0) return;
    this.knocked = 1.6;
    this.vel.copy(fromVel).multiplyScalar(0.6);
    this.vel.y = 5;
    this.hurt(dmg);
  }

  hurt(d) {
    this.health = Math.max(0, this.health - d);
    this.hurtClock = 0;
  }
}

export { lerpAngle };
