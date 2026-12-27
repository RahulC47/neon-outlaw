import * as THREE from 'three';
import { makeRng } from './rng.js';

// ---------------------------------------------------------------------------
// City layout
// A square grid of road centre lines ("nodes" are intersections). Blocks sit
// between roads and are ringed by a raised sidewalk. Traffic drives on the
// right, one lane each way, LANE units from the centre line.
// ---------------------------------------------------------------------------
export const N = 8; // blocks per side (N + 1 roads per axis)
export const ROAD = 16; // road width
export const CELL = 64; // road spacing
export const BLOCK = CELL - ROAD; // block size incl. sidewalk
export const SIDEWALK = 4;
export const HALF = (N * CELL) / 2;
export const LANE = 4;
export const CURB = 0.2;
export const LIMIT = HALF + ROAD / 2; // world edge (outer road edge)
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E, S, W, N

const mod = (a, n) => ((a % n) + n) % n;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const nodeCoord = (i) => -HALF + i * CELL;
export const nearestNode = (v) => clamp(Math.round((v + HALF) / CELL), 0, N);
export const rightOf = (d) => [-DIRS[d][1], DIRS[d][0]];
export const inGrid = (i, j) => i >= 0 && i <= N && j >= 0 && j <= N;

export function isRoad(x, z) {
  return mod(x + HALF + ROAD / 2, CELL) < ROAD || mod(z + HALF + ROAD / 2, CELL) < ROAD;
}
export const groundY = (x, z) => (isRoad(x, z) ? 0 : CURB);

export function blockOf(x, z) {
  return [clamp(Math.floor((x + HALF) / CELL), 0, N - 1), clamp(Math.floor((z + HALF) / CELL), 0, N - 1)];
}
export function blockBounds(bi, bj) {
  const x0 = nodeCoord(bi) + ROAD / 2;
  const z0 = nodeCoord(bj) + ROAD / 2;
  return { x0, z0, x1: x0 + BLOCK, z1: z0 + BLOCK };
}

/** Point in the right-hand lane for travel direction d, `along` units past node (i,j). */
export function lanePoint(i, j, d, along, out = new THREE.Vector3()) {
  const [dx, dz] = DIRS[d];
  const [rx, rz] = rightOf(d);
  return out.set(nodeCoord(i) + rx * LANE + dx * along, 0, nodeCoord(j) + rz * LANE + dz * along);
}

// Sidewalk loop around a block, used by pedestrians and job markers.
export const WALK_INSET = 2;
export const WALK_SIDE = BLOCK - WALK_INSET * 2;
export const WALK_LEN = WALK_SIDE * 4;
export function walkPoint(bi, bj, t, out = {}) {
  const { x0, z0, x1, z1 } = blockBounds(bi, bj);
  const xa = x0 + WALK_INSET, xb = x1 - WALK_INSET, za = z0 + WALK_INSET, zb = z1 - WALK_INSET;
  t = mod(t, WALK_LEN);
  const side = Math.floor(t / WALK_SIDE);
  const s = t - side * WALK_SIDE;
  if (side === 0) Object.assign(out, { x: xa + s, z: za, dx: 1, dz: 0 });
  else if (side === 1) Object.assign(out, { x: xb, z: za + s, dx: 0, dz: 1 });
  else if (side === 2) Object.assign(out, { x: xb - s, z: zb, dx: -1, dz: 0 });
  else Object.assign(out, { x: xa, z: zb - s, dx: 0, dz: -1 });
  return out;
}
export function walkProject(x, z) {
  const [bi, bj] = blockOf(x, z);
  const { x0, z0, x1, z1 } = blockBounds(bi, bj);
  const xa = x0 + WALK_INSET, xb = x1 - WALK_INSET, za = z0 + WALK_INSET, zb = z1 - WALK_INSET;
  const cx = clamp(x, xa, xb), cz = clamp(z, za, zb);
  const opts = [
    [Math.abs(z - za) + Math.abs(x - cx), cx - xa],
    [Math.abs(x - xb) + Math.abs(z - cz), WALK_SIDE + (cz - za)],
    [Math.abs(z - zb) + Math.abs(x - cx), WALK_SIDE * 2 + (xb - cx)],
    [Math.abs(x - xa) + Math.abs(z - cz), WALK_SIDE * 3 + (zb - cz)],
  ].sort((a, b) => a[0] - b[0]);
  return { bi, bj, t: opts[0][1] };
}
export function randomSidewalkPoint(rng, near, minD = 0, maxD = Infinity) {
  const p = new THREE.Vector3();
  for (let tries = 0; tries < 60; tries++) {
    const w = walkPoint(rng.int(0, N - 1), rng.int(0, N - 1), rng.range(0, WALK_LEN));
    p.set(w.x, CURB, w.z);
    if (!near) return p;
    const d = Math.hypot(p.x - near.x, p.z - near.z);
    if (d >= minD && d <= maxD) return p;
  }
  return p;
}

// ---------------------------------------------------------------------------
// Collision: building footprints bucketed per block. A point on a road can only
// touch colliders of the block "cell" it is in, because roads are 16 wide.
// ---------------------------------------------------------------------------
let grid = Array.from({ length: N * N }, () => []);
const cellList = (x, z) => {
  const [bi, bj] = blockOf(x, z);
  return grid[bi * N + bj];
};
function addCollider(c) {
  const [bi, bj] = blockOf((c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2);
  grid[bi * N + bj].push(c);
}

/** Push circle (p.x, p.z, r) out of buildings and the world edge. Returns true on contact. */
export function pushOut(p, r) {
  let hit = false;
  for (const c of cellList(p.x, p.z)) {
    const nx = clamp(p.x, c.minX, c.maxX);
    const nz = clamp(p.z, c.minZ, c.maxZ);
    const dx = p.x - nx, dz = p.z - nz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    hit = true;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      p.x += (dx / d) * (r - d);
      p.z += (dz / d) * (r - d);
    } else {
      const opts = [c.minX - r - p.x, c.maxX + r - p.x, c.minZ - r - p.z, c.maxZ + r - p.z];
      let k = 0;
      for (let q = 1; q < 4; q++) if (Math.abs(opts[q]) < Math.abs(opts[k])) k = q;
      if (k < 2) p.x += opts[k];
      else p.z += opts[k];
    }
  }
  const lim = LIMIT - r;
  if (p.x > lim) { p.x = lim; hit = true; }
  if (p.x < -lim) { p.x = -lim; hit = true; }
  if (p.z > lim) { p.z = lim; hit = true; }
  if (p.z < -lim) { p.z = -lim; hit = true; }
  return hit;
}

export function insideBuilding(p, pad = 1) {
  for (const c of cellList(p.x, p.z)) {
    if (c.h && p.y < c.h + pad && p.x > c.minX - pad && p.x < c.maxX + pad && p.z > c.minZ - pad && p.z < c.maxZ + pad) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Building the scene
// ---------------------------------------------------------------------------
const PALETTE = [0x3b4a7a, 0x52457e, 0x2f5a6e, 0x6a4a6e, 0x44546a, 0x5a5f7a, 0x2e3e5e, 0x7a5a4a, 0x3f6158];
export const LOT_BLOCKS = [[1, N - 2], [N - 2, 1]];

export function buildCity(scene, seed) {
  const rng = makeRng(seed);
  grid = Array.from({ length: N * N }, () => []);

  scene.background = new THREE.Color(0x0d1024);
  scene.fog = new THREE.Fog(0x0d1024, 90, 340);
  scene.add(new THREE.HemisphereLight(0xaab8ff, 0x3a2a4a, 1.5));
  const sun = new THREE.DirectionalLight(0xd8dcff, 1.3);
  sun.position.set(60, 120, 30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  const s = 70;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 320 });
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(LIMIT * 2 + 700, LIMIT * 2 + 700),
    new THREE.MeshStandardMaterial({ color: 0x24262f, roughness: 0.92 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const dummy = new THREE.Object3D();
  const instanced = (geo, mat, items, apply, { cast = false, receive = false } = {}) => {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
    mesh.count = items.length;
    const col = new THREE.Color();
    items.forEach((it, k) => {
      dummy.position.set(0, 0, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      apply(it, dummy);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      if (it.color !== undefined) mesh.setColorAt(k, col.setHex(it.color));
    });
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    scene.add(mesh);
    return mesh;
  };

  const sidewalks = [];
  const buildings = [];
  const lamps = [];
  const trees = [];
  const parks = [];
  const lots = [];
  const sprayShops = [];
  const lotKeys = new Set(LOT_BLOCKS.map(([a, b]) => `${a},${b}`));

  for (let bi = 0; bi < N; bi++) {
    for (let bj = 0; bj < N; bj++) {
      const { x0, z0, x1, z1 } = blockBounds(bi, bj);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      sidewalks.push({ x: cx, z: cz });
      for (const [lx, lz] of [[x0 + 0.8, z0 + 0.8], [x1 - 0.8, z0 + 0.8], [x0 + 0.8, z1 - 0.8], [x1 - 0.8, z1 - 0.8]]) lamps.push({ x: lx, z: lz });

      const ix0 = x0 + SIDEWALK, iz0 = z0 + SIDEWALK, inner = BLOCK - SIDEWALK * 2;
      if (lotKeys.has(`${bi},${bj}`)) {
        // Paint shop: garage on the north half, open forecourt facing the south road
        const gz1 = iz0 + 18;
        buildings.push({ cx, cz: (iz0 + gz1) / 2, w: inner, d: gz1 - iz0, h: 9, color: 0x3d3d55, windows: false });
        lots.push({ x0, z0, x1, z1, signZ: gz1 + 0.05, cx });
        sprayShops.push(new THREE.Vector3(cx, CURB, gz1 + 9));
        continue;
      }

      const dist = Math.hypot(cx, cz) / HALF;
      if (rng.next() < 0.1 && dist > 0.25) {
        parks.push({ x0: ix0, z0: iz0, x1: ix0 + inner, z1: iz0 + inner });
        for (let k = 0; k < 9; k++) trees.push({ x: ix0 + rng.range(3, inner - 3), z: iz0 + rng.range(3, inner - 3), s: rng.range(0.8, 1.3) });
        continue;
      }

      const f = 1 - Math.min(1, dist);
      const height = () => rng.range(9, 22) + f * f * rng.range(25, 95);
      const r = rng.next();
      let parts;
      if (r < 0.22 && dist < 0.55) parts = [[0, 0, 1, 1]];
      else if (r < 0.55) parts = [[0, 0, 0.5, 1], [0.5, 0, 1, 1]];
      else parts = [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]];
      if (rng.next() < 0.5) parts = parts.map(([a, b, c, d]) => [b, a, d, c]);
      for (const [u0, v0, u1, v1] of parts) {
        const inset = rng.range(0.8, 2.2);
        const bx0 = ix0 + u0 * inner + inset, bx1 = ix0 + u1 * inner - inset;
        const bz0 = iz0 + v0 * inner + inset, bz1 = iz0 + v1 * inner - inset;
        buildings.push({ cx: (bx0 + bx1) / 2, cz: (bz0 + bz1) / 2, w: bx1 - bx0, d: bz1 - bz0, h: height(), color: rng.pick(PALETTE), windows: true });
      }
    }
  }

  // Sidewalk slabs
  instanced(new THREE.BoxGeometry(BLOCK, CURB, BLOCK), new THREE.MeshStandardMaterial({ color: 0x4a4e5c, roughness: 0.9 }), sidewalks, (it, o) => {
    o.position.set(it.x, CURB / 2, it.z);
  }, { receive: true });

  // Buildings
  const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  for (const b of buildings) addCollider({ minX: b.cx - b.w / 2, maxX: b.cx + b.w / 2, minZ: b.cz - b.d / 2, maxZ: b.cz + b.d / 2, h: b.h + CURB });
  const windowMat = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.15, emissive: 0xffe2b0, emissiveMap: windowTexture(), emissiveIntensity: 1 });
  const plainMat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  const place = (b, o) => { o.position.set(b.cx, CURB, b.cz); o.scale.set(b.w, b.h, b.d); };
  instanced(boxGeo, windowMat, buildings.filter((b) => b.windows), place, { cast: true, receive: true });
  instanced(boxGeo, plainMat, buildings.filter((b) => !b.windows), place, { cast: true, receive: true });
  const neon = [0xff4fa3, 0x4fe3ff, 0xffd34f, 0x8a7dff];
  instanced(new THREE.BoxGeometry(1, 0.6, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), buildings.filter((b) => b.windows).map((b) => ({ ...b, color: rng.pick(neon) })), (b, o) => {
    o.position.set(b.cx, CURB + b.h + 0.3, b.cz);
    o.scale.set(b.w * 0.3, 1, b.d * 0.3);
  });

  // Parks
  const grass = new THREE.MeshStandardMaterial({ color: 0x24543a, roughness: 1 });
  for (const p of parks) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.x1 - p.x0, p.z1 - p.z0), grass);
    m.rotation.x = -Math.PI / 2;
    m.position.set((p.x0 + p.x1) / 2, CURB + 0.01, (p.z0 + p.z1) / 2);
    m.receiveShadow = true;
    scene.add(m);
  }
  for (const t of trees) addCollider({ minX: t.x - 0.5, maxX: t.x + 0.5, minZ: t.z - 0.5, maxZ: t.z + 0.5, h: 6 });
  instanced(new THREE.CylinderGeometry(0.25, 0.35, 2.4, 6).translate(0, 1.2, 0), new THREE.MeshStandardMaterial({ color: 0x5a3d2b }), trees, (t, o) => {
    o.position.set(t.x, CURB, t.z);
    o.scale.setScalar(t.s);
  }, { cast: true });
  instanced(new THREE.ConeGeometry(1.9, 4.2, 7).translate(0, 4.2, 0), new THREE.MeshStandardMaterial({ color: 0x2f8f5b, flatShading: true }), trees, (t, o) => {
    o.position.set(t.x, CURB, t.z);
    o.scale.setScalar(t.s);
  }, { cast: true });

  // Paint-shop signs (canvas text, no font files)
  for (const l of lots) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(18, 3), new THREE.MeshBasicMaterial({ map: textTexture('QUICK PAINT', '#2bdc58'), transparent: true }));
    sign.position.set(l.cx, 7, l.signZ);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(12, 5), new THREE.MeshBasicMaterial({ color: 0x0d0f18 }));
    door.position.set(l.cx, CURB + 2.5, l.signZ);
    scene.add(sign, door);
  }

  // Road markings: dashed centre lines + crosswalks
  const dashes = [];
  for (let k = 0; k <= N; k++) {
    const L = nodeCoord(k);
    for (let sgi = 0; sgi < N; sgi++) {
      const a = nodeCoord(sgi) + ROAD / 2, b = nodeCoord(sgi + 1) - ROAD / 2;
      for (let t = a + 3; t < b - 3; t += 6) {
        dashes.push({ x: L, z: t + 1.5, r: 0 });
        dashes.push({ x: t + 1.5, z: L, r: Math.PI / 2 });
      }
    }
  }
  instanced(new THREE.PlaneGeometry(0.3, 3), new THREE.MeshBasicMaterial({ color: 0xd9b23a }), dashes, (d, o) => {
    o.position.set(d.x, 0.02, d.z);
    o.rotation.set(-Math.PI / 2, 0, d.r);
  });
  const stripes = [];
  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= N; j++) {
      const x = nodeCoord(i), z = nodeCoord(j);
      for (let d = 0; d < 4; d++) {
        if (!inGrid(i + DIRS[d][0], j + DIRS[d][1])) continue;
        const [dx, dz] = DIRS[d];
        const cxw = x + dx * (ROAD / 2 + 1.6), czw = z + dz * (ROAD / 2 + 1.6);
        for (let s2 = -6; s2 <= 6; s2 += 1.5) stripes.push({ x: cxw + dz * s2, z: czw + dx * s2, r: dx !== 0 ? Math.PI / 2 : 0 });
      }
    }
  }
  instanced(new THREE.PlaneGeometry(0.7, 2.8), new THREE.MeshBasicMaterial({ color: 0xbfc4d6 }), stripes, (d, o) => {
    o.position.set(d.x, 0.02, d.z);
    o.rotation.set(-Math.PI / 2, 0, d.r);
  });

  // Street lamps (emissive only: real lights would be too expensive)
  instanced(new THREE.CylinderGeometry(0.1, 0.12, 6, 6).translate(0, 3, 0), new THREE.MeshStandardMaterial({ color: 0x2c3040 }), lamps, (l, o) => o.position.set(l.x, CURB, l.z));
  instanced(new THREE.BoxGeometry(0.6, 0.25, 0.6), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), lamps, (l, o) => o.position.set(l.x, CURB + 6.1, l.z));

  // Glowing world edge
  const rim = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(LIMIT * 2, 4, LIMIT * 2)),
    new THREE.LineBasicMaterial({ color: 0xff4fd8 })
  );
  rim.position.y = 2;
  scene.add(rim);

  // Curb-side parking spots
  const parkingSpots = [];
  for (let k = 0; k < 120 && parkingSpots.length < 60; k++) {
    const alongX = rng.next() < 0.5;
    const line = rng.int(1, N - 1);
    const seg = rng.int(0, N - 1);
    const side = rng.next() < 0.5 ? 1 : -1;
    const t = nodeCoord(seg) + CELL / 2 + rng.range(-14, 14);
    const off = nodeCoord(line) + side * 6.4;
    const spot = alongX
      ? { x: t, z: off, heading: side > 0 ? -Math.PI / 2 : Math.PI / 2 }
      : { x: off, z: t, heading: side > 0 ? 0 : Math.PI };
    if (parkingSpots.every((o) => Math.hypot(o.x - spot.x, o.z - spot.z) > 9)) parkingSpots.push(spot);
  }

  return { sun, sprayShops, parkingSpots, parks, lots };
}

function windowTexture() {
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 64, 128);
  const r = makeRng(7);
  for (let y = 4; y < 128; y += 8) {
    for (let x = 4; x < 64; x += 8) {
      if (r.next() < 0.45) {
        const v = Math.floor(120 + r.next() * 135);
        g.fillStyle = `rgb(${v},${v},${Math.floor(v * 0.8)})`;
        g.fillRect(x, y, 4, 4);
      }
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  return t;
}

export function textTexture(text, color) {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 86;
  const g = cv.getContext('2d');
  g.font = '900 64px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color;
  g.shadowBlur = 18;
  g.fillStyle = color;
  g.fillText(text, 256, 46);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
