// Local-only play telemetry. Nothing leaves the player's browser: each "life"
// (spawn -> arrest / knockout / quit) is stored in localStorage and can be
// exported as JSON from the menu. Events plus a 4 Hz state/action trace.
const KEY = 'neon-outlaw.runs.v1';
const MAX_RUNS = 40;
export const TRACE_COLUMNS = ['t_ms', 'x', 'z', 'heading', 'speed', 'in_car', 'stars', 'throttle', 'steer', 'handbrake_or_sprint', 'cash'];

export class Telemetry {
  constructor() {
    this.run = null;
    this.clock = 0;
    this.all = []; // every event across lives (read by the AI-agent API)
  }

  start(seed) {
    this.run = {
      id: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()),
      game: 'neon-outlaw',
      version: '0.1.0',
      seed,
      startedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      traceColumns: TRACE_COLUMNS,
      events: [],
      trace: [],
    };
    this.t0 = performance.now();
    this.clock = 0;
  }

  now() {
    return Math.round(performance.now() - this.t0);
  }

  event(type, data = {}) {
    // `event` holds the event name so data fields like `type` (car type, job type) can't overwrite it
    const e = { t: this.run ? this.now() : 0, event: type, ...data };
    if (this.run) this.run.events.push(e);
    this.all.push(e);
  }

  sample(dt, row) {
    if (!this.run) return;
    this.clock += dt;
    if (this.clock < 0.25) return;
    this.clock = 0;
    this.run.trace.push([this.now(), ...row]);
  }

  finish(summary) {
    if (!this.run) return;
    this.run.endedAt = new Date().toISOString();
    this.run.durationMs = this.now();
    this.run.summary = summary;
    const runs = loadRuns();
    runs.push(this.run);
    while (runs.length > MAX_RUNS) runs.shift();
    try {
      localStorage.setItem(KEY, JSON.stringify(runs));
    } catch {
      /* storage full or blocked */
    }
    this.run = null;
  }
}

export function loadRuns() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}

export function exportRuns() {
  const blob = new Blob([JSON.stringify(loadRuns(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `neon-outlaw-runs-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
