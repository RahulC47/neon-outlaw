#!/usr/bin/env node
// Neon Outlaw AI-agent dataset generator.
//
// Plays the real game build in a headless browser. Every few seconds of game
// time it shows a local LLM what the player sees, the LLM answers in
// character as a persona, and an autopilot executes that choice with the
// persona's driving style. Each run is saved as a labeled dataset entry
// (decisions + 10 Hz input/state trace + frames) and optionally committed and
// pushed to GitHub, with frames uploaded as a GitHub Release asset.
//
// Usage: node agent/run.mjs [--hours 8] [--runs N] [--minutes 4] [--push]
//        [--personas kid_5,kid_8] [--model qwen3:4b-instruct]
//        [--provider ollama|openai] [--base-url http://127.0.0.1:11434]
//        [--forever] [--no-vary] [--out DIR] [--brain llm|rules|rl|mix] [--decision 3] [--fps 1] [--no-frames] [--headed]
//
// Brains: "llm" asks the language model every decision (slow, has in-character
// thoughts). "rules" picks actions from each persona's weighted rule table (no
// LLM, fast, no thoughts). "rl" replays a saved reinforcement-learning policy at a
// random skill stage (beginner to expert). "mix" rotates through all of them.
// See agent/README.md.

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync, statSync, appendFileSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { listCheckpoints, ensureRlDataset, recordRlRun, appendRlIndex, regenerateRlStats } from './rl/record.mjs';
import { writeQualityReport } from './report.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ARG = process.argv.indexOf('--out');
const DATASET = OUT_ARG > 0 ? resolve(process.argv[OUT_ARG + 1]) : join(ROOT, 'datasets', 'neon-outlaw-agents');
const RL_DATASET = OUT_ARG > 0 ? DATASET + '-rl' : join(ROOT, 'datasets', 'neon-outlaw-rl');
const RL_CKPTS = join(ROOT, 'agent', 'rl', 'checkpoints');
const RELEASE_PREFIX = 'agent-frames-v';
const RELEASE_MAX_ASSETS = 950; // GitHub allows 1000 files per release
const GAME_VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

// ---------------- options ----------------
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const O = {
  hours: +opt('hours', 0),
  forever: flag('forever'),
  vary: !flag('no-vary'),
  runs: +opt('runs', 0),
  minutes: +opt('minutes', 4),
  decision: +opt('decision', 3),
  fps: flag('no-frames') ? 0 : +opt('fps', 1),
  brain: opt('brain', 'mix'),
  pushEveryMin: +opt('push-every', 10),
  rlPerSlot: +opt('rl-per-slot', 5), // RL episodes are short, so record several per turn
  // Collection targets: past these, new runs mostly repeat situations the
  // dataset already has (see datasets/QUALITY.md). The runner stops by itself
  // once every target is met. --no-caps collects without limit.
  personaCap: flag('no-caps') ? 0 : +opt('persona-cap', 60), // runs per persona, split over the LLM and rules brains
  rlCap: flag('no-caps') ? 0 : +opt('rl-cap', 30), // episodes per RL skill stage
  rlStuckCap: 10, // for a stage whose every episode got stuck (untrained, never moves)
  model: opt('model', process.env.AGENT_MODEL || 'qwen3:4b-instruct'),
  provider: opt('provider', process.env.AGENT_PROVIDER || 'ollama'),
  baseUrl: opt('base-url', process.env.AGENT_BASE_URL || 'http://127.0.0.1:11434'),
  apiKey: process.env.AGENT_API_KEY || '',
  personas: opt('personas', 'all'),
  push: flag('push'),
  headed: flag('headed'),
  noBuild: flag('no-build'),
};
if (!O.hours && !O.runs && !O.forever) O.runs = 1;
const INDEX_HEADER = 'run_id,persona,brain,goal,spawn,start_cash,model,provider,seed,started_at,game_seconds,decisions,llm_parse_failures,cash_earned,jobs_done,carjacks,crimes,max_stars,arrests,knockouts,crashes,distance_m,pct_time_in_car,frames,frames_asset';

// ---------------- per-run variation ----------------
// Every run differs: persona style is nudged, sessions vary in length, start spot and
// money, and some runs get an explicit goal (goal-conditioned play).
const GOALS = [
  { id: 'none', text: null },
  { id: 'none', text: null },
  { id: 'none', text: null },
  { id: 'earn_cash', text: 'finish jobs and earn as much cash as you can', boost: { go_to_job: 4, follow_objective: 4 }, focus: 0.5 },
  { id: 'win_race', text: 'find the Street Race job and win it', boost: { go_to_job: 4, follow_objective: 4 }, focus: 0.5 },
  { id: 'steal_police_car', text: 'steal a police car and drive it around', boost: { chase_police_car: 3, get_in_nearest_car: 3 } },
  { id: 'wanted_escape', text: 'get 3 wanted stars, then escape the police', boost: { chase_police_car: 3, drive_fast: 2, flee_police: 3 } },
  { id: 'explore', text: 'explore the city and see as many places as you can', boost: { drive_around: 3, explore_on_foot: 3, look_around: 1 } },
  { id: 'no_crash', text: 'drive around for a long time without crashing into anything', boost: { drive_around: 4 }, style: { caution: 0.3, speed: -0.15 } },
  { id: 'paint_job', text: 'get your car a new paint job at the paint shop', boost: { go_to_paint_shop: 4, get_in_nearest_car: 2 } },
  { id: 'try_cars', text: 'try out as many different kinds of cars as you can', boost: { get_in_nearest_car: 4, get_out_of_car: 3 } },
];

function makeVariation(persona, seed) {
  const r = makeRng(seed ^ 0xabcdef);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const jitter = (v, amt) => v * (1 + (r() * 2 - 1) * amt);
  if (!O.vary) return { goal: GOALS[0], spawn: 'default', cash: 0, minutes: O.minutes, style: { ...persona.style }, temperature: persona.temperature, rules: persona.rules };
  const goal = GOALS[Math.floor(r() * GOALS.length)];
  const st = persona.style;
  const style = {
    speed: clamp(jitter(st.speed, 0.15) + (goal.style?.speed || 0), 0.2, 1),
    caution: clamp(jitter(st.caution, 0.2) + (goal.style?.caution || 0), 0, 1),
    lane: clamp(jitter(st.lane, 0.2), 0, 1),
    jitter: Math.max(0, jitter(st.jitter, 0.3)),
    delay: Math.max(0, Math.round(jitter(st.delay, 0.3))),
    jumpRate: Math.max(0, jitter(st.jumpRate, 0.3)),
    hornRate: Math.max(0, jitter(st.hornRate, 0.3)),
  };
  const rules = { ...persona.rules, action_weights: { ...persona.rules.action_weights } };
  for (const [a, w] of Object.entries(goal.boost || {})) rules.action_weights[a] = (rules.action_weights[a] || 0) + w;
  if (goal.focus) rules.job_focus = clamp(rules.job_focus + goal.focus, 0, 1);
  return {
    goal,
    spawn: r() < 0.5 ? 'random' : 'default',
    cash: [0, 0, 0, 300, 1000][Math.floor(r() * 5)],
    minutes: O.minutes === 4 ? [3, 4, 4, 5, 6][Math.floor(r() * 5)] : O.minutes,
    style,
    temperature: +clamp(persona.temperature + (r() * 2 - 1) * 0.15, 0.2, 1.3).toFixed(2),
    rules,
  };
}

const ALL_PERSONAS = JSON.parse(readFileSync(join(ROOT, 'agent', 'personas.json'), 'utf8'));
const PERSONAS = O.personas === 'all' ? ALL_PERSONAS : ALL_PERSONAS.filter((p) => O.personas.split(',').includes(p.id));
if (!PERSONAS.length) throw new Error(`No personas match "${O.personas}"`);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], ...opts }).toString().trim();

// ---------------- static server for dist/ ----------------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
function serve(dir) {
  return new Promise((res) => {
    const server = createServer((req, rsp) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = join(dir, p);
      if (!f.startsWith(dir) || !existsSync(f)) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
      rsp.end(readFileSync(f));
    });
    server.listen(0, '127.0.0.1', () => res(server));
  });
}

// ---------------- LLM ----------------
const SCHEMA = (actions) => ({
  type: 'object',
  properties: {
    thought: { type: 'string', description: 'short in-character thought, max 20 words' },
    action: { type: 'string', enum: actions },
    target_id: { type: ['integer', 'null'] },
  },
  required: ['thought', 'action', 'target_id'],
});

async function askLLM(messages, temperature, actions) {
  const t0 = Date.now();
  let content;
  if (O.provider === 'ollama') {
    const r = await fetch(`${O.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: O.model, messages, stream: false, format: SCHEMA(actions), keep_alive: '30m', options: { temperature, num_predict: 120 } }),
    });
    if (!r.ok) throw new Error(`ollama ${r.status}: ${await r.text()}`);
    content = (await r.json()).message.content;
  } else {
    // Any OpenAI-compatible server (DeepSeek, LM Studio, vLLM, llama.cpp, Hermes proxy...)
    const r = await fetch(`${O.baseUrl.replace(/\/$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(O.apiKey ? { authorization: `Bearer ${O.apiKey}` } : {}) },
      body: JSON.stringify({ model: O.model, messages, temperature, max_tokens: 160, response_format: { type: 'json_object' } }),
    });
    if (!r.ok) throw new Error(`llm ${r.status}: ${await r.text()}`);
    content = (await r.json()).choices[0].message.content;
  }
  const latency = Date.now() - t0;
  let parsed;
  try {
    parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
  } catch {
    parsed = null;
  }
  return { parsed, raw: content, latency };
}

function systemPrompt(persona, actionHelp) {
  const list = Object.entries(actionHelp).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  return `You are playing "Neon Outlaw", an open-world driving game set in a neon city at night. Stay fully in character as this player:

${persona.description}

How the game works: you can walk or drive. You can get into parked cars, or carjack cars that have drivers. Yellow job markers pay cash (Getaway Driver, Boost a Ride, Street Race). Crimes (carjacking, hitting people, ramming police, explosions) give wanted stars and police chase you. If you stop near police you get arrested and lose cash. Getting far away from police for a while clears the stars, and so does the paint shop for $250.

Every few seconds you get a description of what is around you. Directions are relative to where you are facing. Choose ONE action:
${list}

Reply only with JSON: {"thought": "<what you are thinking, in your own voice, max 20 words>", "action": "<action>", "target_id": <id number from the description, or null>}`;
}

// ---------------- rules brain (no LLM) ----------------
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOAL_ACTIONS = new Set(['go_to_job', 'follow_objective', 'go_to_paint_shop', 'flee_police', 'get_in_nearest_car']);

function rulesChoose(persona, obs, last, lastResult, rnd) {
  const R = persona.rules;
  const pick = (weights) => {
    const entries = Object.entries(weights).filter(([, w]) => w > 0);
    let x = rnd() * entries.reduce((s, [, w]) => s + w, 0);
    for (const [a, w] of entries) if ((x -= w) <= 0) return a;
    return entries[0][0];
  };
  const why = (action, reason) => ({ thought: null, action, target_id: null, rule: reason });
  const failed = /no |already|not /.test(lastResult || '');
  // keep going with what we were doing
  if (last && !failed && rnd() < R.persistence) return why(last, 'persist');
  // react to the police
  if (obs.you.wanted_stars > 0 && (obs.police_cars.length || obs.you.wanted_stars >= 2) && rnd() < 0.5 + R.persistence * 0.4) {
    if (R.when_wanted === 'go_to_paint_shop' && obs.police_cars.some((c) => c.dist_m < 40)) return why('flee_police', 'police too close for paint shop');
    return why(R.when_wanted, 'wanted');
  }
  // work on jobs
  if (obs.active_job && rnd() < R.job_focus + 0.1) return why('follow_objective', 'job active');
  if (!obs.active_job && obs.jobs_available.length && rnd() < R.job_focus) {
    const near = obs.jobs_available.slice().sort((a, b) => a.dist_m - b.dist_m)[0];
    return { ...why('go_to_job', 'job nearby'), target_id: near.id };
  }
  // otherwise follow the persona's habits, skipping actions that make no sense right now
  const w = { ...R.action_weights };
  if (obs.you.on_foot) { delete w.get_out_of_car; delete w.honk_horn; delete w.toggle_radio; delete w.do_donuts; }
  else delete w.get_in_nearest_car;
  if (!obs.police_cars.length) delete w.chase_police_car;
  if (!obs.you.wanted_stars) delete w.flee_police;
  if (!obs.active_job) delete w.follow_objective;
  if (!Object.keys(w).length) w.drive_around = 1;
  return why(pick(w), 'habit');
}

async function llmReachable() {
  try {
    const u = O.provider === 'ollama' ? `${O.baseUrl}/api/tags` : `${O.baseUrl.replace(/\/$/, '')}/v1/models`;
    const r = await fetch(u, { headers: O.apiKey ? { authorization: `Bearer ${O.apiKey}` } : {}, signal: AbortSignal.timeout(5000) });
    return r.ok;
  } catch {
    return false;
  }
}

// ---------------- dataset helpers ----------------
function ensureDatasetFiles() {
  mkdirSync(join(DATASET, 'runs'), { recursive: true });
  writeFileSync(join(DATASET, 'personas.json'), JSON.stringify(ALL_PERSONAS, null, 2));
  const idx = join(DATASET, 'index.csv');
  dropUnfinishedRuns(DATASET);
  if (existsSync(idx)) {
    // upgrade an older index to the current columns
    const lines = readFileSync(idx, 'utf8').trim().split(/\r?\n/); // tolerate CRLF from git on Windows
    const head = lines[0].split(',');
    if (lines[0] !== INDEX_HEADER) {
      const cols = INDEX_HEADER.split(',');
      const rows = lines.slice(1).map((l) => { const v = l.split(','); const m = Object.fromEntries(head.map((h, i) => [h, v[i]])); return cols.map((c) => m[c] ?? (c === 'goal' ? 'none' : c === 'spawn' ? 'default' : c === 'start_cash' ? 0 : '')).join(','); });
      writeFileSync(idx, [INDEX_HEADER, ...rows].join('\n') + '\n');
    }
  }
  if (!existsSync(idx)) {
    writeFileSync(idx, INDEX_HEADER + '\n');
  }
}

function summarize(steps, trace, startStats, endStats) {
  let dist = 0, inCar = 0, maxStars = 0;
  for (let i = 1; i < trace.length; i++) {
    const a = trace[i - 1], b = trace[i];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < 30) dist += d; // ignore respawn teleports
  }
  for (const r of trace) { inCar += r.in_car; maxStars = Math.max(maxStars, r.stars); }
  const events = steps.flatMap((s) => s.events);
  const count = (re) => events.filter((e) => re.test(e)).length;
  return {
    cash_earned: endStats.cash - startStats.cash,
    jobs_done: endStats.jobs - startStats.jobs,
    carjacks: count(/carjacked/),
    crimes: count(/^crime:/),
    max_stars: maxStars,
    arrests: endStats.arrests - startStats.arrests,
    knockouts: endStats.knockouts - startStats.knockouts,
    crashes: count(/^crashed/),
    distance_m: Math.round(dist),
    pct_time_in_car: trace.length ? Math.round((inCar / trace.length) * 100) : 0,
  };
}

function regenerateReadmeStats() {
  const rows = readFileSync(join(DATASET, 'index.csv'), 'utf8').trim().split(/\r?\n/);
  const head = rows.shift().split(',');
  const recs = rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [head[i], v])));
  const by = {};
  for (const r of recs) (by[r.persona] ||= []).push(r);
  const avg = (arr, k) => (arr.reduce((s, r) => s + +r[k], 0) / arr.length).toFixed(1);
  let md = `| Persona | Runs | Game min | Cash/run | Jobs/run | Crimes/run | Max stars | Crashes/run | % in car |\n|---|---|---|---|---|---|---|---|---|\n`;
  for (const [p, arr] of Object.entries(by)) {
    md += `| ${p} | ${arr.length} | ${(arr.reduce((s, r) => s + +r.game_seconds, 0) / 60).toFixed(0)} | ${avg(arr, 'cash_earned')} | ${avg(arr, 'jobs_done')} | ${avg(arr, 'crimes')} | ${avg(arr, 'max_stars')} | ${avg(arr, 'crashes')} | ${avg(arr, 'pct_time_in_car')} |\n`;
  }
  const totals = `**${recs.length} runs**, **${(recs.reduce((s, r) => s + +r.game_seconds, 0) / 3600).toFixed(1)} hours** of gameplay, **${recs.reduce((s, r) => s + +r.decisions, 0)} decisions**, **${recs.reduce((s, r) => s + +r.frames, 0)} frames**.`;
  const tpl = join(DATASET, 'README.md');
  if (!existsSync(tpl)) return;
  let readme = readFileSync(tpl, 'utf8');
  readme = readme.replace(/<!-- STATS:START -->[\s\S]*<!-- STATS:END -->/, `<!-- STATS:START -->\n_Updated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by agent/run.mjs_\n\n${totals}\n\n${md}<!-- STATS:END -->`);
  writeFileSync(tpl, readme);
}

function zipFrames(dir, out) {
  rmSync(out, { force: true });
  if (process.platform === 'win32') {
    execFileSync(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\tar.exe`, ['-a', '-c', '-f', out, '-C', dir, '.']);
  } else execFileSync('zip', ['-qr', out, '.'], { cwd: dir });
}

function ghReady() {
  try { sh('gh', ['auth', 'status']); return true; } catch { return false; }
}

let release = null; // { tag, count }
function releaseTag() {
  if (release && release.count < RELEASE_MAX_ASSETS) return release.tag;
  for (let n = release ? +release.tag.slice(RELEASE_PREFIX.length) : 1; ; n++) {
    const tag = `${RELEASE_PREFIX}${n}`;
    let count;
    try { count = +sh('gh', ['release', 'view', tag, '--json', 'assets', '--jq', '.assets | length']); } catch {
      sh('gh', ['release', 'create', tag, '--title', `AI-agent gameplay frames (part ${n})`, '--notes',
        'Frame bundles for datasets/neon-outlaw-agents. One zip per run, named <run_id>-frames.zip; each run\'s meta.json has the direct link. Frame N matches trace rows where "frame": N. All gameplay is synthetic, produced by AI agents (LLM or scripted personas), not human players.']);
      count = 0;
    }
    if (count < RELEASE_MAX_ASSETS) { release = { tag, count }; return tag; }
  }
}

function uploadFrames(zip) {
  try {
    const tag = releaseTag();
    for (let attempt = 1; ; attempt++) {
      try { sh('gh', ['release', 'upload', tag, zip, '--clobber'], { timeout: 600e3 }); break; } catch (e) {
        if (attempt >= 3) throw e;
        execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${attempt * 15000})`]); // wait, then retry
      }
    }
    release.count++;
    return tag;
  } catch (e) {
    log('frame upload failed (kept locally):', String(e.stderr || e.message).slice(0, 200));
    return false;
  }
}

// Upload frames of earlier runs that could not be uploaded (e.g. network down).
function retryPendingUploads() {
  for (const ds of [DATASET, RL_DATASET]) if (existsSync(join(ds, 'runs'))) retryPendingIn(ds);
}
function retryPendingIn(ds) {
  if (!O.push || !ghReady()) return;
  const idxPath = join(ds, 'index.csv');
  for (const runId of readdirSync(join(ds, 'runs'))) {
    const dir = join(ds, 'runs', runId);
    const metaPath = join(dir, 'meta.json');
    if (!existsSync(join(dir, 'frames')) || !existsSync(metaPath)) continue;
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (String(meta.frames_asset).startsWith('https://')) continue;
    const zip = join(ds, '_work', `${runId}-frames.zip`);
    mkdirSync(dirname(zip), { recursive: true });
    if (!existsSync(zip)) zipFrames(join(dir, 'frames'), zip);
    const tag = uploadFrames(zip);
    if (!tag) return; // still offline; try again after the next run
    meta.frames_asset = `https://github.com/RahulC47/neon-outlaw/releases/download/${tag}/${runId}-frames.zip`;
    writeFileSync(metaPath, JSON.stringify(meta, null, 2));
    const lines = readFileSync(idxPath, 'utf8').split(/\r?\n/).map((l) => (l.startsWith(runId + ',') ? l.replace(/,local$/, ',' + meta.frames_asset) : l));
    writeFileSync(idxPath, lines.join('\n'));
    rmSync(join(dir, 'frames'), { recursive: true, force: true });
    rmSync(zip, { force: true });
    log('uploaded pending frames for', runId);
  }
}

// Commit only the dataset folder (never other work in progress), one commit per run.
const DATA_PATHS = ['datasets/neon-outlaw-agents', 'datasets/neon-outlaw-rl', 'datasets/QUALITY.md'];
function commitRun(msg) {
  try { writeQualityReport({ root: ROOT, personaCapPerBrain: personaCapPerBrain(), rlCap: O.rlCap, rlStuckCap: O.rlStuckCap }); } catch (e) { log('quality report failed:', e.message); }
  if (!O.push) return;
  try {
    const paths = DATA_PATHS.filter((p) => existsSync(join(ROOT, p)));
    sh('git', ['add', '--', ...paths]);
    if (!sh('git', ['diff', '--cached', '--name-only', '--', ...paths])) return;
    sh('git', ['commit', '-q', '-m', msg, '--', ...paths]);
  } catch (e) {
    log('git commit failed:', String(e.stderr || e.message).slice(0, 200));
  }
  if (Date.now() - lastPush > O.pushEveryMin * 60e3) pushNow();
}

let lastPush = Date.now();
function pushNow() {
  if (!O.push) return;
  lastPush = Date.now();
  try {
    try { sh('git', ['pull', '--rebase', '--autostash', '-q']); } catch { /* offline: try again later */ }
    sh('git', ['push', '-q']);
    log('pushed to GitHub');
  } catch (e) {
    log('git push failed (will retry later):', String(e.stderr || e.message).slice(0, 200));
  }
}

// ---------------- one run ----------------
async function runOnce(browser, url, persona, runNo, brain) {
  const seed = (Date.now() ^ (runNo * 2654435761)) >>> 0;
  const runId = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}_${persona.id}_${brain}`;
  const rnd = makeRng(seed);
  const V = makeVariation(persona, seed);
  const P = { ...persona, style: V.style, temperature: V.temperature, rules: V.rules };
  const dir = join(DATASET, 'runs', runId);
  const frameDir = join(dir, 'frames');
  mkdirSync(frameDir, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('page error:', e.message));
  await page.goto(`${url}?seed=${seed}`);
  await page.waitForFunction(() => window.__agent);
  const gpu = await page.evaluate(() => {
    const gl = document.getElementById('game').getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  const actionHelp = await page.evaluate(() => window.__agent.actionHelp);
  const actions = Object.keys(actionHelp);
  let obs = await page.evaluate((o) => window.__agent.start(o), { spawn: V.spawn, cash: V.cash, seed });
  const startStats = await page.evaluate(() => window.__agent.stats());
  const system = systemPrompt(persona, actionHelp) + (V.goal.text ? `\n\nYOUR GOAL THIS SESSION: ${V.goal.text}. Go for it your own way, in character.` : '');
  const memory = [];
  const steps = [];
  const trace = [];
  let frameCount = 0, parseFails = 0, lastResult = 'just started playing';
  const startedAt = new Date().toISOString();
  const decisions = Math.round((V.minutes * 60) / O.decision);
  log(`run ${runId} | ${persona.label} | ${brain} brain | goal ${V.goal.id} | ${V.spawn} spawn | $${V.cash} | seed ${seed} | ${decisions} decisions | gpu: ${gpu.slice(0, 60)}`);

  for (let k = 0; k < decisions; k++) {
    const user = `Game time ${Math.round(k * O.decision)}s. Result of your last action: ${lastResult}.
What you see now:
${JSON.stringify(obs)}
Your last few choices: ${memory.length ? memory.map((m) => `${m.action} ("${m.thought}")`).join('; ') : 'none yet'}
What do you do next?`;
    let llm = { parsed: null, raw: null, latency: 0 };
    if (brain === 'llm') {
      try {
        llm = await askLLM([{ role: 'system', content: system }, { role: 'user', content: user }], P.temperature, actions);
      } catch (e) {
        log('LLM error:', e.message.slice(0, 160));
        llm = { parsed: null, raw: String(e.message).slice(0, 300), latency: 0 };
      }
    } else {
      llm.parsed = rulesChoose(P, obs, memory.at(-1)?.action, lastResult, rnd);
    }
    let choice = llm.parsed;
    if (!choice || !actions.includes(choice.action)) {
      parseFails++;
      choice = { thought: null, action: memory.at(-1)?.action || 'drive_around', target_id: null, fallback: true };
    }
    const targetId = Number.isInteger(choice.target_id) ? choice.target_id : null;
    const res = await page.evaluate(
      ([a, t, s, sec, fps]) => window.__agent.act(a, t, s, sec, { fps }),
      [choice.action, targetId, P.style, O.decision, O.fps]
    );
    const frameStart = frameCount;
    for (const f of res.frames) {
      writeFileSync(join(frameDir, `${String(frameCount).padStart(6, '0')}.jpg`), Buffer.from(f.slice(f.indexOf(',') + 1), 'base64'));
      frameCount++;
    }
    for (const r of res.trace) {
      if (r.frame !== null) r.frame += frameStart;
      r.step = k;
      trace.push(r);
    }
    const nextObs = await page.evaluate(() => window.__agent.observe());
    steps.push({
      step: k, t_game: +(k * O.decision).toFixed(2), observation: obs, brain,
      thought: choice.thought == null ? null : String(choice.thought).slice(0, 300), rule: choice.rule || null,
      action: choice.action, target_id: targetId, fallback: !!choice.fallback, action_result: res.result,
      events: nextObs.recent_events, frames: [frameStart, frameCount - 1], llm_latency_ms: llm.latency, llm_raw: llm.raw?.slice(0, 600),
    });
    memory.push({ action: choice.action, thought: String(choice.thought ?? choice.rule ?? '').slice(0, 80) });
    if (memory.length > 4) memory.shift();
    lastResult = [res.result, ...nextObs.recent_events].join('; ') || 'ok';
    obs = nextObs;
    if (k % 20 === 0) log(`  step ${k}/${decisions} ${choice.action} :: ${String(choice.thought ?? `[rule: ${choice.rule}]`).slice(0, 70)}`);
  }
  const endStats = await page.evaluate(() => window.__agent.stats());
  await ctx.close();

  const summary = summarize(steps, trace, startStats, endStats);
  const meta = {
    run_id: runId,
    dataset: 'neon-outlaw-agents',
    data_type: 'synthetic AI-agent gameplay (not human players)',
    agent: brain === 'llm'
      ? { kind: 'llm-persona-agent', brain, model: O.model, provider: O.provider, controller: 'neon-outlaw autopilot (src/agent.js)', persona_id: persona.id, persona_label: persona.label, persona_description: persona.description, temperature: P.temperature, style: P.style }
      : { kind: 'scripted-persona-agent', brain, model: null, controller: 'neon-outlaw autopilot (src/agent.js)', policy: 'weighted persona rules (agent/run.mjs rulesChoose)', persona_id: persona.id, persona_label: persona.label, persona_description: persona.description, rules: P.rules, style: P.style },
    variation: { goal_id: V.goal.id, goal_text: V.goal.text, spawn: V.spawn, start_cash: V.cash, style_base: persona.style, note: 'style/temperature are the persona values nudged randomly for this run' },
    game: { name: 'Neon Outlaw', version: GAME_VERSION, city_seed: 77031, run_seed: seed, renderer: gpu },
    settings: { decision_interval_s: O.decision, game_seconds: V.minutes * 60, frame_fps: O.fps, frame_size: [640, 360], trace_hz: 10 },
    started_at: startedAt,
    ended_at: new Date().toISOString(),
    decisions: steps.length,
    llm_parse_failures: parseFails,
    frames: frameCount,
    frames_asset: frameCount ? 'local (not uploaded)' : null,
    summary,
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  writeFileSync(join(dir, 'steps.jsonl.gz'), gzipSync(steps.map((s) => JSON.stringify(s)).join('\n') + '\n'));
  writeFileSync(join(dir, 'trace.jsonl.gz'), gzipSync(trace.map((r) => JSON.stringify(r)).join('\n') + '\n'));

  let uploaded = false;
  if (frameCount) {
    const zip = join(DATASET, '_work', `${runId}-frames.zip`);
    mkdirSync(dirname(zip), { recursive: true });
    zipFrames(frameDir, zip);
    if (O.push && ghReady()) uploaded = uploadFrames(zip);
    if (uploaded) {
      meta.frames_asset = `https://github.com/RahulC47/neon-outlaw/releases/download/${uploaded}/${runId}-frames.zip`;
      writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    }
    if (uploaded) {
      rmSync(frameDir, { recursive: true, force: true });
      rmSync(zip, { force: true });
    }
  }
  appendFileSync(join(DATASET, 'index.csv'), [
    runId, persona.id, brain, V.goal.id, V.spawn, V.cash, brain === 'llm' ? O.model : 'none', brain === 'llm' ? O.provider : 'none', seed, startedAt, V.minutes * 60, steps.length, parseFails,
    summary.cash_earned, summary.jobs_done, summary.carjacks, summary.crimes, summary.max_stars, summary.arrests,
    summary.knockouts, summary.crashes, summary.distance_m, summary.pct_time_in_car, frameCount, uploaded ? meta.frames_asset : 'local',
  ].join(',') + '\n');
  regenerateReadmeStats();
  log(`done ${runId}: cash +${summary.cash_earned}, jobs ${summary.jobs_done}, crimes ${summary.crimes}, max stars ${summary.max_stars}, ${frameCount} frames`);
  retryPendingUploads();
  commitRun(`data: agent run ${runId} (${persona.label}, ${brain} brain, ${steps.length} decisions)`);
  return meta;
}

// A run counts only once it has a row in index.csv; anything else was cut off by a crash or a stop.
function dropUnfinishedRuns(ds) {
  if (!existsSync(join(ds, 'runs'))) return;
  const idx = join(ds, 'index.csv');
  const listed = new Set(existsSync(idx) ? readFileSync(idx, 'utf8').split(/\r?\n/).map((l) => l.split(',')[0]) : []);
  for (const d of readdirSync(join(ds, 'runs'))) {
    if (listed.has(d)) continue;
    rmSync(join(ds, 'runs', d), { recursive: true, force: true });
    try { sh('git', ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', join(ds, 'runs', d)]); } catch { /* not tracked */ }
    log('removed unfinished run', d);
  }
}

// ---------------- collection targets ----------------
const indexRows = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(',')) : []);
// the persona cap is shared by the two persona brains, whichever of them is reachable today
function personaCapPerBrain() {
  if (!O.personaCap) return 0;
  return Math.ceil(O.personaCap / (O.brain === 'mix' ? 2 : 1));
}
function personaCount(personaId, brain) {
  return indexRows(join(DATASET, 'index.csv')).filter((v) => v[1] === personaId && v[2] === brain).length;
}
const ckptIter = (file) => +file.match(/iter_(\d+)\.json$/)[1];
// skill stages that still need episodes (all of them when there is no cap)
function openRlStages() {
  const ckpts = listCheckpoints(RL_CKPTS);
  if (!O.rlCap) return ckpts;
  const st = {};
  for (const v of indexRows(join(RL_DATASET, 'index.csv'))) {
    const s = (st[+v[1]] ||= { n: 0, stuck: 0 });
    s.n++;
    if (v[9] === 'stuck') s.stuck++;
  }
  return ckpts.filter((f) => {
    const s = st[ckptIter(f)] || { n: 0, stuck: 0 };
    const cap = s.n >= O.rlStuckCap && s.stuck === s.n ? Math.min(O.rlStuckCap, O.rlCap) : O.rlCap;
    return s.n < cap;
  });
}

// ---------------- one RL run ----------------
async function runRlOnce(browser, url, runNo) {
  const ckpts = openRlStages();
  if (!ckpts.length) return false;
  const seed = (Date.now() ^ (runNo * 2246822519)) >>> 0;
  const pickRnd = makeRng(seed);
  const ckptFile = ckpts[Math.floor(pickRnd() * ckpts.length)]; // uniform over the stages that still need episodes
  ensureRlDataset(RL_DATASET);
  if (runNo < 3) dropUnfinishedRuns(RL_DATASET);
  const r = await recordRlRun({ browser, url, ckptFile, outDir: RL_DATASET, seed, fps: 2 });
  let asset = 'local';
  if (r.frames) {
    const zip = join(RL_DATASET, '_work', `${r.runId}-frames.zip`);
    mkdirSync(dirname(zip), { recursive: true });
    zipFrames(r.frameDir, zip);
    const tag = O.push && ghReady() ? uploadFrames(zip) : false;
    if (tag) {
      asset = r.meta.frames_asset = `https://github.com/RahulC47/neon-outlaw/releases/download/${tag}/${r.runId}-frames.zip`;
      writeFileSync(join(r.dir, 'meta.json'), JSON.stringify(r.meta, null, 2));
      rmSync(r.frameDir, { recursive: true, force: true });
      rmSync(zip, { force: true });
    }
  }
  appendRlIndex(RL_DATASET, r.meta, asset);
  regenerateRlStats(RL_DATASET);
  const e = r.meta.episode || {};
  log(`done ${r.runId}: skill iter ${r.meta.agent.policy_iter}, ${e.outcome}, ${e.checkpoints}/${e.route_len} checkpoints, ${e.avg_speed_kmh} km/h, ${r.frames} frames`);
  retryPendingUploads();
  commitRun(`data: rl episode ${r.runId} (skill stage iter ${r.meta.agent.policy_iter}, ${e.outcome})`);
  return true;
}

// ---------------- main ----------------
async function main() {
  log(`Neon Outlaw agent runner | model ${O.model} via ${O.provider} @ ${O.baseUrl} | personas: ${PERSONAS.map((p) => p.id).join(', ')}`);
  if (!O.noBuild) {
    log('building game...');
    sh(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error']);
  }
  ensureDatasetFiles();
  const hasRl = listCheckpoints(RL_CKPTS).length >= 2;
  let brains = O.brain === 'mix' ? ['llm', 'rules', ...(hasRl ? ['rl'] : [])] : [O.brain];
  if (brains.includes('rl') && !hasRl) throw new Error('No RL checkpoints in agent/rl/checkpoints. Train first: node agent/rl/train.mjs');
  if (brains.includes('llm') && !(await llmReachable())) {
    log(`LLM not reachable at ${O.baseUrl} (is Ollama running?). Skipping the LLM brain.`);
    brains = brains.filter((b) => b !== 'llm');
    if (!brains.length) brains = ['rules'];
  }
  log(`brains: ${brains.join(', ')}`);
  const server = await serve(join(ROOT, 'dist'));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({
    channel: process.env.AGENT_BROWSER || 'msedge',
    headless: !O.headed,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const deadline = O.hours ? Date.now() + O.hours * 3600e3 : Infinity;
  // continue the persona rotation where the dataset left off, so restarts don't favour the first persona
  const done = readFileSync(join(DATASET, 'index.csv'), 'utf8').trim().split(/\r?\n/).length - 1;
  const offset = done - (done % brains.length);
  let n = 0;
  let stop = false;
  process.on('SIGINT', () => { log('stopping after this run (Ctrl+C again to quit now)'); if (stop) process.exit(1); stop = true; });
  const capPB = personaCapPerBrain();
  // next persona in the rotation that this brain still has runs to record for
  const nextPersona = (n, brain) => {
    for (let j = 0; j < PERSONAS.length; j++) {
      const p = PERSONAS[(Math.floor((n + offset) / brains.length) + j) % PERSONAS.length];
      if (!capPB || personaCount(p.id, brain) < capPB) return p;
    }
    return null;
  };
  const targetsMet = () => brains.every((b) => (b === 'rl' ? !openRlStages().length : !nextPersona(0, b)));
  if (capPB || O.rlCap) log(`targets: ${capPB ? `${capPB} runs per persona per brain` : 'no persona cap'}, ${O.rlCap ? `${O.rlCap} episodes per RL stage (${O.rlStuckCap} for all-stuck stages)` : 'no RL cap'}`);
  let complete = targetsMet();
  while (!stop && !complete && Date.now() < deadline && (!O.runs || n < O.runs)) {
    const brain = brains[n % brains.length];
    const persona = brain === 'rl' ? null : nextPersona(n, brain);
    try {
      if (brain === 'rl') {
        for (let k = 0; k < O.rlPerSlot && !stop; k++) if (!(await runRlOnce(browser, url, n * 100 + k))) break;
      } else if (persona) await runOnce(browser, url, persona, n, brain);
    } catch (e) {
      log(`run failed (${brain === 'rl' ? 'rl' : persona?.id}):`, e.stack || e.message);
    }
    n++;
    complete = targetsMet();
  }
  if (complete) {
    if (O.brain === 'mix' && !brains.includes('llm') && nextPersona(0, 'llm')) log('targets met for the brains available today. LLM persona runs are still missing: start Ollama and run again to finish them.');
    else log('all collection targets met: the dataset is complete. See datasets/QUALITY.md.');
  }
  await browser.close();
  server.close();
  pushNow();
  log(`finished ${n} run(s)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
