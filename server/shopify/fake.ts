import type { CleanupChange, ShopifyApi, ShopOrder, ShopProduct } from './client';

/** An in-memory store for demo mode (--demo). Never used for real runs or tests. */
export function createFakeShopify(): ShopifyApi {
  const now = Date.now();
  const products: ShopProduct[] = [
    {
      id: 'gid://shopify/Product/1', title: 'Cat Steam Brush Steamy Dog Brush 3 In 1 Electric Spray Cat Hair Brushes For Massage Pet Grooming Comb', handle: 'steam-brush', status: 'ACTIVE',
      createdAt: new Date(now - 3600_000).toISOString(), productType: 'Dog Beds', tags: [], descriptionHtml: '<p>Material: ABS. Charging: USB. Package: 1pcs/3pcs.</p>',
      seoTitle: null, seoDescription: null,
      options: [{ id: 'gid://shopify/ProductOption/1', name: 'Color', values: [{ id: 'gid://shopify/ProductOptionValue/1', name: 'Milk Brown 3pcs / USB' }] }],
      variants: [{ id: 'gid://shopify/ProductVariant/1', title: 'Milk Brown 3pcs / USB', price: '41.21', unitCost: 13.45 }], imageUrls: [],
    },
    {
      id: 'gid://shopify/Product/2', title: 'Dog Lick Mat Slow Feeder Silicone Suction', handle: 'lick-mat', status: 'ACTIVE',
      createdAt: new Date(now - 40 * 86400_000).toISOString(), productType: 'Enrichment', tags: ['dog-enrichment', 'pawsease-cleaned'],
      descriptionHtml: '<p>A soothing lick mat.</p>', seoTitle: 'Calming Lick Mat for Dogs', seoDescription: 'Slow licking helps dogs settle.',
      options: [], variants: [{ id: 'gid://shopify/ProductVariant/2', title: 'Default', price: '17.99', unitCost: 4.1 }], imageUrls: [],
    },
  ];
  const orders: ShopOrder[] = [
    { name: '#1001', createdAt: new Date(now - 2 * 86400_000).toISOString(), totalUsd: 17.99, lines: [{ productGid: 'gid://shopify/Product/2', title: 'Lick mat', quantity: 1, unitPriceUsd: 17.99 }], fulfillmentStatus: 'FULFILLED', tracking: [{ company: 'USPS', number: '9400 0000 0000', url: null }] },
  ];
  const find = (gid: string) => products.find(p => p.id === gid) ?? null;
  return {
    async shopName() { return 'PawsEase (demo)'; },
    async productsToClean(after: string | null, marker: string) { return products.filter(p => (!after || p.createdAt > after) && !p.tags.includes(marker)); },
    async allProducts() { return products.filter(p => p.status === 'ACTIVE'); },
    async getProduct(gid: string) { const p = find(gid); return p ? structuredClone(p) : null; },
    async applyCleanup(gid: string, c: CleanupChange, addTags: string[]) {
      const p = find(gid); if (!p) return;
      Object.assign(p, { title: c.title, descriptionHtml: c.descriptionHtml, productType: c.productType, seoTitle: c.seoTitle, seoDescription: c.seoDescription });
      p.tags = [...new Set([...p.tags, ...c.tags, ...addTags])];
    },
    async addTags(gid: string, tags: string[]) { const p = find(gid); if (p) p.tags = [...new Set([...p.tags, ...tags])]; },
    async setPrices(gid: string, prices: { variantId: string; price: string }[]) {
      const p = find(gid); if (!p) return;
      for (const x of prices) { const v = p.variants.find(v => v.id === x.variantId); if (v) v.price = x.price; }
    },
    async setStatus(gid: string, status: 'ACTIVE' | 'DRAFT') { const p = find(gid); if (p) p.status = status; },
    async ordersSince(iso: string) { return orders.filter(o => o.createdAt > iso); },
    async findOrder(name: string) { return orders.find(o => o.name === (name.startsWith('#') ? name : `#${name}`)) ?? null; },
    async storeInfo() { return { policies: [{ title: 'Refund policy', body: '30-day returns on unused items.' }], pages: [], shippingRates: ['Free shipping, 7-12 business days'] }; },
  } as ShopifyApi;
}
