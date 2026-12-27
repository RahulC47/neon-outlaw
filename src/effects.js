import * as THREE from 'three';

// Pooled cube particles for smoke, fire, sparks and explosions.
export class Effects {
  constructor(scene, size = 160) {
    this.scene = scene;
    this.pool = [];
    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (let k = 0; k < size; k++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
      m.visible = false;
      scene.add(m);
      this.pool.push({ m, vel: new THREE.Vector3(), life: 0, max: 1, size: 1, grow: 0, gravity: 0 });
    }
    this.cursor = 0;
    // One permanent light, reused for explosion flashes (adding lights at
    // runtime would force every material to recompile).
    this.light = new THREE.PointLight(0xff8a30, 0, 40, 1.5);
    scene.add(this.light);
    this.flash = 0;
  }

  spawn(x, y, z, o) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.pool.length;
    p.m.position.set(x, y, z);
    p.vel.set(o.vx || 0, o.vy || 0, o.vz || 0);
    p.life = p.max = o.life || 1;
    p.size = o.size || 0.5;
    p.grow = o.grow || 0;
    p.gravity = o.gravity || 0;
    p.m.material.color.setHex(o.color ?? 0xffffff);
    p.m.material.opacity = o.opacity ?? 0.9;
    p.base = o.opacity ?? 0.9;
    p.m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    p.m.visible = true;
  }

  smoke(pos, dark = false) {
    this.spawn(pos.x + (Math.random() - 0.5), pos.y + 1.2, pos.z + (Math.random() - 0.5), {
      vy: 2.5, vx: (Math.random() - 0.5), vz: (Math.random() - 0.5), life: 1.6, size: 0.6, grow: 1.4,
      color: dark ? 0x202020 : 0x777777, opacity: 0.55,
    });
  }

  fire(pos) {
    this.spawn(pos.x + (Math.random() - 0.5) * 1.5, pos.y + 1, pos.z + (Math.random() - 0.5) * 1.5, {
      vy: 3.5, life: 0.6, size: 0.7, grow: -0.6, color: Math.random() < 0.5 ? 0xff7a1a : 0xffd34f, opacity: 0.95,
    });
  }

  sparks(pos, n = 8) {
    for (let k = 0; k < n; k++) {
      this.spawn(pos.x, pos.y + 0.8, pos.z, {
        vx: (Math.random() - 0.5) * 10, vy: Math.random() * 6, vz: (Math.random() - 0.5) * 10,
        life: 0.4, size: 0.15, gravity: -20, color: 0xffe08a,
      });
    }
  }

  explosion(pos) {
    for (let k = 0; k < 26; k++) {
      this.spawn(pos.x, pos.y + 1, pos.z, {
        vx: (Math.random() - 0.5) * 18, vy: Math.random() * 14, vz: (Math.random() - 0.5) * 18,
        life: 0.9, size: 1.2, grow: -0.8, gravity: -12, color: [0xff4a1a, 0xff9a1a, 0xffd34f][k % 3],
      });
    }
    for (let k = 0; k < 12; k++) {
      this.spawn(pos.x + (Math.random() - 0.5) * 3, pos.y + 1.5, pos.z + (Math.random() - 0.5) * 3, {
        vy: 3 + Math.random() * 3, life: 2.5, size: 1.5, grow: 2.2, color: 0x2a2a2a, opacity: 0.7,
      });
    }
    this.light.position.set(pos.x, pos.y + 3, pos.z);
    this.flash = 1;
  }

  update(dt) {
    for (const p of this.pool) {
      if (!p.m.visible) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.m.visible = false;
        continue;
      }
      p.vel.y += p.gravity * dt;
      p.m.position.addScaledVector(p.vel, dt);
      const age = p.max - p.life;
      p.m.scale.setScalar(Math.max(0.05, p.size + p.grow * age));
      p.m.material.opacity = p.base * (p.life / p.max);
    }
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.light.intensity = this.flash * 400;
  }
}
