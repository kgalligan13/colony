import { test, expect } from 'vitest';
import { cronFor, startScheduler } from '../server/scheduler';

test('cron expression from a run time', () => {
  expect(cronFor('09:00')).toBe('0 9 * * *');
  expect(cronFor('07:30')).toBe('30 7 * * *');
});

test('reschedule replaces the job and stop stops it', () => {
  const jobs: { expr: string; stopped: boolean }[] = [];
  const schedule = (expr: string) => { const j = { expr, stopped: false }; jobs.push(j); return { stop: () => { j.stopped = true; } }; };
  const s = startScheduler({ runTime: '09:00', onTick: async () => {}, schedule });
  expect(jobs[0].expr).toBe('0 9 * * *');
  s.reschedule('18:15');
  expect(jobs[0].stopped).toBe(true);
  expect(jobs[1].expr).toBe('15 18 * * *');
  s.stop();
  expect(jobs[1].stopped).toBe(true);
});
