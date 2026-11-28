import { test, expect } from 'vitest';
import { createShopify, ShopifyAuthError, ShopifyNotConnectedError, ShopifyUserError, SHOPIFY_API_VERSION } from '../../server/shopify/client';

type Call = { url: string; headers: Record<string, string>; query: string; variables: any };
function fake(responses: { status?: number; json: any }[]) {
  const calls: Call[] = [];
  const fn = (async (url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, query: body.query, variables: body.variables });
    const r = responses.shift() ?? { json: { data: {} } };
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fn, calls };
}
const api = (fn: typeof fetch, token: string | null = 'shpat_x') => createShopify({ domain: 'shop.myshopify.com', token: () => token }, fn);

const productNode = {
  id: 'gid://shopify/Product/1', title: 'Bed', status: 'ACTIVE', createdAt: '2026-11-28T00:00:00Z', productType: 'Dog Beds', tags: ['a'], handle: 'bed',
  descriptionHtml: '<p>x</p>', seo: { title: null, description: null },
  options: [{ id: 'gid://shopify/ProductOption/9', name: 'Color', optionValues: [{ id: 'gid://shopify/ProductOptionValue/5', name: 'Red' }] }],
  variants: { nodes: [{ id: 'gid://shopify/ProductVariant/7', title: 'Red', price: '20.00', inventoryItem: { unitCost: { amount: '8.5' } } },
    { id: 'gid://shopify/ProductVariant/8', title: 'Blue', price: '20.00', inventoryItem: { unitCost: null } }] },
  media: { nodes: [{ image: { url: 'https://cdn.shopify.com/a.jpg' } }] },
};

test('no token gives a plain connect message', async () => {
  await expect(api(fake([]).fn, null).shopName()).rejects.toThrow(ShopifyNotConnectedError);
  await expect(api(fake([]).fn, null).shopName()).rejects.toThrow('Connect Shopify in Settings');
});

test('401 means the token was rejected; request goes to the pinned version with the token header', async () => {
  const f = fake([{ status: 401, json: { errors: 'Invalid API key' } }]);
  await expect(api(f.fn).shopName()).rejects.toThrow(ShopifyAuthError);
  expect(f.calls[0].url).toBe(`https://shop.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
  expect(f.calls[0].headers['X-Shopify-Access-Token']).toBe('shpat_x');
});

test('productsToClean filters by date and marker tag and maps missing cost to null', async () => {
  const f = fake([{ json: { data: { products: { nodes: [productNode], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const [p] = await api(f.fn).productsToClean('2026-11-28T10:00:00.000Z', 'pawsease-cleaned');
  expect(f.calls[0].variables.query).toContain("created_at:>'2026-11-28T10:00:00.000Z'");
  expect(f.calls[0].variables.query).toContain('-tag:pawsease-cleaned');
  expect(p.variants.map(v => v.unitCost)).toEqual([8.5, null]);
  expect(p.imageUrls).toEqual(['https://cdn.shopify.com/a.jpg']);
  expect(p.handle).toBe('bed');
});

test('applyCleanup updates the product, each option, then adds tags; user errors stop it', async () => {
  const ok = { json: { data: { productUpdate: { userErrors: [] }, productOptionUpdate: { userErrors: [] }, tagsAdd: { userErrors: [] } } } };
  const f = fake([ok, ok, ok]);
  await api(f.fn).applyCleanup('gid://shopify/Product/1', { title: 'T', descriptionHtml: 'D', productType: 'Dog Beds', tags: ['calm-cozy'], seoTitle: 'S', seoDescription: 'SD',
    optionRenames: [{ optionId: 'gid://shopify/ProductOption/9', name: 'Colour', values: [{ id: 'gid://shopify/ProductOptionValue/5', name: 'Rose' }] }] }, ['pawsease-cleaned']);
  expect(f.calls.map(c => c.query.match(/(productUpdate|productOptionUpdate|tagsAdd)/)![1])).toEqual(['productUpdate', 'productOptionUpdate', 'tagsAdd']);
  expect(f.calls[2].variables.tags).toEqual(['calm-cozy', 'pawsease-cleaned']);

  const bad = fake([{ json: { data: { productUpdate: { userErrors: [{ field: ['title'], message: 'Title is too long' }] } } } }]);
  await expect(api(bad.fn).applyCleanup('gid://shopify/Product/1', { title: 'T', descriptionHtml: 'D', productType: '', tags: [], seoTitle: '', seoDescription: '', optionRenames: [] }, [])).rejects.toThrow(ShopifyUserError);
  expect(bad.calls).toHaveLength(1);
});

test('setPrices sends string prices in one bulk update', async () => {
  const f = fake([{ json: { data: { productVariantsBulkUpdate: { userErrors: [] } } } }]);
  await api(f.fn).setPrices('gid://shopify/Product/1', [{ variantId: 'gid://shopify/ProductVariant/7', price: '19.99' }]);
  expect(f.calls[0].query).toContain('productVariantsBulkUpdate');
  expect(f.calls[0].variables.variants).toEqual([{ id: 'gid://shopify/ProductVariant/7', price: '19.99' }]);
});

test('findOrder only accepts digits and exact matches', async () => {
  const order = (name: string) => ({ name, createdAt: '2026-11-20T00:00:00Z', totalPriceSet: { shopMoney: { amount: '30.00' } }, displayFulfillmentStatus: 'FULFILLED', lineItems: { nodes: [] }, fulfillments: [] });
  const none = fake([]);
  expect(await api(none.fn).findOrder('1 OR status:open')).toBeNull();
  expect(none.calls).toHaveLength(0);
  const other = fake([{ json: { data: { orders: { nodes: [order('#2002')] } } } }]);
  expect(await api(other.fn).findOrder('1001')).toBeNull();
});

test('a throttled request is retried', async () => {
  const f = fake([{ json: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] } }, { json: { data: { shop: { name: 'PawsEase' } } } }]);
  expect(await createShopify({ domain: 'x.myshopify.com', token: () => 'shpat_x' }, f.fn, 1).shopName()).toBe('PawsEase');
});

test('ordersSince follows pages; findOrder normalises the number', async () => {
  const order = (name: string) => ({ name, createdAt: '2026-11-20T00:00:00Z', totalPriceSet: { shopMoney: { amount: '30.00' } }, displayFulfillmentStatus: 'FULFILLED',
    lineItems: { nodes: [{ quantity: 1, title: 'Bed', product: { id: 'gid://shopify/Product/1' }, originalUnitPriceSet: { shopMoney: { amount: '30.00' } } }] },
    fulfillments: [{ trackingInfo: [{ company: 'USPS', number: '9400', url: 'https://t' }] }], shippingAddress: { address1: 'secret' } });
  const f = fake([
    { json: { data: { orders: { nodes: [order('#1001')], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } } },
    { json: { data: { orders: { nodes: [order('#1002')], pageInfo: { hasNextPage: false, endCursor: null } } } } },
  ]);
  const orders = await api(f.fn).ordersSince('2026-11-01T00:00:00.000Z');
  expect(orders.map(o => o.name)).toEqual(['#1001', '#1002']);
  expect(f.calls[1].variables.after).toBe('c1');
  expect(orders[0]).toMatchObject({ totalUsd: 30, lines: [{ productGid: 'gid://shopify/Product/1', quantity: 1, unitPriceUsd: 30 }], tracking: [{ company: 'USPS', number: '9400', url: 'https://t' }] });
  expect(JSON.stringify(orders)).not.toContain('secret');

  for (const n of ['1001', '#1001']) {
    const g = fake([{ json: { data: { orders: { nodes: [order('#1001')], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
    await api(g.fn).findOrder(n);
    expect(g.calls[0].variables.query).toBe('name:"#1001"');
  }
});

test('storeInfo returns only returns, shipping and terms policies, never contact details', async () => {
  const f = fake([{ json: { data: {
    shop: { shopPolicies: [
      { type: 'REFUND_POLICY', title: 'Refund policy', body: '<p>30 days</p>' },
      { type: 'CONTACT_INFORMATION', title: 'Contact', body: '<p>Business address: 1 Home St</p>' },
      { type: 'LEGAL_NOTICE', title: 'Legal notice', body: '<p>Telephone: 555</p>' },
    ] },
    pages: { nodes: [{ title: 'FAQ', body: '<h3>Q</h3><p>A</p>', isPublished: true }, { title: 'Draft', body: 'x', isPublished: false }] },
    deliveryProfiles: { nodes: [{ profileLocationGroups: [{ locationGroupZones: { nodes: [{ methodDefinitions: { nodes: [
      { name: 'Standard Shipping', active: true, rateProvider: { price: { amount: '5.99' } }, methodConditions: [{ operator: 'LESS_THAN_OR_EQUAL_TO', conditionCriteria: { amount: '49.99' } }] },
    ] } }] } }] }] },
  } } }]);
  const info = await api(f.fn).storeInfo();
  expect(info.policies).toEqual([{ title: 'Refund policy', body: '30 days' }]);
  expect(info.pages).toEqual([{ title: 'FAQ', body: 'Q A' }]);
  expect(info.shippingRates).toEqual(['Standard Shipping: $5.99 (orders up to $49.99)']);
  expect(JSON.stringify(info)).not.toMatch(/Home St|555/);
});
