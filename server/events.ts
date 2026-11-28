import type { Repo } from './repo';
import type { BusEvent } from './types';

export class EventBus {
  private subs = new Set<(e: BusEvent) => void>();
  constructor(private repo: Repo) {}
  on(fn: (e: BusEvent) => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  emit(e: BusEvent): void {
    if (e.type === 'log') this.repo.addActivity(e.text);
    for (const fn of this.subs) {
      try { fn(e); } catch (err) { console.error('event subscriber failed', err); }
    }
  }
}
