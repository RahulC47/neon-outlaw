import * as THREE from 'three';

// Blocky low-poly people, shared by the player and pedestrians.
const matCache = new Map();
const mat = (c) => {
  if (!matCache.has(c)) matCache.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
  return matCache.get(c);
};
const G = {
  leg: new THREE.BoxGeometry(0.24, 0.86, 0.26).translate(0, -0.43, 0),
  torso: new THREE.BoxGeometry(0.64, 0.74, 0.36),
  head: new THREE.BoxGeometry(0.36, 0.38, 0.36),
  hair: new THREE.BoxGeometry(0.4, 0.14, 0.4),
  arm: new THREE.BoxGeometry(0.18, 0.74, 0.18).translate(0, -0.37, 0),
};
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xa8724a];
const SHIRT = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0xecf0f1, 0x1abc9c, 0xe67e22, 0x34495e, 0xff6fb5];
const PANTS = [0x2c3e50, 0x1b1b1b, 0x3d5a80, 0x5d4037, 0x6d6d6d];
const HAIR = [0x15100c, 0x3b2314, 0x8a5a2b, 0xd9c27a, 0x6b6b6b];

export function randomLook(rng) {
  return { skin: rng.pick(SKIN), shirt: rng.pick(SHIRT), pants: rng.pick(PANTS), hair: rng.pick(HAIR) };
}

export function makePerson(look, cast = false) {
  const group = new THREE.Group();
  const mk = (g, c, x, y, z) => {
    const o = new THREE.Mesh(g, mat(c));
    o.position.set(x, y, z);
    o.castShadow = cast;
    group.add(o);
    return o;
  };
  const legL = mk(G.leg, look.pants, -0.16, 0.88, 0);
  const legR = mk(G.leg, look.pants, 0.16, 0.88, 0);
  mk(G.torso, look.shirt, 0, 1.25, 0);
  mk(G.head, look.skin, 0, 1.83, 0);
  mk(G.hair, look.hair, 0, 2.05, 0);
  const armL = mk(G.arm, look.shirt, -0.42, 1.6, 0);
  const armR = mk(G.arm, look.shirt, 0.42, 1.6, 0);
  return { group, legL, legR, armL, armR, phase: Math.random() * 6 };
}

export function animatePerson(p, speed, dt) {
  p.phase += dt * (2 + speed * 1.6);
  const amp = Math.min(1, speed / 2) * (speed > 4 ? 0.9 : 0.55);
  const s = Math.sin(p.phase) * amp;
  p.legL.rotation.x = s;
  p.legR.rotation.x = -s;
  p.armL.rotation.x = -s;
  p.armR.rotation.x = s;
}
