import type { Repo } from './repo';
import type { EventBus } from './events';
import type { Draft, Product } from './types';
import { getSettings } from './settings';
import { exportDraft } from './export';

export interface ApproveDeps { repo: Repo; bus: EventBus; exportsDir: string; publish?: (d: Draft, p: Product, onCreated?: (listingId: number) => void) => Promise<number> }

function pendingDraft(repo: Repo, id: number): Draft {
  const d = repo.getDraft(id);
  if (!d) throw new Error('That draft no longer exists');
  if (d.status !== 'pending') throw new Error('This draft was already handled');
  return d;
}

const inFlight = new Set<number>();

/** The owner's yes. This is the only code path that exports or publishes anything. */
export async function approve(deps: ApproveDeps, draftId: number): Promise<Draft> {
  const { repo, bus } = deps;
  const d = pendingDraft(repo, draftId);
  const p = repo.getProduct(d.productId)!;
  const live = getSettings(repo).mode === 'live';
  if (live && !deps.publish) throw new Error('Connect your Etsy shop in Settings first');
  if (inFlight.has(d.id)) throw new Error('This draft is already being approved');
  inFlight.add(d.id);
  try { return await finishApproval(deps, d, p, live); } finally { inFlight.delete(d.id); }
}

async function finishApproval(deps: ApproveDeps, d: Draft, p: Product, live: boolean): Promise<Draft> {
  const { repo, bus } = deps;

  // Nothing changes until the work has succeeded, so a failure leaves the draft in the queue to retry.
  if (live) {
    try {
      const listingId = await deps.publish!(d, p, id => repo.updateDraft(d.id, { etsyListingId: id }));
      repo.updateDraft(d.id, { status: 'published', etsyListingId: listingId });
      bus.emit({ type: 'draft_resolved', draftId: d.id, decision: 'approved' });
      bus.emit({ type: 'log', text: `"${d.title}" is live on Etsy` });
    } catch (e) {
      bus.emit({ type: 'log', text: `Couldn't publish "${d.title}": ${(e as Error).message}. It's still in your queue; approve again to retry.` });
      throw e;
    }
  } else {
    const dir = exportDraft(d, p, deps.exportsDir);
    repo.updateDraft(d.id, { status: 'exported' });
    bus.emit({ type: 'draft_resolved', draftId: d.id, decision: 'approved' });
    bus.emit({ type: 'log', text: `"${d.title}" is ready to upload: ${dir}` });
  }
  return repo.getDraft(d.id)!;
}

export function sendBack(deps: { repo: Repo; bus: EventBus }, draftId: number, note: string): Draft {
  const { repo, bus } = deps;
  if (!note.trim()) throw new Error('Tell the agents what to change');
  const d = pendingDraft(repo, draftId);
  repo.updateDraft(d.id, { status: 'sent_back', note: note.trim() });
  bus.emit({ type: 'draft_resolved', draftId: d.id, decision: 'sent_back' });
  bus.emit({ type: 'log', text: `You sent back "${d.title}": ${note.trim()}` });
  return repo.getDraft(d.id)!;
}
