import { N, ROAD, LIMIT, nodeCoord } from './city.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(city) {
    this.city = city;
    this.el = {
      cash: $('cash'), stars: $('stars'), health: $('health-fill'), carBar: $('carbar'), car: $('car-fill'),
      job: $('job'), jobTitle: $('job-title'), jobObj: $('job-obj'), jobTimer: $('job-timer'),
      prompt: $('prompt'), message: $('message'), radio: $('radio'), heat: $('heat-status'),
      arrest: $('arrest'), arrestFill: $('arrest-fill'),
    };
    this.map = $('minimap');
    this.g = this.map.getContext('2d');
    this.cache = {};
    this.msgTimer = 0;
    this.shownCash = null;
  }

  set(key, el, value, prop = 'textContent') {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    el[prop] = value;
  }

  say(text, color = '#fff', time = 2.6) {
    const m = this.el.message;
    m.textContent = text;
    m.style.color = color;
    m.classList.remove('pop');
    void m.offsetWidth;
    m.classList.add('pop');
    this.msgTimer = time;
  }

  update(dt, d) {
    // Cash counter rolls toward the real value, like a slot machine
    if (this.shownCash === null) this.shownCash = d.cash;
    this.shownCash += (d.cash - this.shownCash) * Math.min(1, dt * 6);
    if (Math.abs(d.cash - this.shownCash) < 1) this.shownCash = d.cash;
    this.set('cash', this.el.cash, `$${Math.round(this.shownCash).toLocaleString('en-US').padStart(7, '0')}`);

    const blink = d.stars > 0 && d.copsNear && Math.floor(d.time * 3) % 2 === 0;
    let stars = '';
    for (let k = 0; k < 5; k++) stars += `<span class="${k < d.stars ? (blink ? 'on blink' : 'on') : ''}">★</span>`;
    this.set('stars', this.el.stars, stars, 'innerHTML');
    this.set('hp', this.el.health.style, `${Math.round(d.health)}%`, 'width');
    if (d.carHealth === null) this.el.carBar.classList.add('hidden');
    else {
      this.el.carBar.classList.remove('hidden');
      this.set('carhp', this.el.car.style, `${Math.round(d.carHealth * 100)}%`, 'width');
    }

    if (d.job) {
      this.el.job.classList.remove('hidden');
      this.set('jt', this.el.jobTitle, d.job.title);
      this.set('jo', this.el.jobObj, d.job.objective);
      const t = Math.max(0, d.job.timer);
      this.set('jtm', this.el.jobTimer, `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`);
      this.el.jobTimer.classList.toggle('low', t < 15);
    } else this.el.job.classList.add('hidden');

    this.set('prompt', this.el.prompt, d.prompt);
    this.el.radio.classList.toggle('hidden', !d.radio);

    let heat = '';
    if (d.stars > 0) heat = d.copsNear ? 'Cops on your tail!' : `Lying low… ${Math.round((d.evade / d.evadeNeeded) * 100)}%`;
    this.set('heat', this.el.heat, heat);

    this.el.arrest.classList.toggle('hidden', d.arrest <= 0.05);
    this.el.arrestFill.style.width = `${Math.min(100, (d.arrest / 2.2) * 100)}%`;

    if (this.msgTimer > 0) {
      this.msgTimer -= dt;
      if (this.msgTimer <= 0) this.el.message.classList.remove('pop');
    }
    this.drawMap(d);
  }

  drawMap(d) {
    const g = this.g, W = this.map.width, R = W / 2, S = 0.55;
    g.save();
    g.clearRect(0, 0, W, W);
    g.beginPath();
    g.arc(R, R, R - 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#1b2033';
    g.fillRect(0, 0, W, W);
    g.translate(R, R);
    g.rotate(d.heading);
    g.scale(S, S);
    g.translate(-d.px, -d.pz);

    g.fillStyle = '#245a3c';
    for (const p of this.city.parks) g.fillRect(p.x0, p.z0, p.x1 - p.x0, p.z1 - p.z0);
    g.strokeStyle = '#4b5372';
    g.lineWidth = ROAD;
    g.beginPath();
    for (let k = 0; k <= N; k++) {
      const c = nodeCoord(k);
      g.moveTo(c, -LIMIT);
      g.lineTo(c, LIMIT);
      g.moveTo(-LIMIT, c);
      g.lineTo(LIMIT, c);
    }
    g.stroke();
    g.strokeStyle = '#ff4fd8';
    g.lineWidth = 3;
    g.strokeRect(-LIMIT, -LIMIT, LIMIT * 2, LIMIT * 2);

    const dot = (x, z, r, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(x, z, r / S, 0, Math.PI * 2);
      g.fill();
    };
    for (const s of this.city.sprayShops) {
      g.fillStyle = '#2bdc58';
      g.fillRect(s.x - 6 / S, s.z - 6 / S, 12 / S, 12 / S);
    }
    for (const o of d.offers) dot(o.x, o.z, 6, '#ffd34f');
    const flash = Math.floor(d.time * 4) % 2 === 0;
    for (const c of d.cops) dot(c.x, c.z, 4.5, flash ? '#ff2a4a' : '#3a6bff');
    g.restore();

    // Objective: drawn on the map, or clamped to the rim when off-screen
    if (d.target) {
      const dx = d.target.x - d.px, dz = d.target.z - d.pz;
      const c = Math.cos(d.heading), s = Math.sin(d.heading);
      let x = (dx * c - dz * s) * S, y = (dx * s + dz * c) * S;
      const l = Math.hypot(x, y);
      const edge = R - 10;
      if (l > edge) { x = (x / l) * edge; y = (y / l) * edge; }
      g.fillStyle = '#ff4fd8';
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(R + x, R + y, 7, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    // Player arrow: the map is aligned with the camera, the arrow shows facing
    g.save();
    g.translate(R, R);
    g.rotate(d.arrow);
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(0, -9);
    g.lineTo(6, 7);
    g.lineTo(0, 3);
    g.lineTo(-6, 7);
    g.closePath();
    g.fill();
    g.restore();
  }
}
