import { join } from 'node:path';
import { z } from 'zod';
import type { Llm } from './llm/client';
import { BadKeyError, MissingKeyError } from './llm/client';
import { CapReachedError } from './llm/budget';
import type { Repo } from './repo';
import type { EventBus } from './events';
import type { AgentId, Draft, Idea } from './types';
import { analyze } from './agents/analyst';
import { scout } from './agents/scout';
import { make } from './agents/maker';
import { list } from './agents/lister';
import { systemPrompt } from './agents/prompts';
import type { ProductSpec } from './products/spec';
import { BrowserMissingError } from './products/render';
import type { ShopifyApi } from './shopify/client';
import { getSettings } from './settings';
import { shopifyCleanup, weeklyJobs, isShopifyDown, isFatal } from './shopify/run';

export class RunInProgressError extends Error { constructor() { super('A run is already going'); this.name = 'RunInProgressError'; } }

export interface PipelineDeps { llm: Llm; repo: Repo; bus: EventBus; productsDir: string; shopify?: ShopifyApi; marketingDir?: string; now?: () => Date }
export type RunStep = 'cleanup' | 'weekly' | 'etsy';
export interface RunOpts { steps?: RunStep[]; forceWeekly?: boolean; includeExisting?: boolean }

let active = false;
export const isRunning = () => active;

/** Mark runs left "running" by a crash or restart as failed. Call once at boot. */
export function recoverStaleRuns(repo: Repo): number { return repo.failRunningRuns('server restarted'); }

/** Errors that end the whole run; anything else only skips the current item. */
const fatal = (e: unknown) => e instanceof CapReachedError || e instanceof MissingKeyError || e instanceof BadKeyError || e instanceof BrowserMissingError;

export async function runPipeline(deps: PipelineDeps, opts: RunOpts = {}): Promise<{ runId: number; drafts: number[] }> {
  // The Etsy step only runs when Etsy is switched on in Settings (it costs AI budget even in practice mode).
  const etsyOn = getSettings(deps.repo).etsyEnabled;
  const steps = (opts.steps ?? ['cleanup', 'weekly', 'etsy']).filter(x => x !== 'etsy' || etsyOn);
  if (active || deps.repo.runningRun()) throw new RunInProgressError();
  active = true;
  const { llm, repo, bus } = deps;
  const runId = repo.startRun();
  const drafts: number[] = [];
  const status = (agent: AgentId, s: 'idle' | 'working' | 'waiting', task: string) => bus.emit({ type: 'agent_status', agent, status: s, task });
  const log = (text: string) => bus.emit({ type: 'log', text });
  const dirFor = (title: string) => join(deps.productsDir, `${Date.now()}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`);

  const finishDraft = (productId: number, l: Awaited<ReturnType<typeof list>>) => {
    const id = repo.insertDraft({ productId, ...l });
    drafts.push(id);
    bus.emit({ type: 'handoff', from: 'lister', to: 'hub', summary: `Listing ready: ${l.title}` });
    bus.emit({ type: 'draft_ready', draftId: id });
    log(`"${l.title}" is waiting for your approval`);
  };

  bus.emit({ type: 'run', state: 'started' });
  log('Run started');
  let end: { state: 'finished' | 'stopped' | 'failed'; reason?: string } = { state: 'finished' };
  try {
    // Shopify first (cleanup, then Monday jobs), then Etsy. Shopify being unavailable never stops the Etsy work.
    if (deps.shopify && (steps.includes('cleanup') || steps.includes('weekly'))) {
      const now = deps.now?.() ?? new Date();
      const ctx = { llm, repo, bus, shopify: deps.shopify, now, marketingDir: deps.marketingDir ?? 'marketing' };
      try {
        const shopName = await deps.shopify.shopName();
        if (steps.includes('cleanup')) await shopifyCleanup(ctx, shopName, !!opts.includeExisting);
        if (steps.includes('weekly') && (now.getDay() === 1 || opts.forceWeekly)) await weeklyJobs(ctx, shopName);
      } catch (e) {
        // Only an out-of-budget or API-key problem stops the run; any Shopify trouble is logged and Etsy goes on.
        if (isFatal(e)) throw e;
        log(isShopifyDown(e) ? (e as Error).message : `Shopify work skipped this run: ${(e as Error).message}`);
      }
    }
    if (!steps.includes('etsy')) { repo.finishRun(runId, 'finished'); return { runId, drafts }; }
    // 1. Revisions the owner asked for come first.
    for (const old of repo.listDrafts('sent_back')) {
      try { await revise(old); } catch (e) {
        if (fatal(e)) throw e;
        log(`Skipped revising "${old.title}": ${(e as Error).message}`);
      }
    }

    // 2. Analyst → 3. Scout
    status('analyst', 'working', 'Reading recent sales');
    const notes = await analyze(llm, repo);
    status('analyst', 'idle', 'Notes sent to Scout');
    bus.emit({ type: 'handoff', from: 'analyst', to: 'scout', summary: 'Sales notes' });

    status('scout', 'working', 'Searching for product ideas');
    const ideas = await scout(llm, repo, notes);
    status('scout', 'idle', `Found ${ideas.length} idea${ideas.length === 1 ? '' : 's'}`);
    log(ideas.length ? `Scout found ${ideas.length} idea${ideas.length === 1 ? '' : 's'}: ${ideas.map(i => i.title).join(', ')}` : 'Scout found no new ideas this time');

    // 4. Maker → Lister for each idea
    for (const i of ideas) {
      const ideaId = repo.insertIdea({ runId, ...i });
      const idea: Idea = { id: ideaId, runId, ...i };
      try {
        bus.emit({ type: 'handoff', from: 'scout', to: 'maker', summary: idea.title });
        status('maker', 'working', `Designing ${idea.title}`);
        const made = await make(llm, idea, dirFor(idea.title), undefined, repo.activeInstructions('maker'));
        status('maker', 'idle', `Finished ${idea.title}`);
        const productId = repo.insertProduct({ ideaId, spec: made.spec, pdfPaths: made.pdfPaths, imagePaths: made.imagePaths });
        bus.emit({ type: 'handoff', from: 'maker', to: 'lister', summary: idea.title });
        status('lister', 'working', `Writing the listing for ${idea.title}`);
        const l = await list(llm, idea, made.spec, undefined, repo.activeInstructions('lister'));
        status('lister', 'idle', `Listed ${idea.title}`);
        finishDraft(productId, l);
      } catch (e) {
        status('maker', 'idle', ''); status('lister', 'idle', '');
        if (fatal(e)) throw e;
        log(`Skipped "${idea.title}": ${(e as Error).message}`);
      }
    }

    repo.finishRun(runId, 'finished');
  } catch (e) {
    for (const a of ['scout', 'maker', 'lister', 'analyst'] as AgentId[]) status(a, 'idle', '');
    const reason = (e as Error).message;
    const state = e instanceof CapReachedError ? 'stopped' : 'failed';
    repo.finishRun(runId, state, reason);
    log(state === 'stopped' ? reason : `Run failed: ${reason}`);
    end = { state, reason };
  } finally {
    active = false;
    const pending = repo.listDrafts('pending').length;
    status('hub', pending ? 'waiting' : 'idle', pending ? `${pending} draft${pending === 1 ? '' : 's'} waiting for you` : 'All caught up');
    bus.emit({ type: 'run', ...end }); // always the last event of a run
  }
  return { runId, drafts };

  async function revise(old: Draft) {
    const product = repo.getProduct(old.productId)!;
    const idea = repo.getIdea(product.ideaId)!;
    const note = old.note ?? '';
    const { parsed } = await llm.run({
      agent: 'hub', system: systemPrompt('hub', []), schema: z.object({ target: z.enum(['maker', 'lister']) }),
      messages: [{ role: 'user', content: `The owner sent back "${old.title}" with this note: "${note}". Should Maker redo the design and files, or should Lister rewrite the listing text? Answer maker if the note is about how the product looks or what's in it, lister if it's about the title, tags, description or price.` }],
    });
    let productId = product.id;
    let spec = product.spec as ProductSpec;
    if (parsed!.target === 'maker') {
      bus.emit({ type: 'handoff', from: 'hub', to: 'maker', summary: `Revise ${old.title}` });
      status('maker', 'working', `Revising ${old.title}`);
      const made = await make(llm, idea, dirFor(idea.title), note, repo.activeInstructions('maker'));
      status('maker', 'idle', `Revised ${old.title}`);
      productId = repo.insertProduct({ ideaId: idea.id, spec: made.spec, pdfPaths: made.pdfPaths, imagePaths: made.imagePaths });
      spec = made.spec;
    }
    bus.emit({ type: 'handoff', from: parsed!.target === 'maker' ? 'maker' : 'hub', to: 'lister', summary: `Revise ${old.title}` });
    status('lister', 'working', `Revising the listing for ${old.title}`);
    const l = await list(llm, idea, spec, note, repo.activeInstructions('lister'));
    status('lister', 'idle', `Revised ${old.title}`);
    repo.updateDraft(old.id, { status: 'failed' });
    finishDraft(productId, l);
  }
}
