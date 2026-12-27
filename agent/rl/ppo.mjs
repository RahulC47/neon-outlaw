// Minimal PPO (clipped surrogate, GAE, Adam) for small MLPs, in plain JavaScript.
// Weight layout matches src/rl.js: [pi MLP][logstd][value MLP], each layer W (out x in, row-major) then b.

export function mlpSize(sizes) {
  let n = 0;
  for (let l = 0; l < sizes.length - 1; l++) n += sizes[l] * sizes[l + 1] + sizes[l + 1];
  return n;
}

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function initMlp(w, off, sizes, rnd, lastGain) {
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, rnd()))) * Math.cos(2 * Math.PI * rnd());
  for (let l = 0; l < sizes.length - 1; l++) {
    const nin = sizes[l], nout = sizes[l + 1];
    const gain = l === sizes.length - 2 ? lastGain : Math.SQRT2;
    for (let k = 0; k < nin * nout; k++) w[off + k] = (gauss() * gain) / Math.sqrt(nin);
    off += nin * nout;
    for (let k = 0; k < nout; k++) w[off + k] = 0;
    off += nout;
  }
  return off;
}

export function initWeights(piSizes, vSizes, actSize, seed = 1, initLogStd = -0.3) {
  const n = mlpSize(piSizes) + actSize + mlpSize(vSizes);
  const w = new Float64Array(n);
  const rnd = makeRng(seed);
  let off = initMlp(w, 0, piSizes, rnd, 0.01);
  for (let a = 0; a < actSize; a++) w[off + a] = initLogStd;
  off += actSize;
  initMlp(w, off, vSizes, rnd, 1.0);
  return w;
}

// forward that keeps activations for backprop
export function forward(w, off, sizes, x) {
  const acts = [x];
  let h = x;
  for (let l = 0; l < sizes.length - 1; l++) {
    const nin = sizes[l], nout = sizes[l + 1];
    const out = new Float64Array(nout);
    const last = l === sizes.length - 2;
    for (let o = 0; o < nout; o++) {
      let sum = w[off + nin * nout + o];
      const row = off + o * nin;
      for (let i = 0; i < nin; i++) sum += w[row + i] * h[i];
      out[o] = last ? sum : Math.tanh(sum);
    }
    off += nin * nout + nout;
    acts.push(out);
    h = out;
  }
  return acts;
}

export function backward(w, g, off, sizes, acts, dOut) {
  // compute layer offsets
  const offs = [];
  let o0 = off;
  for (let l = 0; l < sizes.length - 1; l++) { offs.push(o0); o0 += sizes[l] * sizes[l + 1] + sizes[l + 1]; }
  let delta = dOut;
  for (let l = sizes.length - 2; l >= 0; l--) {
    const nin = sizes[l], nout = sizes[l + 1];
    const base = offs[l];
    const hin = acts[l];
    const dIn = l > 0 ? new Float64Array(nin) : null;
    for (let o = 0; o < nout; o++) {
      const d = delta[o];
      if (d === 0) continue;
      const row = base + o * nin;
      for (let i = 0; i < nin; i++) {
        g[row + i] += d * hin[i];
        if (dIn) dIn[i] += d * w[row + i];
      }
      g[base + nin * nout + o] += d;
    }
    if (dIn) for (let i = 0; i < nin; i++) dIn[i] *= 1 - hin[i] * hin[i]; // tanh'
    delta = dIn;
  }
}

export class PPO {
  constructor({ piSizes, vSizes, actSize, weights, lr = 3e-4, clip = 0.2, epochs = 8, minibatch = 1024, gamma = 0.99, lam = 0.95, entCoef = 0.002, vfCoef = 0.5, maxGradNorm = 0.5, seed = 7 }) {
    Object.assign(this, { piSizes, vSizes, actSize, lr, clip, epochs, minibatch, gamma, lam, entCoef, vfCoef, maxGradNorm });
    this.w = weights;
    this.piN = mlpSize(piSizes);
    this.vOff = this.piN + actSize;
    this.m = new Float64Array(this.w.length);
    this.v = new Float64Array(this.w.length);
    this.t = 0;
    this.rnd = makeRng(seed);
  }

  /** batches: [{obs, act, logp, val, rew, done, lastVal}] one per worker (time-ordered). */
  update(batches) {
    const S = [];
    for (const b of batches) {
      const T = b.rew.length;
      const adv = new Float64Array(T);
      let last = 0;
      for (let t = T - 1; t >= 0; t--) {
        const nextV = t === T - 1 ? b.lastVal : b.val[t + 1];
        const nonTerm = b.done[t] ? 0 : 1;
        const delta = b.rew[t] + this.gamma * nextV * nonTerm - b.val[t];
        last = delta + this.gamma * this.lam * nonTerm * last;
        adv[t] = last;
      }
      for (let t = 0; t < T; t++) S.push({ obs: b.obs[t], act: b.act[t], logp: b.logp[t], adv: adv[t], ret: adv[t] + b.val[t] });
    }
    // normalise advantages
    const mean = S.reduce((s, x) => s + x.adv, 0) / S.length;
    const std = Math.sqrt(S.reduce((s, x) => s + (x.adv - mean) ** 2, 0) / S.length) + 1e-8;
    for (const x of S) x.adv = (x.adv - mean) / std;

    const w = this.w, A = this.actSize, piS = this.piSizes, vS = this.vSizes;
    const g = new Float64Array(w.length);
    let stats = { pl: 0, vl: 0, kl: 0, clipFrac: 0, n: 0 };
    const idx = S.map((_, i) => i);
    for (let e = 0; e < this.epochs; e++) {
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(this.rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      for (let s0 = 0; s0 < idx.length; s0 += this.minibatch) {
        g.fill(0);
        const mb = idx.slice(s0, s0 + this.minibatch);
        const logstd = w.subarray(this.piN, this.piN + A);
        for (const k of mb) {
          const x = S[k];
          const obs = Float64Array.from(x.obs);
          // policy
          const pa = forward(w, 0, piS, obs);
          const mu = pa[pa.length - 1];
          let logp = 0;
          for (let a = 0; a < A; a++) {
            const z = (x.act[a] - mu[a]) / Math.exp(logstd[a]);
            logp += -0.5 * z * z - logstd[a] - 0.5 * Math.log(2 * Math.PI);
          }
          const ratio = Math.exp(logp - x.logp);
          const clipped = (x.adv >= 0 && ratio > 1 + this.clip) || (x.adv < 0 && ratio < 1 - this.clip);
          stats.pl += -Math.min(ratio * x.adv, Math.max(Math.min(ratio, 1 + this.clip), 1 - this.clip) * x.adv);
          stats.kl += x.logp - logp;
          stats.clipFrac += clipped ? 1 : 0;
          const dLogp = clipped ? 0 : -ratio * x.adv; // dLoss/dlogp
          if (dLogp !== 0) {
            const dMu = new Float64Array(A);
            for (let a = 0; a < A; a++) {
              const var_ = Math.exp(2 * logstd[a]);
              const diff = x.act[a] - mu[a];
              dMu[a] = dLogp * (diff / var_);
              g[this.piN + a] += dLogp * ((diff * diff) / var_ - 1);
            }
            backward(w, g, 0, piS, pa, dMu);
          }
          // value
          const va = forward(w, this.vOff, vS, obs);
          const vpred = va[va.length - 1][0];
          stats.vl += 0.5 * (vpred - x.ret) ** 2;
          backward(w, g, this.vOff, vS, va, Float64Array.of(this.vfCoef * (vpred - x.ret)));
          stats.n++;
        }
        const scale = 1 / mb.length;
        for (let a = 0; a < A; a++) g[this.piN + a] = g[this.piN + a] * scale - this.entCoef; // entropy bonus
        let norm = 0;
        for (let k = 0; k < g.length; k++) {
          if (k < this.piN || k >= this.piN + A) g[k] *= scale;
          norm += g[k] * g[k];
        }
        norm = Math.sqrt(norm);
        const gs = norm > this.maxGradNorm ? this.maxGradNorm / norm : 1;
        // Adam
        this.t++;
        const b1 = 0.9, b2 = 0.999, eps = 1e-8;
        const c1 = 1 - b1 ** this.t, c2 = 1 - b2 ** this.t;
        for (let k = 0; k < w.length; k++) {
          const gk = g[k] * gs;
          this.m[k] = b1 * this.m[k] + (1 - b1) * gk;
          this.v[k] = b2 * this.v[k] + (1 - b2) * gk * gk;
          w[k] -= (this.lr * (this.m[k] / c1)) / (Math.sqrt(this.v[k] / c2) + eps);
        }
        for (let a = 0; a < A; a++) w[this.piN + a] = Math.max(-2.5, Math.min(0.5, w[this.piN + a]));
      }
    }
    return { policy_loss: stats.pl / stats.n, value_loss: stats.vl / stats.n, approx_kl: stats.kl / stats.n, clip_frac: stats.clipFrac / stats.n, samples: S.length };
  }
}
