import type { Llm } from '../llm/client';
import { BadKeyError, MissingKeyError, OutputError, RefusalError } from '../llm/client';
import { CapReachedError } from '../llm/budget';
import type { Repo } from '../repo';
import type { EventBus } from '../events';
import type { AgentId, AgentStatus } from '../types';
import { getSettings } from '../settings';
import { ShopifyAuthError, ShopifyNotConnectedError, type ShopifyApi } from './client';
import { MARKER_TAG } from './approvals';
import { applyPrices, clampPrice, needsDraft, weekBase } from './pricing';
import { proposeCleanup } from '../agents/shopify/lister';
import { isoWeek, repricingPlan, weeklyReport, type WeeklyReport } from '../agents/shopify/analyst';
import { productIdeas } from '../agents/shopify/scout';
import { contentPack, writePackFiles } from '../agents/shopify/marketer';

export interface ShopifyCtx { llm: Llm; repo: Repo; bus: EventBus; shopify: ShopifyApi; now: Date; marketingDir: string }

/** Errors that stop the whole run (the pipeline handles them). */
export const isFatal = (e: unknown) => e instanceof CapReachedError || e instanceof MissingKeyError || e instanceof BadKeyError;
/** Errors that mean "Shopify isn't usable right now": skip the Shopify work, keep going with Etsy. */
export const isShopifyDown = (e: unknown) => e instanceof ShopifyNotConnectedError || e instanceof ShopifyAuthError;

const status = (bus: EventBus, agent: AgentId, s: AgentStatus, task: string) => bus.emit({ type: 'agent_status', agent, status: s, task });
const log = (bus: EventBus, text: string) => bus.emit({ type: 'log', text });

/** Lister: propose cleanups for new supplier-listed products, and re-propose ones the owner sent back. */
export async function shopifyCleanup(ctx: ShopifyCtx, shopName: string, includeExisting = false): Promise<void> {
  const { llm, repo, bus, shopify } = ctx;
  const s = getSettings(repo).shopify;
  const shop = { name: shopName, niche: s.niche };
  const instructions = repo.activeInstructions('lister', 'shopify');

  for (const old of repo.listProposals('sent_back').filter(p => p.kind === 'cleanup')) {
    try {
      const product = await shopify.getProduct(old.productGid);
      if (!product) { repo.updateProposal(old.id, { status: 'failed' }); log(bus, `"${old.productTitle}" no longer exists in Shopify, so it wasn't revised`); continue; }
      status(bus, 'lister', 'working', `Revising ${product.title}`);
      const change = await proposeCleanup(llm, product, s, shop, instructions, old.note ?? undefined);
      repo.insertProposal({ kind: 'cleanup', productGid: product.id, productTitle: product.title, before: product, after: change });
      repo.updateProposal(old.id, { status: 'failed' }); // only now: if revising fails, the note is kept for the next run
      bus.emit({ type: 'draft_ready', draftId: 0 });
    } catch (e) {
      if (isFatal(e) || isShopifyDown(e)) throw e;
      log(bus, `Skipped revising "${old.productTitle}": ${(e as Error).message}`);
    } finally { status(bus, 'lister', 'idle', ''); }
  }

  const since = includeExisting ? null : (s.connectedAt ?? ctx.now.toISOString());
  for (const product of await shopify.productsToClean(since, MARKER_TAG)) {
    if (repo.pendingProposalFor(product.id)) continue;
    try {
      status(bus, 'lister', 'working', `Cleaning up ${product.title}`);
      const change = await proposeCleanup(llm, product, s, shop, instructions);
      repo.insertProposal({ kind: 'cleanup', productGid: product.id, productTitle: product.title, before: product, after: change });
      log(bus, `Lister proposed a cleanup for "${product.title}"`);
      if (product.variants.some(v => v.unitCost != null && needsDraft(v.unitCost, s))) {
        repo.insertProposal({ kind: 'draft', productGid: product.id, productTitle: product.title, before: { status: product.status }, after: { status: 'DRAFT' } });
        log(bus, `"${product.title}" can't make a safe profit under $${s.ceilingUsd}; suggested hiding it`);
      }
      bus.emit({ type: 'draft_ready', draftId: 0 });
    } catch (e) {
      if (isFatal(e) || isShopifyDown(e)) throw e;
      log(bus, `Skipped "${product.title}": ${(e as Error).message}`);
    } finally { status(bus, 'lister', 'idle', ''); }
  }
}

/** Monday jobs. Each piece is saved when done and skipped if already saved this week, so a cut-off run resumes. */
export async function weeklyJobs(ctx: ShopifyCtx, shopName: string): Promise<void> {
  const { llm, repo, bus, shopify, now } = ctx;
  const s = getSettings(repo).shopify;
  const shop = { name: shopName, niche: s.niche };
  const week = isoWeek(now);
  const piece = async (name: string, agent: AgentId, fn: () => Promise<void>) => {
    try { status(bus, agent, 'working', name); await fn(); }
    catch (e) {
      if (isFatal(e) || isShopifyDown(e)) throw e;
      if (e instanceof RefusalError || e instanceof OutputError || e instanceof Error) log(bus, `Skipped this week's ${name}: ${(e as Error).message}`);
    } finally { status(bus, agent, 'idle', ''); }
  };

  let report = repo.getWeekly<WeeklyReport>(week, 'report');
  if (!report) await piece('sales report', 'analyst', async () => {
    report = await weeklyReport(llm, shopify, s, repo.activeInstructions('analyst', 'shopify'), shop, now);
    repo.saveWeekly(week, 'report', report);
    log(bus, `Weekly report ready: ${report.orders7} order${report.orders7 === 1 ? '' : 's'}, $${report.revenue7.toFixed(2)} in the last 7 days`);
  });

  if (report && !repo.getWeekly(week, 'repricing')) await piece('price check', 'analyst', async () => {
    let changed = 0;
    const products = await shopify.allProducts();
    // A product already repriced this week (an earlier, cut-off run) is skipped, so nothing is applied twice.
    const weekStart = new Date(now.getTime() - ((now.getDay() + 6) % 7) * 86400_000); weekStart.setHours(0, 0, 0, 0);
    const done = (gid: string) => repo.priceChangesSince(gid, weekStart.toISOString()).some(c => !['starting price', 'undo', 'approved by you'].includes(c.reason));
    for (const step of repricingPlan(report!, products, now)) {
      const p = products.find(x => x.id === step.productGid)!;
      if (done(p.id)) continue;
      try {
        const changes = p.variants.flatMap((v): { variantId: string; cost: number | null; oldPrice: string; newPrice: number }[] => {
          if (v.unitCost == null) return [{ variantId: v.id, cost: null, oldPrice: v.price, newPrice: 0 }];
          const old = Number(v.price);
          const next = clampPrice(old, old * step.factor, v.unitCost, s, weekBase(repo, p.id, v.id, old, now));
          return next == null ? [] : [{ variantId: v.id, cost: v.unitCost, oldPrice: v.price, newPrice: next }];
        });
        changed += (await applyPrices({ repo, bus, shopify }, p.id, changes, step.reason, p.title)).length;
      } catch (e) {
        if (isFatal(e) || isShopifyDown(e)) throw e;
        log(bus, `Left the price of "${p.title}" alone: ${(e as Error).message}`);
      }
    }
    repo.saveWeekly(week, 'repricing', { changed });
  });

  if (!repo.getWeekly(week, 'ideas')) await piece('product ideas', 'scout', async () => {
    bus.emit({ type: 'handoff', from: 'analyst', to: 'scout', summary: 'Weekly report' });
    const titles = (await shopify.allProducts()).map(p => p.title);
    const ideas = await productIdeas(llm, titles, report, repo.activeInstructions('scout', 'shopify'), shop);
    repo.saveWeekly(week, 'ideas', ideas);
    log(bus, `Scout found ${ideas.length} product idea${ideas.length === 1 ? '' : 's'} for the store`);
  });

  if (!repo.getWeekly(week, 'pack')) await piece('marketing pack', 'marketer', async () => {
    bus.emit({ type: 'handoff', from: 'analyst', to: 'marketer', summary: 'Weekly report' });
    const items = await contentPack(llm, await shopify.allProducts(), report, shop, s.domain, repo.activeInstructions('marketer', 'shopify'), t => log(bus, t));
    repo.insertContentItems(week, items);
    repo.saveWeekly(week, 'pack', { count: items.length });
    try { writePackFiles(repo.listContentItems(week), ctx.marketingDir); }
    catch (e) { log(bus, `Couldn't save the text copy of the marketing pack: ${(e as Error).message}`); }
    log(bus, `This week's marketing pack is ready: ${items.length} posts to copy`);
  });
}
