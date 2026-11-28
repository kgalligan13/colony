// The only module that talks to the Shopify Admin API. Field names were checked against the live store's
// 2026-10 schema (orders, shopPolicies, pages, deliveryProfiles, products).
export const SHOPIFY_API_VERSION = '2026-10';

export class ShopifyNotConnectedError extends Error { constructor() { super('Connect Shopify in Settings'); this.name = 'ShopifyNotConnectedError'; } }
export class ShopifyAuthError extends Error { constructor(m = 'Shopify rejected the access token') { super(m); this.name = 'ShopifyAuthError'; } }
export class ShopifyUserError extends Error { constructor(m: string) { super(m); this.name = 'ShopifyUserError'; } }

export interface ShopVariant { id: string; title: string; price: string; unitCost: number | null }
export interface ShopProduct {
  id: string; title: string; handle: string; status: string; createdAt: string; productType: string; tags: string[]; descriptionHtml: string;
  seoTitle: string | null; seoDescription: string | null;
  options: { id: string; name: string; values: { id: string; name: string }[] }[];
  variants: ShopVariant[]; imageUrls: string[];
}
export interface ShopOrder {
  name: string; createdAt: string; totalUsd: number;
  lines: { productGid: string; title: string; quantity: number; unitPriceUsd: number }[];
  fulfillmentStatus: string; tracking: { company: string | null; number: string | null; url: string | null }[];
}
export interface CleanupChange {
  title: string; descriptionHtml: string; productType: string; tags: string[]; seoTitle: string; seoDescription: string;
  optionRenames: { optionId: string; name?: string; values: { id: string; name: string }[] }[];
}

const PRODUCT_FIELDS = `id title handle status createdAt productType tags descriptionHtml seo { title description }
  options { id name optionValues { id name } }
  variants(first: 50) { nodes { id title price inventoryItem { unitCost { amount } } } }
  media(first: 10) { nodes { ... on MediaImage { image { url } } } }`;
const ORDER_FIELDS = `name createdAt totalPriceSet { shopMoney { amount } } displayFulfillmentStatus
  lineItems(first: 25) { nodes { quantity title product { id } originalUnitPriceSet { shopMoney { amount } } } }
  fulfillments { trackingInfo { company number url } }`;
const PUBLIC_POLICY_TYPES = new Set(['REFUND_POLICY', 'SHIPPING_POLICY', 'TERMS_OF_SERVICE']);

const stripHtml = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

const toProduct = (n: any): ShopProduct => ({
  id: n.id, title: n.title, handle: n.handle, status: n.status, createdAt: n.createdAt, productType: n.productType ?? '', tags: n.tags ?? [],
  descriptionHtml: n.descriptionHtml ?? '', seoTitle: n.seo?.title ?? null, seoDescription: n.seo?.description ?? null,
  options: (n.options ?? []).map((o: any) => ({ id: o.id, name: o.name, values: (o.optionValues ?? []).map((v: any) => ({ id: v.id, name: v.name })) })),
  variants: (n.variants?.nodes ?? []).map((v: any) => ({ id: v.id, title: v.title, price: v.price,
    unitCost: v.inventoryItem?.unitCost?.amount != null ? Number(v.inventoryItem.unitCost.amount) : null })),
  imageUrls: (n.media?.nodes ?? []).map((m: any) => m.image?.url).filter(Boolean),
});
// Only what a sales report or a support reply needs: no addresses, emails or payment details.
const toOrder = (n: any): ShopOrder => ({
  name: n.name, createdAt: n.createdAt, totalUsd: Number(n.totalPriceSet?.shopMoney?.amount ?? 0),
  lines: (n.lineItems?.nodes ?? []).map((l: any) => ({ productGid: l.product?.id ?? '', title: l.title, quantity: l.quantity,
    unitPriceUsd: Number(l.originalUnitPriceSet?.shopMoney?.amount ?? 0) })),
  fulfillmentStatus: n.displayFulfillmentStatus ?? 'UNFULFILLED',
  tracking: (n.fulfillments ?? []).flatMap((f: any) => (f.trackingInfo ?? []).map((t: any) => ({ company: t.company ?? null, number: t.number ?? null, url: t.url ?? null }))),
});

export function createShopify(cfg: { domain: string | (() => string); token: () => string | null | Promise<string | null>; onAuthFailure?: () => void },
  fetchFn: typeof fetch = fetch, retryDelayMs = 2000) {
  async function gql<T = any>(query: string, variables: Record<string, unknown> = {}, retriedAuth = false): Promise<T> {
    const token = await cfg.token();
    if (!token) throw new ShopifyNotConnectedError();
    const domain = typeof cfg.domain === 'function' ? cfg.domain() : cfg.domain;
    // Shopify limits how much work one query may ask for and how fast; when it says "busy", wait and try again.
    for (let attempt = 0; ; attempt++) {
      const res = await fetchFn(`https://${domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token }, body: JSON.stringify({ query, variables }),
      });
      if (res.status === 401 || res.status === 403) {
        // An expired 24-hour token: get a fresh one once and try again.
        if (cfg.onAuthFailure && !retriedAuth) { cfg.onAuthFailure(); return gql<T>(query, variables, true); }
        throw new ShopifyAuthError();
      }
      const json: any = await res.json().catch(() => ({}));
      const throttled = res.status === 429 || (json.errors ?? []).some((e: any) => e?.extensions?.code === 'THROTTLED' || /throttled/i.test(e?.message ?? ''));
      if (throttled && attempt < 3) { await new Promise(r => setTimeout(r, retryDelayMs * (attempt + 1))); continue; }
      if (!res.ok) throw new Error(`Shopify error ${res.status}`);
      if (json.errors?.length) throw new Error(`Shopify: ${json.errors[0].message ?? JSON.stringify(json.errors[0])}`);
      return json.data as T;
    }
  }
  const check = (payload: any) => {
    const errs = payload?.userErrors ?? payload?.mediaUserErrors ?? [];
    if (errs.length) throw new ShopifyUserError(errs.map((e: any) => e.message).join('; '));
  };
  // Small pages keep each query well under Shopify's 1000-point cost limit.
  async function paged<T>(field: string, nodeFields: string, query: string, map: (n: any) => T, pageSize: number): Promise<T[]> {
    const out: T[] = [];
    let after: string | null = null;
    do {
      const d: any = await gql(`query($query: String, $after: String) { ${field}(first: ${pageSize}, after: $after, query: $query) { nodes { ${nodeFields} } pageInfo { hasNextPage endCursor } } }`, { query, after });
      out.push(...d[field].nodes.map(map));
      after = d[field].pageInfo.hasNextPage ? d[field].pageInfo.endCursor : null;
    } while (after);
    return out;
  }

  return {
    async shopName(): Promise<string> { return (await gql('{ shop { name } }')).shop.name; },

    /** Products not yet tidied. With a date, only ones created after it; with null, every product (the "tidy my current products" button). */
    productsToClean(createdAfterIso: string | null, markerTag: string): Promise<ShopProduct[]> {
      return paged('products', PRODUCT_FIELDS, `${createdAfterIso ? `created_at:>'${createdAfterIso}' ` : ''}-tag:${markerTag} -status:archived`, toProduct, 5);
    },
    allProducts(): Promise<ShopProduct[]> { return paged('products', PRODUCT_FIELDS, 'status:active', toProduct, 5); },

    async getProduct(gid: string): Promise<ShopProduct | null> {
      const d = await gql(`query($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }`, { id: gid });
      return d.product ? toProduct(d.product) : null;
    },

    async applyCleanup(gid: string, c: CleanupChange, addTags: string[]): Promise<void> {
      const u = await gql(`mutation($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id } userErrors { field message } } }`, {
        product: { id: gid, title: c.title, descriptionHtml: c.descriptionHtml, productType: c.productType, seo: { title: c.seoTitle, description: c.seoDescription } },
      });
      check(u.productUpdate);
      for (const r of c.optionRenames) {
        const o = await gql(`mutation($productId: ID!, $option: OptionUpdateInput!, $values: [OptionValueUpdateInput!]) {
          productOptionUpdate(productId: $productId, option: $option, optionValuesToUpdate: $values) { product { id } userErrors { field message } } }`, {
          productId: gid, option: { id: r.optionId, ...(r.name ? { name: r.name } : {}) }, values: r.values,
        });
        check(o.productOptionUpdate);
      }
      const t = await gql(`mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } } }`, { id: gid, tags: [...c.tags, ...addTags] });
      check(t.tagsAdd);
    },

    async addTags(gid: string, tags: string[]): Promise<void> {
      const t = await gql(`mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } } }`, { id: gid, tags });
      check(t.tagsAdd);
    },

    async setPrices(productGid: string, prices: { variantId: string; price: string }[]): Promise<void> {
      const d = await gql(`mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id } userErrors { field message } } }`, {
        productId: productGid, variants: prices.map(p => ({ id: p.variantId, price: p.price })),
      });
      check(d.productVariantsBulkUpdate);
    },

    async setStatus(gid: string, status: 'ACTIVE' | 'DRAFT'): Promise<void> {
      const d = await gql(`mutation($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id } userErrors { field message } } }`, { product: { id: gid, status } });
      check(d.productUpdate);
    },

    ordersSince(iso: string): Promise<ShopOrder[]> { return paged('orders', ORDER_FIELDS, `created_at:>'${iso}'`, toOrder, 10); },

    async findOrder(name: string): Promise<ShopOrder | null> {
      // Digits only, quoted, and an exact match, so text from a customer message can't widen the search to someone else's order.
      const digits = name.trim().replace(/^#/, '');
      if (!/^\d{1,12}$/.test(digits)) return null;
      const n = `#${digits}`;
      const d = await gql(`query($query: String) { orders(first: 1, query: $query) { nodes { ${ORDER_FIELDS} } } }`, { query: `name:"${n}"` });
      const o = d.orders.nodes[0];
      return o && o.name === n ? toOrder(o) : null;
    },

    async storeInfo(): Promise<{ policies: { title: string; body: string }[]; pages: { title: string; body: string }[]; shippingRates: string[] }> {
      const d = await gql(`{ shop { shopPolicies { type title body } } pages(first: 20) { nodes { title body isPublished } }
        deliveryProfiles(first: 5) { nodes { profileLocationGroups { locationGroupZones(first: 10) { nodes { methodDefinitions(first: 10) { nodes {
          name active rateProvider { ... on DeliveryRateDefinition { price { amount } } } methodConditions { operator conditionCriteria { ... on MoneyV2 { amount } } } } } } } } } } }`);
      const policies = (d.shop?.shopPolicies ?? []).filter((p: any) => PUBLIC_POLICY_TYPES.has(p.type)).map((p: any) => ({ title: p.title, body: stripHtml(p.body ?? '') }));
      const pages = (d.pages?.nodes ?? []).filter((p: any) => p.isPublished).map((p: any) => ({ title: p.title, body: stripHtml(p.body ?? '') }));
      const shippingRates: string[] = [];
      for (const prof of d.deliveryProfiles?.nodes ?? []) for (const g of prof.profileLocationGroups ?? []) for (const z of g.locationGroupZones?.nodes ?? [])
        for (const m of z.methodDefinitions?.nodes ?? []) {
          if (!m.active) continue;
          const price = Number(m.rateProvider?.price?.amount ?? 0);
          const conds = (m.methodConditions ?? []).filter((c: any) => Number(c.conditionCriteria?.amount ?? 0) > 0)
            .map((c: any) => `${c.operator === 'LESS_THAN_OR_EQUAL_TO' ? 'orders up to' : 'orders from'} $${Number(c.conditionCriteria.amount).toFixed(2)}`);
          const line = `${m.name}: ${price === 0 ? 'free' : '$' + price.toFixed(2)}${conds.length ? ` (${conds.join(', ')})` : ''}`;
          if (!shippingRates.includes(line)) shippingRates.push(line);
        }
      return { policies, pages, shippingRates };
    },
  };
}
export type ShopifyApi = ReturnType<typeof createShopify>;
