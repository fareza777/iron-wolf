// Game-time scheduler: callbacks follow simulation time (slow-mo, fixed-step capture) instead of wall time.
const jobs: { t: number; fn: () => void }[] = [];
export function later(fn: () => void, ms: number) { jobs.push({ t: ms / 1000, fn }); }
export function tickSchedule(dt: number) {
  for (let i = jobs.length - 1; i >= 0; i--) {
    const j = jobs[i];
    j.t -= dt;
    if (j.t <= 0) { jobs.splice(i, 1); j.fn(); }
  }
}
