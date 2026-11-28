import type { UiState } from '../state';
import { api } from '../api';
import { toast } from './panels';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function fillSettings(s: UiState) {
  if (!s.settings) return;
  $<HTMLInputElement>('cap-input').value = String(s.settings.capUsd);
  $<HTMLInputElement>('time-input').value = s.settings.runTime;
  $<HTMLSelectElement>('model-input').value = s.settings.model;
  $<HTMLSelectElement>('effort-input').value = s.settings.effort;
  $('key-status').textContent = s.hasApiKey ? 'A key is saved. Paste a new one to replace it.' : 'No key saved yet.';
  $('etsy-status').textContent = s.etsyConnected ? 'Your Etsy shop is connected.' : 'Not connected yet. Practice mode works without it.';
  if (s.etsy.keystring) $<HTMLInputElement>('etsy-key').value = s.etsy.keystring;
  if (s.etsy.shopId) $<HTMLInputElement>('etsy-shop').value = String(s.etsy.shopId);
  if (s.etsy.taxonomyId) $<HTMLInputElement>('etsy-tax').value = String(s.etsy.taxonomyId);
  const sh = s.settings.shopify;
  $('shopify-status').textContent = s.shopifyConnected ? 'Shopify sign-in details are saved. Paste new ones to replace them.' : 'Not connected yet. Follow the steps below.';
  $<HTMLInputElement>('shopify-domain').value = sh.domain;
  $<HTMLInputElement>('shopify-niche').value = sh.niche;
  $<HTMLInputElement>('shopify-tags').value = sh.tagAllowlist.join(', ');
  $<HTMLInputElement>('shopify-mult').value = String(sh.multiplier);
  $<HTMLInputElement>('shopify-floor').value = String(sh.floor);
  $<HTMLInputElement>('shopify-ceiling').value = String(sh.ceilingUsd);
  $<HTMLInputElement>('shopify-auto').checked = sh.autoPricing;
  $<HTMLInputElement>('etsy-toggle').checked = s.settings.etsyEnabled;
  const live = $<HTMLInputElement>('live-toggle'); live.checked = s.settings.mode === 'live'; live.disabled = !s.etsyConnected;
}

export function wireSettings(refresh: () => Promise<void>) {
  const dlg = $<HTMLDialogElement>('settings');
  $('open-settings').onclick = () => dlg.showModal();
  const guard = (fn: () => Promise<unknown>, ok: string) => async () => { try { await fn(); toast(ok); await refresh(); } catch (e) { toast((e as Error).message); } };

  $('key-save').onclick = guard(async () => { const i = $<HTMLInputElement>('key-input'); await api.saveKey(i.value); i.value = ''; }, 'Key saved');
  $('settings-save').onclick = guard(() => api.saveSettings({
    capUsd: Number($<HTMLInputElement>('cap-input').value), runTime: $<HTMLInputElement>('time-input').value,
    model: $<HTMLSelectElement>('model-input').value, effort: $<HTMLSelectElement>('effort-input').value as 'low' | 'medium' | 'high',
  }), 'Settings saved');
  $('etsy-save').onclick = guard(() => api.saveEtsy({
    keystring: $<HTMLInputElement>('etsy-key').value.trim(), sharedSecret: $<HTMLInputElement>('etsy-secret').value.trim(),
    shopId: Number($<HTMLInputElement>('etsy-shop').value), taxonomyId: Number($<HTMLInputElement>('etsy-tax').value) || undefined,
  }), 'Etsy details saved');
  $<HTMLInputElement>('etsy-toggle').onchange = e => guard(() => api.saveSettings({ etsyEnabled: (e.target as HTMLInputElement).checked }), (e.target as HTMLInputElement).checked ? 'Etsy work switched on' : 'Etsy work switched off')();
  $<HTMLInputElement>('live-toggle').onchange = e => guard(() => api.saveSettings({ mode: (e.target as HTMLInputElement).checked ? 'live' : 'practice' }), 'Mode changed')();
  $<HTMLInputElement>('csv-input').onchange = async e => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
    try { const r = await api.importSales(await f.text()); toast(`Imported ${r.added} new sale${r.added === 1 ? '' : 's'}`); } catch (err) { toast((err as Error).message); }
    (e.target as HTMLInputElement).value = '';
  };
  $('shopify-save').onclick = guard(async () => {
    const id = $<HTMLInputElement>('shopify-client-id'), secret = $<HTMLInputElement>('shopify-client-secret');
    await api.saveShopifyClient(id.value.trim(), secret.value.trim()); id.value = ''; secret.value = '';
  }, 'Saved. Now press Test connection.');
  $('shopify-test').onclick = async () => { try { const r = await api.testShopify(); toast(`Connected to ${r.shopName}`); } catch (e) { toast((e as Error).message); } };
  $('shopify-settings-save').onclick = guard(() => api.saveSettings({ shopify: {
    domain: $<HTMLInputElement>('shopify-domain').value.trim().toLowerCase(),
    niche: $<HTMLInputElement>('shopify-niche').value.trim(),
    tagAllowlist: $<HTMLInputElement>('shopify-tags').value.split(',').map(t => t.trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean),
    multiplier: Number($<HTMLInputElement>('shopify-mult').value), floor: Number($<HTMLInputElement>('shopify-floor').value),
    ceilingUsd: Number($<HTMLInputElement>('shopify-ceiling').value), autoPricing: $<HTMLInputElement>('shopify-auto').checked,
  } } as any), 'Shopify settings saved');
  $('shopify-check').onclick = async () => { try { await api.checkShopify(); toast('Checking Shopify for new products'); } catch (e) { toast((e as Error).message); } };
  $('shopify-tidy').onclick = async () => { try { await api.checkShopify(true); toast('Lister is reviewing your current products. Cards will appear under Waiting for your OK.'); } catch (e) { toast((e as Error).message); } };
  $('weekly-run').onclick = async () => { try { await api.runWeekly(); toast('Weekly report, prices, ideas and marketing pack started'); } catch (e) { toast((e as Error).message); } };
  const q = new URLSearchParams(location.search).get('etsy');
  if (q) { toast(q === 'connected' ? 'Etsy connected' : 'Etsy connection failed. Check the details and try again.'); history.replaceState(null, '', '/'); }
}
