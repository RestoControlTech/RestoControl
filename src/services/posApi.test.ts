/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import {
  fetchPosProducts,
  fetchPosCategories,
  fetchPosTables,
  fetchPosCatalog,
  mapBackendPosProduct,
  mapBackendPosCategory,
  mapBackendPosTable,
  BackendPosProductDto,
  BackendPosCategoryDto,
  BackendPosTableDto,
} from './posApi';
import { isApiError } from './api/errors';
import { setToken, clearToken } from './authApi';

function createJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

const SAMPLE_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.posCatalogTest.sig';

const SAMPLE_CATEGORIES: BackendPosCategoryDto[] = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'ចៀន/បំពង', icon: null, color: null, sortOrder: 1, isActive: true, productCount: 10 },
  { id: '22222222-2222-4222-8222-222222222222', name: 'ម្ហូបចម្បង', icon: null, color: null, sortOrder: 2, isActive: true, productCount: 20 },
  { id: '33333333-3333-4333-8333-333333333333', name: 'អាហារសមុទ្រ', icon: null, color: null, sortOrder: 3, isActive: true, productCount: 10 },
  { id: '44444444-4444-4444-8444-444444444444', name: 'ភេសជ្ជៈ', icon: null, color: null, sortOrder: 4, isActive: true, productCount: 12 },
  { id: '55555555-5555-4555-8555-555555555555', name: 'ស្រាបៀរ', icon: null, color: null, sortOrder: 5, isActive: true, productCount: 10 },
];

const SAMPLE_PRODUCTS: BackendPosProductDto[] = [
  {
    id: 'aaaa1111-1111-4111-8111-111111111111',
    categoryId: '22222222-2222-4222-8222-222222222222',
    categoryName: 'ម្ហូបចម្បង',
    name: 'Fish Amok',
    description: 'Traditional steamed curry',
    price: '6.50',
    stockQuantity: 0,
    trackStock: false,
    isAvailable: true,
    isPopular: true,
    imageUrl: 'https://example.com/amok.jpg',
    prepTime: 15,
    kitchenStation: 'HOT',
  },
  {
    id: 'aaaa2222-2222-4222-8222-222222222222',
    categoryId: '44444444-4444-4444-8444-444444444444',
    categoryName: 'ភេសជ្ជៈ',
    name: 'Iced Latte',
    description: 'Chilled espresso with milk',
    price: '3.25',
    stockQuantity: 0,
    trackStock: true,
    isAvailable: true,
    isPopular: false,
    imageUrl: null,
    prepTime: 5,
    kitchenStation: 'BAR',
  },
];

const SAMPLE_TABLES: BackendPosTableDto[] = [
  {
    id: 'bbbb1111-1111-4111-8111-111111111111',
    legacyId: 't1',
    name: 'Table 01',
    section: 'Main Dining',
    seats: 4,
    status: 'AVAILABLE',
    qrCodeUrl: 'restocontrol.menu/menu/t1',
    isActive: false,
    totalAmount: '0.00',
    lastActivityAt: null,
  },
  {
    id: 'bbbb2222-2222-4222-8222-222222222222',
    legacyId: 't2',
    name: 'Table 02',
    section: 'Main Dining',
    seats: 2,
    status: 'OCCUPIED',
    qrCodeUrl: 'restocontrol.menu/menu/t2',
    isActive: true,
    totalAmount: '18.40',
    lastActivityAt: '2026-11-27T08:00:00.000Z',
  },
];

async function runPosApiTests() {
  console.log('====================================================================');
  console.log('STEP 6A: FRONTEND POS CATALOG API SERVICE TESTS');
  console.log('====================================================================\n');

  const originalFetch = globalThis.fetch;

  try {
    setToken(SAMPLE_TOKEN);

    // 1. DTO Mapping checks
    console.log('1. Testing Product, Category, and Table DTO mapping ...');
    const mappedAvailableUntracked = mapBackendPosProduct(SAMPLE_PRODUCTS[0]);
    assert.strictEqual(mappedAvailableUntracked.id, SAMPLE_PRODUCTS[0].id);
    assert.strictEqual(mappedAvailableUntracked.categoryId, SAMPLE_PRODUCTS[0].categoryId);
    assert.strictEqual(mappedAvailableUntracked.category, 'ម្ហូបចម្បង');
    assert.strictEqual(mappedAvailableUntracked.price, 6.5);
    assert.strictEqual(mappedAvailableUntracked.inStock, true);
    assert.strictEqual(mappedAvailableUntracked.available, true);
    assert.strictEqual(mappedAvailableUntracked.badge, 'POPULAR');

    // Tracked product with stockQuantity === 0 must be marked out of stock
    const mappedTrackedZero = mapBackendPosProduct(SAMPLE_PRODUCTS[1]);
    assert.strictEqual(mappedTrackedZero.inStock, false);
    assert.strictEqual(mappedTrackedZero.stock, 0);

    const mappedCategory = mapBackendPosCategory(SAMPLE_CATEGORIES[0]);
    assert.strictEqual(mappedCategory.id, SAMPLE_CATEGORIES[0].id);
    assert.strictEqual(mappedCategory.label, 'ចៀន/បំពង');

    const mappedTable1 = mapBackendPosTable(SAMPLE_TABLES[0]);
    const mappedTable2 = mapBackendPosTable(SAMPLE_TABLES[1]);
    assert.strictEqual(mappedTable1.id, SAMPLE_TABLES[0].id);
    assert.strictEqual(mappedTable1.legacyId, 't1');
    assert.strictEqual(mappedTable1.status, 'Available');
    assert.strictEqual(mappedTable2.status, 'Occupied');
    assert.strictEqual(mappedTable2.totalAmount, 18.4);
    console.log('✓ 1. DTO mapping verified.');

    // 2. Centralized apiClient requests & URLs
    console.log('2. Testing fetchPosCatalog(), query formatting, and Bearer auth ...');
    const seenUrls: string[] = [];
    const seenAuth: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      seenUrls.push(url);
      const headers = new Headers(init?.headers);
      seenAuth.push(headers.get('Authorization') || '');

      if (url.startsWith('/api/pos/products')) {
        return createJsonResponse(200, {
          success: true,
          data: { products: SAMPLE_PRODUCTS, total: SAMPLE_PRODUCTS.length },
        });
      }
      if (url.startsWith('/api/pos/categories')) {
        return createJsonResponse(200, {
          success: true,
          data: { categories: SAMPLE_CATEGORIES, total: SAMPLE_CATEGORIES.length },
        });
      }
      if (url.startsWith('/api/pos/tables')) {
        return createJsonResponse(200, {
          success: true,
          data: { tables: SAMPLE_TABLES, total: SAMPLE_TABLES.length },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const catalog = await fetchPosCatalog();
    assert.strictEqual(catalog.products.length, 2);
    assert.strictEqual(catalog.categories.length, 5);
    assert.strictEqual(catalog.tables.length, 2);
    assert(seenUrls.includes('/api/pos/products'));
    assert(seenUrls.includes('/api/pos/categories?activeOnly=true'));
    assert(seenUrls.includes('/api/pos/tables'));
    for (const auth of seenAuth) {
      assert.strictEqual(auth, `Bearer ${SAMPLE_TOKEN}`);
    }

    // Query filters
    seenUrls.length = 0;
    await fetchPosProducts({
      categoryId: SAMPLE_CATEGORIES[1].id,
      search: ' Amok ',
      availableOnly: true,
    });
    assert.strictEqual(
      seenUrls[0],
      `/api/pos/products?categoryId=${SAMPLE_CATEGORIES[1].id}&search=Amok&availableOnly=true`
    );

    await fetchPosCategories({ activeOnly: false });
    await fetchPosTables({ status: 'AVAILABLE' });
    console.log('✓ 2. Endpoint calls and auth headers verified.');

    // 3. Error normalization
    console.log('3. Testing API error handling & retry recovery ...');
    globalThis.fetch = (async () =>
      createJsonResponse(403, {
        success: false,
        error: 'Insufficient privileges: missing permission(s) [pos.use]',
      })) as typeof fetch;

    await assert.rejects(
      () => fetchPosCatalog(),
      (err: unknown) => isApiError(err) && err.status === 403
    );
    console.log('✓ 3. Error handling verified.');

    console.log('\n✔ ALL STEP 6A POS API SERVICE TESTS PASSED!');
  } finally {
    globalThis.fetch = originalFetch;
    clearToken();
  }
}

runPosApiTests().catch((err) => {
  console.error('\n❌ STEP 6A POS API SERVICE TESTS FAILED:', err);
  process.exit(1);
});
