import * as THREE from 'three';
import { N, DIRS, nodeCoord, nearestNode, inGrid, randomSidewalkPoint, lanePoint } from './city.js';

// Jobs: three offers sit on the map as yellow markers. Walk or drive into one.
export const JOB_INFO = {
  getaway: { title: 'Getaway Driver', needCar: true, pitch: 'Pick up the crew, then reach the safehouse. The cops are already coming.' },
  boost: { title: 'Boost a Ride', needCar: false, pitch: 'A client wants a gold sports car. Steal it and bring it to the paint shop in one piece.' },
  race: { title: 'Street Race', needCar: true, pitch: 'Hit every checkpoint before the clock runs out.' },
};
const TYPES = Object.keys(JOB_INFO);

function makeMarker(scene, color, height) {
  const g = new THREE.Group();
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(1.8, 1.8, height, 16, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide })
  );
  column.position.y = height / 2;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 3.4, 32),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.25;
  const icon = new THREE.Mesh(new THREE.OctahedronGeometry(0.9), new THREE.MeshBasicMaterial({ color }));
  icon.position.y = 3;
  g.add(column, ring, icon);
  g.userData = { ring, icon };
  scene.add(g);
  return g;
}

const d2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class Jobs {
  constructor(scene, rng, city) {
    this.scene = scene;
    this.rng = rng;
    this.city = city;
    this.offers = [];
    this.active = null;
    this.targetMarker = makeMarker(scene, 0xff4fd8, 140);
    this.targetMarker.visible = false;
    this.clock = 0;
  }

  init(center) {
    for (const o of this.offers) this.scene.remove(o.marker);
    this.offers = [];
    while (this.offers.length < 3) this.addOffer(center);
  }

  addOffer(center) {
    const used = this.offers.map((o) => o.type);
    const free = TYPES.filter((t) => !used.includes(t));
    const type = this.rng.pick(free.length ? free : TYPES);
    let pos;
    for (let k = 0; k < 20; k++) {
      pos = randomSidewalkPoint(this.rng, center, 35, 200);
      if (this.offers.every((o) => d2d(o.pos, pos) > 60)) break;
    }
    const marker = makeMarker(this.scene, 0xffd34f, 45);
    marker.position.copy(pos);
    marker.visible = !this.active;
    this.offers.push({ type, pos, marker });
  }

  get target() {
    if (!this.active) return null;
    return this.active.target;
  }

  /** ctx: { playerPos, car, stars, police, spawnMissionCar(), removeCar(v), say(), reward(), event() } */
  update(dt, ctx) {
    this.clock += dt;
    for (const o of this.offers) {
      o.marker.userData.icon.rotation.y += dt * 2;
      o.marker.userData.icon.position.y = 3 + Math.sin(this.clock * 3) * 0.3;
    }
    const tm = this.targetMarker;
    tm.userData.icon.rotation.y += dt * 2;
    const s = 1 + Math.sin(this.clock * 5) * 0.1;
    tm.userData.ring.scale.set(s, s, s);

    if (!this.active) {
      let prompt = '';
      for (const o of this.offers) {
        const d = d2d(o.pos, ctx.playerPos);
        const info = JOB_INFO[o.type];
        if (d < 4.5) {
          if (info.needCar && !ctx.car) prompt = `${info.title}: you need a car for this job`;
          else {
            this.start(o, ctx);
            return '';
          }
        } else if (d < 16) prompt = `${info.title} (job): move into the marker`;
      }
      return prompt;
    }

    const a = this.active;
    a.timer -= dt;
    if (a.timer <= 0) return this.fail(ctx, 'Out of time');
    let prompt = '';
    if (a.type === 'getaway') {
      if (!ctx.car) prompt = 'Your crew needs a ride: get in a car!';
      else if (ctx.car.ai === 'wrecked') return this.fail(ctx, 'Getaway car wrecked');
      else if (d2d(ctx.car.pos, a.target) < 8) return this.complete(ctx, 500 + 150 * ctx.stars);
    } else if (a.type === 'boost') {
      if (a.car.ai === 'wrecked') return this.fail(ctx, 'The gold car got wrecked');
      if (ctx.car === a.car) {
        if (a.stage === 'steal') {
          a.stage = 'deliver';
          a.timer = Math.max(a.timer, 150);
          ctx.say('Got it! Deliver it to the paint shop. Every scratch costs you.', '#ffd34f');
        }
        a.target = a.garage;
        if (d2d(a.car.pos, a.garage) < 7) {
          const pay = 300 + Math.round((700 * a.car.health) / a.car.spec.hp);
          ctx.removeCar(a.car);
          return this.complete(ctx, pay);
        }
      } else {
        a.target = a.car.pos;
        if (a.stage === 'deliver') prompt = 'Get back in the gold car';
      }
    } else if (a.type === 'race') {
      if (!ctx.car) prompt = 'Get back in a car!';
      else if (d2d(ctx.car.pos, a.target) < 10) {
        a.idx++;
        ctx.event('checkpoint', { idx: a.idx });
        if (a.idx >= a.cps.length) return this.complete(ctx, 300 + Math.round(a.timer * 15));
        a.target = a.cps[a.idx];
        ctx.say(`Checkpoint ${a.idx}/${a.cps.length}`, '#ff4fd8', 1);
      }
    }
    tm.visible = true;
    tm.position.set(a.target.x, 0, a.target.z);
    return prompt;
  }

  start(o, ctx) {
    this.offers.splice(this.offers.indexOf(o), 1);
    this.scene.remove(o.marker);
    for (const other of this.offers) other.marker.visible = false;
    const a = { type: o.type, title: JOB_INFO[o.type].title, stage: 'go' };
    if (o.type === 'getaway') {
      a.target = this.farLanePoint(ctx.playerPos, 230);
      a.timer = 150;
      a.objective = 'Reach the safehouse (pink marker)';
      ctx.police.crime(0, 2);
      ctx.say('The crew is in. Floor it!', '#ff4fd8');
    } else if (o.type === 'boost') {
      const spots = this.city.parkingSpots.filter((p) => Math.hypot(p.x - ctx.playerPos.x, p.z - ctx.playerPos.z) > 140);
      const spot = this.rng.pick(spots.length ? spots : this.city.parkingSpots);
      a.car = ctx.spawnMissionCar(spot);
      a.stage = 'steal';
      a.target = a.car.pos;
      a.garage = this.city.sprayShops.slice().sort((p, q) => d2d(q, spot) - d2d(p, spot))[0];
      a.timer = 240;
      a.objective = 'Steal the gold sports car, then bring it to the paint shop';
      ctx.say('Find the gold sports car on your map.', '#ffd34f');
    } else {
      a.cps = this.raceRoute(ctx.playerPos);
      a.idx = 0;
      a.target = a.cps[0];
      let dist = d2d(ctx.playerPos, a.cps[0]);
      for (let k = 1; k < a.cps.length; k++) dist += d2d(a.cps[k - 1], a.cps[k]);
      a.timer = Math.round(dist / 21 + 12);
      a.objective = `Hit all ${a.cps.length} checkpoints`;
      ctx.say('Race! Go, go, go!', '#ff4fd8');
    }
    this.active = a;
    ctx.event('job_start', { type: o.type });
    return '';
  }

  complete(ctx, pay) {
    ctx.reward(pay, this.active.title);
    ctx.event('job_done', { type: this.active.type, pay });
    this.finish(ctx);
    return '';
  }

  fail(ctx, reason) {
    if (!this.active) return '';
    ctx.say(`Job failed: ${reason}`, '#ff5c7a');
    ctx.event('job_fail', { type: this.active.type, reason });
    this.finish(ctx);
    return '';
  }

  finish(ctx) {
    if (this.active?.car) this.active.car.mission = false;
    this.active = null;
    this.targetMarker.visible = false;
    for (const o of this.offers) o.marker.visible = true;
    this.addOffer(ctx.playerPos);
  }

  farLanePoint(from, minD) {
    let best = null;
    for (let k = 0; k < 40; k++) {
      const i = this.rng.int(0, N), j = this.rng.int(0, N);
      const dirs = [0, 1, 2, 3].filter((d) => inGrid(i + DIRS[d][0], j + DIRS[d][1]));
      const p = lanePoint(i, j, this.rng.pick(dirs), 24);
      best = p;
      if (d2d(p, from) >= minD) break;
    }
    return best;
  }

  raceRoute(from) {
    let i = nearestNode(from.x), j = nearestNode(from.z);
    let lastDir = -1;
    const cps = [];
    while (cps.length < 7) {
      const dirs = [0, 1, 2, 3].filter((d) => d !== (lastDir + 2) % 4 && inGrid(i + DIRS[d][0], j + DIRS[d][1]));
      const d = this.rng.pick(dirs);
      let steps = this.rng.int(1, 2);
      while (steps > 1 && !inGrid(i + DIRS[d][0] * steps, j + DIRS[d][1] * steps)) steps--;
      i += DIRS[d][0] * steps;
      j += DIRS[d][1] * steps;
      lastDir = d;
      cps.push(new THREE.Vector3(nodeCoord(i), 0, nodeCoord(j)));
    }
    return cps;
  }
}
