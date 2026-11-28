import cron from 'node-cron';

export const cronFor = (runTime: string) => { const [h, m] = runTime.split(':').map(Number); return `${m} ${h} * * *`; };

type ScheduleFn = (expr: string, fn: () => void) => { stop: () => void };
const defaultSchedule: ScheduleFn = (expr, fn) => cron.schedule(expr, fn);

/** Runs `onTick` once a day at `runTime` (local time). Errors are logged, never thrown. */
export function startScheduler(opts: { runTime: string; onTick: () => Promise<unknown>; schedule?: ScheduleFn }) {
  const schedule = opts.schedule ?? defaultSchedule;
  const tick = () => { opts.onTick().catch(err => console.error('scheduled run failed:', (err as Error).message)); };
  let job = schedule(cronFor(opts.runTime), tick);
  return {
    reschedule(runTime: string) { job.stop(); job = schedule(cronFor(runTime), tick); },
    stop() { job.stop(); },
  };
}
