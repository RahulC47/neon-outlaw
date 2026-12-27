// Record one episode of a trained (or partly trained) RL driving policy as a dataset run.
// Used by agent/run.mjs (brain "rl"). Each run loads one saved skill stage (checkpoint).

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export const RL_INDEX_HEADER = 'run_id,policy_iter,policy_env_steps,stage_mean_return,seed,started_at,return,checkpoints,route_len,outcome,seconds,avg_speed_kmh,damage,wall_or_car_hits,ped_hits,decisions,frames,frames_asset';

export function listCheckpoints(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^iter_\d+\.json$/.test(f)).sort().map((f) => join(dir, f));
}

export function ensureRlDataset(dir) {
  mkdirSync(join(dir, 'runs'), { recursive: true });
  const idx = join(dir, 'index.csv');
  if (!existsSync(idx)) writeFileSync(idx, RL_INDEX_HEADER + '\n');
}

export async function recordRlRun({ browser, url, ckptFile, outDir, seed, fps = 2 }) {
  const ck = JSON.parse(readFileSync(ckptFile, 'utf8'));
  const runId = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_rl_iter${String(ck.iter).padStart(4, '0')}`;
  const dir = join(outDir, 'runs', runId);
  const frameDir = join(dir, 'frames');
  mkdirSync(frameDir, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${url}?seed=${seed}`);
  await page.waitForFunction(() => window.__rl);
  const startedAt = new Date().toISOString();
  const res = await page.evaluate(([w, s, f]) => {
    window.__rl.init(s);
    return window.__rl.rollout(w, 5000, { record: true, fps: f, stopAtEpisodeEnd: true });
  }, [ck.weights, seed, fps]);
  await ctx.close();

  let frames = 0;
  for (const f of res.frames) {
    writeFileSync(join(frameDir, `${String(frames).padStart(6, '0')}.jpg`), Buffer.from(f.slice(f.indexOf(',') + 1), 'base64'));
    frames++;
  }
  const rows = res.trace.map((tr, k) => ({
    step: k, t: tr.t, obs: res.obs[k], action_raw: res.act[k], action: tr.action, reward: tr.reward, done: tr.done, outcome: tr.outcome,
    state: { x: tr.x, z: tr.z, heading: tr.heading, speed: tr.speed, health: tr.health, checkpoint: tr.checkpoint, target: tr.target },
    frame: tr.frame,
  }));
  const ep = res.episodes[0] || null;
  const meta = {
    run_id: runId,
    dataset: 'neon-outlaw-rl',
    data_type: 'synthetic AI-agent gameplay (reinforcement-learning policy, not human players)',
    agent: {
      kind: 'rl-policy', algo: ck.algo, policy_iter: ck.iter, policy_env_steps: ck.env_steps,
      stage_training_stats: ck.stats, network: { pi: ck.pi_sizes, v: ck.v_sizes, activation: 'tanh', gaussian_actions: true },
      checkpoint: `agent/rl/checkpoints/${ckptFile.split(/[\\/]/).pop()}`, sampling: 'stochastic (as during training)',
    },
    task: 'drive a sedan through 8 intersections (checkpoints) quickly without hitting walls, cars or pedestrians; police and jobs off',
    game: { name: 'Neon Outlaw', city_seed: 77031, run_seed: seed },
    settings: { decision_hz: ck.decision_hz, action_repeat: ck.action_repeat, frame_fps: fps, frame_size: [640, 360], obs_size: ck.obs_size },
    started_at: startedAt,
    episode: ep,
    decisions: rows.length,
    frames,
    frames_asset: frames ? 'local (not uploaded)' : null,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  writeFileSync(join(dir, 'steps.jsonl.gz'), gzipSync(rows.map((r) => JSON.stringify(r)).join('\n') + '\n'));
  return { runId, dir, frameDir, frames, meta };
}

export function appendRlIndex(outDir, meta, framesAsset) {
  const e = meta.episode || {};
  const a = meta.agent;
  const row = [meta.run_id, a.policy_iter, a.policy_env_steps, a.stage_training_stats?.mean_return ?? '', meta.game.run_seed, meta.started_at,
    e.return, e.checkpoints, e.route_len, e.outcome, e.seconds, e.avg_speed_kmh, e.damage, e.wall_or_car_hits, e.ped_hits, meta.decisions, meta.frames, framesAsset];
  writeFileSync(join(outDir, 'index.csv'), readFileSync(join(outDir, 'index.csv'), 'utf8') + row.join(',') + '\n');
}

export function regenerateRlStats(outDir) {
  const lines = readFileSync(join(outDir, 'index.csv'), 'utf8').trim().split(/\r?\n/);
  const head = lines.shift().split(',');
  const recs = lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [head[i], v])));
  const by = new Map();
  for (const r of recs) { const k = +r.policy_iter; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const avg = (arr, k) => arr.reduce((s, r) => s + +r[k], 0) / arr.length;
  const pct = (arr, v) => Math.round((100 * arr.filter((r) => r.outcome === v).length) / arr.length);
  let md = '| Skill stage (training iteration) | Experience (env steps) | Episodes | Mean return | Checkpoints (of 8) | Finished | Crashed | Stuck | Avg speed km/h |\n|---|---|---|---|---|---|---|---|---|\n';
  for (const [k, arr] of [...by.entries()].sort((a, b) => a[0] - b[0])) {
    md += `| ${k} | ${arr[0].policy_env_steps} | ${arr.length} | ${avg(arr, 'return').toFixed(2)} | ${avg(arr, 'checkpoints').toFixed(1)} | ${pct(arr, 'finished')}% | ${pct(arr, 'wrecked')}% | ${pct(arr, 'stuck')}% | ${avg(arr, 'avg_speed_kmh').toFixed(1)} |\n`;
  }
  const totalH = recs.reduce((s, r) => s + +r.seconds, 0) / 3600;
  const readme = join(outDir, 'README.md');
  if (!existsSync(readme)) return;
  const txt = readFileSync(readme, 'utf8').replace(/<!-- STATS:START -->[\s\S]*<!-- STATS:END -->/, `<!-- STATS:START -->\n_Updated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by agent/run.mjs_\n\n**${recs.length} episodes**, **${totalH.toFixed(2)} hours** of driving, **${recs.reduce((s, r) => s + +r.decisions, 0)} decisions**, **${recs.reduce((s, r) => s + +r.frames, 0)} frames**.\n\n${md}<!-- STATS:END -->`);
  writeFileSync(readme, txt);
}
