// Writes datasets/QUALITY.md: a quality report for both agent datasets.
// It measures how much new behaviour each run still adds (coverage), how
// different the personas really are, and how the RL skill stages compare, so
// a reader can judge the data without opening every run.
//
//   node agent/report.mjs            (agent/run.mjs also calls it after every run)

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function readCsv(file) {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const head = lines.shift().split(',');
  return lines.filter(Boolean).map((l) => {
    const v = l.split(',');
    return Object.fromEntries(head.map((h, i) => [h, v[i] ?? '']));
  });
}
const num = (v) => +v || 0;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const f1 = (x) => x.toFixed(1);
const f2 = (x) => x.toFixed(2);

// Each trace row is binned by map square (16 m), on foot or car type, wanted
// stars and speed (5 m/s steps). A run that adds few new bins mostly repeats
// situations the dataset already has.
function coverage(agentsDir, rows) {
  const cells = new Set();
  const bins = new Set();
  const perRun = [];
  for (const r of [...rows].sort((a, b) => a.run_id.localeCompare(b.run_id))) {
    const file = join(agentsDir, 'runs', r.run_id, 'trace.jsonl.gz');
    if (!existsSync(file)) continue;
    let fresh = 0;
    for (const line of gunzipSync(readFileSync(file)).toString('utf8').split('\n')) {
      if (!line) continue;
      const t = JSON.parse(line);
      const cell = `${Math.floor((t.x + 300) / 16)},${Math.floor((t.z + 300) / 16)}`;
      cells.add(cell);
      const bin = `${cell}|${t.in_car ? t.car_type : 'foot'}|${Math.min(t.stars, 5)}|${Math.floor(t.speed / 5)}`;
      if (!bins.has(bin)) { bins.add(bin); fresh++; }
    }
    perRun.push({ n: perRun.length + 1, cells: cells.size, bins: bins.size, fresh });
  }
  return perRun;
}

// Per-persona behaviour per game minute, plus each persona's nearest other
// persona (distance in standard deviations across personas).
const FEATURES = [
  ['crimes', 'Crimes/min', (r, m) => num(r.crimes) / m],
  ['carjacks', 'Carjacks/min', (r, m) => num(r.carjacks) / m],
  ['jobs', 'Jobs/min', (r, m) => num(r.jobs_done) / m],
  ['crashes', 'Crashes/min', (r, m) => num(r.crashes) / m],
  ['car', '% in car', (r) => num(r.pct_time_in_car)],
  ['stars', 'Max stars', (r) => num(r.max_stars)],
];
function personas(rows) {
  const by = {};
  for (const r of rows) {
    const m = Math.max(num(r.game_seconds), 1) / 60;
    (by[r.persona] ||= []).push(FEATURES.map(([, , fn]) => fn(r, m)));
  }
  const ids = Object.keys(by);
  const means = Object.fromEntries(ids.map((id) => [id, FEATURES.map((_, i) => mean(by[id].map((v) => v[i])))]));
  const sd = FEATURES.map((_, i) => {
    const xs = ids.map((id) => means[id][i]);
    const mu = mean(xs);
    return Math.sqrt(mean(xs.map((x) => (x - mu) ** 2))) || 1;
  });
  const dist = (a, b) => Math.sqrt(FEATURES.reduce((s, _, i) => s + ((means[a][i] - means[b][i]) / sd[i]) ** 2, 0) / FEATURES.length);
  return ids.map((id) => {
    let near = null;
    let d = Infinity;
    for (const o of ids) if (o !== id && dist(id, o) < d) { d = dist(id, o); near = o; }
    return { id, n: by[id].length, means: means[id], near, d };
  });
}

export function writeQualityReport({ root = ROOT, personaCapPerBrain = 0, rlCap = 0, rlStuckCap = 10 } = {}) {
  const agentsDir = join(root, 'datasets', 'neon-outlaw-agents');
  const rlDir = join(root, 'datasets', 'neon-outlaw-rl');
  const rows = readCsv(join(agentsDir, 'index.csv'));
  const rl = readCsv(join(rlDir, 'index.csv'));
  const out = [];
  const w = (s = '') => out.push(s);

  w('# Dataset quality report');
  w();
  w('**Both datasets are synthetic: every run was played by AI agents, not by human players.**');
  w();
  w(`_Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`agent/report.mjs\`. It is rewritten after every run, so the numbers always match the data in this repo._`);
  w();
  w('This report answers three questions a data buyer asks before using the data:');
  w('1. **Is more data still adding anything new?** See [Coverage](#coverage).');
  w('2. **Are the personas really different players?** See [Persona distinctness](#persona-distinctness).');
  w('3. **Does the RL data really go from beginner to expert?** See [RL skill stages](#rl-skill-stages).');
  w();

  // ---- size
  const gh = (a, k) => a.reduce((s, r) => s + num(r[k]), 0);
  w('## Size');
  w();
  w('| Dataset | Runs | Game hours | Decisions | Frames |');
  w('|---|---|---|---|---|');
  w(`| [Persona agents](neon-outlaw-agents/) (LLM and rules) | ${rows.length} | ${f1(gh(rows, 'game_seconds') / 3600)} | ${gh(rows, 'decisions')} | ${gh(rows, 'frames')} |`);
  w(`| [RL learning agents](neon-outlaw-rl/) | ${rl.length} | ${f1(gh(rl, 'seconds') / 3600)} | ${gh(rl, 'decisions')} | ${gh(rl, 'frames')} |`);
  w();

  // ---- completion targets
  if (personaCapPerBrain || rlCap) {
    const combos = {};
    for (const r of rows) combos[`${r.persona}|${r.brain}`] = (combos[`${r.persona}|${r.brain}`] || 0) + 1;
    const personaIds = [...new Set(rows.map((r) => r.persona))];
    const short = personaIds.flatMap((p) => ['llm', 'rules'].map((b) => [p, b, combos[`${p}|${b}`] || 0])).filter(([, , c]) => c < personaCapPerBrain);
    w('## Collection targets');
    w();
    w('Collection stops by itself once these targets are met, because the coverage numbers below show that more runs of the same agents would mostly repeat existing situations.');
    w();
    if (personaCapPerBrain) w(`- **Persona runs:** ${personaCapPerBrain} per persona per brain (LLM and rules), so ${personaCapPerBrain * 2} per persona. ${short.length ? `Still filling: ${short.map(([p, b, c]) => `${p}/${b} ${c}`).join(', ')}.` : '**Met.**'}`);
    if (rlCap) w(`- **RL episodes:** ${rlCap} per skill stage, or ${rlStuckCap} for a stage where every episode got stuck (an untrained policy that never moves; more copies add nothing).`);
    w();
  }

  // ---- coverage
  const cov = coverage(agentsDir, rows);
  w('## Coverage');
  w();
  w('Each 10 Hz trace row is put in a "situation bin": the 16 m map square it is in, whether the agent is on foot or which car type it drives, its wanted stars and its speed (5 m/s steps). The table shows how many bins the dataset had reached after each number of runs, and how many new bins one run added on average.');
  w();
  if (cov.length) {
    const q = 4;
    const size = Math.ceil(cov.length / q);
    w('| Runs | Map squares reached | Situation bins | New bins per run |');
    w('|---|---|---|---|');
    for (let i = 0; i < cov.length; i += size) {
      const part = cov.slice(i, i + size);
      const last = part[part.length - 1];
      w(`| ${part[0].n}–${last.n} | ${last.cells} | ${last.bins} | ${f1(mean(part.map((p) => p.fresh)))} |`);
    }
    const first = mean(cov.slice(0, size).map((p) => p.fresh));
    const lastQ = mean(cov.slice(-size).map((p) => p.fresh));
    w();
    w(`The newest runs add about ${pct(lastQ, first)}% as many new situations as the first ones did. The map itself is essentially covered: the last ${size} runs reached ${cov[cov.length - 1].cells - cov[Math.max(0, cov.length - size - 1)].cells} new map squares. This is why collection has a target instead of running forever.`);
    w();
  }

  // ---- personas
  const P = personas(rows);
  w('## Persona distinctness');
  w();
  w('Behaviour per game minute, averaged over each persona\'s runs. "Closest persona" is the persona whose averages are nearest, measured in standard deviations across personas. Below 0.5 means the two play much alike.');
  w();
  w(`| Persona | Runs | ${FEATURES.map(([, label]) => label).join(' | ')} | Closest persona |`);
  w(`|---|---|${FEATURES.map(() => '---').join('|')}|---|`);
  for (const p of P) w(`| ${p.id} | ${p.n} | ${p.means.map(f2).join(' | ')} | ${p.near} (${f2(p.d)}) |`);
  const similar = [...new Set(P.filter((p) => p.d < 0.5).map((p) => [p.id, p.near].sort().join(' and ')))];
  w();
  if (similar.length) w(`**Pairs that play much alike:** ${similar.join('; ')}. Treat each pair as close variants of one player type. Their LLM runs still differ in the reasons the agent gives.`);
  w();
  w('| Brain | Runs | Crimes/run | Jobs/run | Avg game min |');
  w('|---|---|---|---|---|');
  for (const b of ['llm', 'rules']) {
    const v = rows.filter((r) => r.brain === b);
    if (v.length) w(`| ${b} | ${v.length} | ${f1(mean(v.map((r) => num(r.crimes))))} | ${f2(mean(v.map((r) => num(r.jobs_done))))} | ${f1(mean(v.map((r) => num(r.game_seconds) / 60)))} |`);
  }
  w();

  // ---- RL
  const stages = {};
  for (const r of rl) (stages[num(r.policy_iter)] ||= []).push(r);
  w('## RL skill stages');
  w();
  w('One row per saved training stage. Iteration 0 is an untrained network; iteration 300 is the final policy.');
  w();
  w('| Training iteration | Episodes | Finished | Wrecked | Stuck | Avg speed (km/h) | Mean return |');
  w('|---|---|---|---|---|---|---|');
  for (const k of Object.keys(stages).map(Number).sort((a, b) => a - b)) {
    const v = stages[k];
    const c = (o) => v.filter((r) => r.outcome === o).length;
    w(`| ${k} | ${v.length} | ${pct(c('finished'), v.length)}% | ${pct(c('wrecked'), v.length)}% | ${pct(c('stuck'), v.length)}% | ${Math.round(mean(v.map((r) => num(r.avg_speed_kmh))))} | ${f1(mean(v.map((r) => num(r.return))))} |`);
  }
  w();

  // ---- limits
  w('## Known limits');
  w();
  w('- **Synthetic.** No human played these runs. Use them for agent research, testing and pre-training, and pair them with human play before drawing conclusions about people.');
  w('- **One city, one game build.** All runs use the same map; spawns, cash, goals and traffic vary per run.');
  w('- **Small local LLM.** LLM agents use a 4B-parameter model (`qwen3:4b-instruct`) through Ollama. Its persona role-play is approximate.');
  w('- **RL agents only drive.** They train on a route-driving task with police and jobs turned off, so their data covers driving skill, not the whole game.');
  w('- **Early RL stages are trivial.** Untrained stages (iterations 0–3) only get stuck, so they are capped at a few episodes each.');
  w();

  writeFileSync(join(root, 'datasets', 'QUALITY.md'), out.join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeQualityReport({ personaCapPerBrain: 30, rlCap: 30 });
  console.log('wrote datasets/QUALITY.md');
}
