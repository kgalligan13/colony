import type { Repo } from '../repo';
import type { Settings } from '../types';

export class CapReachedError extends Error {
  constructor() { super('Stopped: daily spending limit reached'); this.name = 'CapReachedError'; }
}

export function startOfLocalDay(now = new Date()): Date { return new Date(now.getFullYear(), now.getMonth(), now.getDate()); }

export function todaySpendUsd(repo: Repo, now = new Date()): number { return repo.costsSince(startOfLocalDay(now).toISOString()); }

export function assertUnderCap(repo: Repo, settings: Settings, now = new Date()): void {
  if (todaySpendUsd(repo, now) >= settings.capUsd) throw new CapReachedError();
}
