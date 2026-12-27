#!/usr/bin/env node
// Train a PPO driving agent on Neon Outlaw. Each worker is a headless browser page
// running the real game; the policy runs in-page and the update runs here.
//
// node agent/rl/train.mjs [--iters 200] [--workers 10] [--steps 1024] [--resume]
// Checkpoints (policy at each skill stage) go to agent/rl/checkpoints/.

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, appendFileSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { PPO, initWeights } from './ppo.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CKPT = join(ROOT, 'agent', 'rl', 'checkpoints');
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);
const O = {
  iters: +opt('iters', 200),
  workers: +opt('workers', 10),
  steps: +opt('steps', 1024),
  lr: +opt('lr', 3e-4),
  seed: +opt('seed', 1),
  resume: flag('resume'),
  noBuild: flag('no-build'),
};
// skill stages to keep: early iterations are dense so the beginner phase is captured
const KEEP = new Set([0, 1, 2, 3, 5, 8, 12, 16, 20, 25, 30, 40, 50, 60, 75, 90, 110, 130, 150, 175, 200, 250, 300, 400, 500]);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function serve(dir) {
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  return new Promise((res) => {
    const s = createServer((q, r) => {
      let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = join(dir, p);
      if (!f.startsWith(dir) || !existsSync(f)) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
      r.end(readFileSync(f));
    }).listen(0, '127.0.0.1', () => res(s));
  });
}

function saveCheckpoint(iter, envSteps, ppo, stats, meta) {
  mkdirSync(CKPT, { recursive: true });
  const f = join(CKPT, `iter_${String(iter).padStart(4, '0')}.json`);
  writeFileSync(f, JSON.stringify({ iter, env_steps: envSteps, stats, ...meta, weights: Array.from(ppo.w, (x) => +x.toPrecision(7)) }));
  return f;
}

async function main() {
  // build into its own folder so a running data generator (which serves dist/) is not disturbed
  const DIST = join(ROOT, 'dist-rl');
  if (!O.noBuild) { log('building game...'); execFileSync(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error', '--outDir', DIST, '--emptyOutDir'], { cwd: ROOT, stdio: 'inherit' }); }
  const server = await serve(DIST);
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ channel: process.env.AGENT_BROWSER || 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
  const pages = [];
  for (let k = 0; k < O.workers; k++) {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 180 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => log(`worker ${k} error:`, e.message));
    await page.goto(`${url}?seed=${O.seed * 1000 + k}`);
    await page.waitForFunction(() => window.__rl);
    await page.evaluate((s) => window.__rl.init(s), O.seed * 7919 + k);
    pages.push(page);
  }
  const dims = await pages[0].evaluate(() => ({ PI: window.__rl.PI_SIZES, V: window.__rl.V_SIZES, A: window.__rl.ACT_SIZE, R: window.__rl.ACTION_REPEAT }));

  let iter = 0, envSteps = 0;
  let weights = initWeights(dims.PI, dims.V, dims.A, O.seed);
  if (O.resume && existsSync(CKPT)) {
    const last = readdirSync(CKPT).filter((f) => /^iter_\d+\.json$/.test(f)).sort().at(-1);
    if (last) {
      const c = JSON.parse(readFileSync(join(CKPT, last), 'utf8'));
      weights = Float64Array.from(c.weights);
      iter = c.iter + 1;
      envSteps = c.env_steps;
      log('resumed from', last);
    }
  }
  const ppo = new PPO({ piSizes: dims.PI, vSizes: dims.V, actSize: dims.A, weights, lr: O.lr, seed: O.seed });
  const meta = { algo: 'PPO', obs_size: dims.PI[0], act_size: dims.A, pi_sizes: dims.PI, v_sizes: dims.V, action_repeat: dims.R, decision_hz: 60 / dims.R, workers: O.workers, steps_per_worker: O.steps };
  const progress = join(CKPT, 'progress.csv');
  mkdirSync(CKPT, { recursive: true });
  if (!existsSync(progress)) writeFileSync(progress, 'iter,env_steps,episodes,mean_return,mean_checkpoints,finish_rate,crash_rate,stuck_rate,avg_speed_kmh,policy_std,approx_kl,clip_frac,seconds\n');

  for (; iter < O.iters; iter++) {
    const t0 = Date.now();
    const w = Array.from(ppo.w);
    const batches = await Promise.all(pages.map((p) => p.evaluate(([ww, n]) => window.__rl.rollout(ww, n), [w, O.steps])));
    const tRoll = Date.now() - t0;
    const eps = batches.flatMap((b) => b.episodes);
    const m = (f) => (eps.length ? eps.reduce((s, e) => s + f(e), 0) / eps.length : 0);
    const stats = {
      episodes: eps.length,
      mean_return: +m((e) => e.return).toFixed(3),
      mean_checkpoints: +m((e) => e.checkpoints).toFixed(2),
      finish_rate: +m((e) => (e.outcome === 'finished' ? 1 : 0)).toFixed(3),
      crash_rate: +m((e) => (e.outcome === 'wrecked' ? 1 : 0)).toFixed(3),
      stuck_rate: +m((e) => (e.outcome === 'stuck' ? 1 : 0)).toFixed(3),
      avg_speed_kmh: +m((e) => e.avg_speed_kmh).toFixed(1),
    };
    // save the policy that produced this batch (skill stage = before this update)
    if (KEEP.has(iter)) saveCheckpoint(iter, envSteps, ppo, stats, meta);
    const u = ppo.update(batches);
    envSteps += u.samples;
    const std = Array.from(ppo.w.subarray(ppo.piN, ppo.piN + dims.A), (x) => Math.exp(x).toFixed(2)).join('/');
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    appendFileSync(progress, [iter, envSteps, stats.episodes, stats.mean_return, stats.mean_checkpoints, stats.finish_rate, stats.crash_rate, stats.stuck_rate, stats.avg_speed_kmh, std, u.approx_kl.toFixed(4), u.clip_frac.toFixed(3), secs].join(',') + '\n');
    log(`iter ${iter} | steps ${envSteps} | eps ${stats.episodes} | return ${stats.mean_return} | cps ${stats.mean_checkpoints}/8 | finish ${(stats.finish_rate * 100).toFixed(0)}% | stuck ${(stats.stuck_rate * 100).toFixed(0)}% | ${stats.avg_speed_kmh} km/h | std ${std} | kl ${u.approx_kl.toFixed(4)} | ${secs}s (rollout ${(tRoll / 1000).toFixed(1)}s)`);
  }
  saveCheckpoint(iter, envSteps, ppo, {}, { ...meta, final: true });
  await browser.close();
  server.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
