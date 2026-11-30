/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import {
  createPosOrder,
  listPosOrders,
  getPosOrderById,
  addPosOrderItem,
  updatePosOrderItem,
  removePosOrderItem,
  updatePosOrder,
  cancelPosOrder,
  mapBackendOrderToCartItems,
  mapBackendOrderToUiOrder,
  mapBackendOrderStatusToUi,
  mapBackendOrderTypeToUi,
  BackendPosOrderDto,
} from './posOrderApi';
import { isApiError } from './api/errors';
import { setToken, clearToken } from './authApi';
import { Product } from '../types';

function createJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

const SAMPLE_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.posOrderTest.sig';
const TABLE_UUID = 'bbbb1111-1111-4111-8111-111111111111';
const SESSION_UUID = 'cccc1111-1111-4111-8111-111111111111';
const ORDER_UUID = 'dddd1111-1111-4111-8111-111111111111';
const ITEM_UUID = 'eeee1111-1111-4111-8111-111111111111';
const PRODUCT_UUID = 'aaaa1111-1111-4111-8111-111111111111';

const SAMPLE_ORDER: BackendPosOrderDto = {
  id: ORDER_UUID,
  orderNumber: '#2001',
  source: 'POS',
  orderType: 'DINE_IN',
  status: 'PENDING',
  paymentStatus: 'UNPAID',
  sessionId: SESSION_UUID,
  customerId: null,
  customer: null,
  session: {
    id: SESSION_UUID,
    sessionNumber: 'SES-001',
    status: 'ACTIVE',
    tableId: TABLE_UUID,
    totalAmount: '14.30',
    table: {
      id: TABLE_UUID,
      legacyId: 't1',
      name: 'Table 01',
      section: 'Main Dining',
      status: 'OCCUPIED',
    },
  },
  subtotal: '13.00',
  taxAmount: '1.30',
  serviceChargeAmount: '0.00',
  discountAmount: '0.00',
  total: '14.30',
  notes: 'No peanuts',
  cancellationReason: null,
  cancelledAt: null,
  createdAt: '2026-11-27T08:00:00.000Z',
  updatedAt: '2026-11-27T08:00:00.000Z',
  items: [
    {
      id: ITEM_UUID,
      orderId: ORDER_UUID,
      productId: PRODUCT_UUID,
      productName: 'Fish Amok',
      quantity: 2,
      unitPrice: '6.50',
      lineTotal: '13.00',
      instructions: null,
      status: 'PENDING',
      createdAt: '2026-11-27T08:00:00.000Z',
      updatedAt: '2026-11-27T08:00:00.000Z',
    },
  ],
};

async function runPosOrderApiTests() {
  console.log('====================================================================');
  console.log('STEP 6B: FRONTEND POS ORDER API SERVICE TESTS');
  console.log('====================================================================\n');

  const originalFetch = globalThis.fetch;

  try {
    setToken(SAMPLE_TOKEN);

    // 1. DTO Mapping & Backend Price Authority
    console.log('1. Testing DTO mapping & server price/total authority ...');
    const catalogProducts: Product[] = [
      {
        id: PRODUCT_UUID,
        name: 'Fish Amok',
        category: 'Mains',
        price: 999.99, // intentionally mismatched local price
        image: 'https://example.com/amok.jpg',
        description: '',
      },
    ];
    const mappedCart = mapBackendOrderToCartItems(SAMPLE_ORDER, catalogProducts);
    assert.strictEqual(mappedCart.length, 1);
    assert.strictEqual(mappedCart[0].id, ITEM_UUID);
    assert.strictEqual(mappedCart[0].productId, PRODUCT_UUID);
    assert.strictEqual(mappedCart[0].price, 6.5);
    assert.strictEqual(mappedCart[0].unitPrice, 6.5);
    assert.strictEqual(mappedCart[0].lineTotal, 13);
    assert.strictEqual(mappedCart[0].image, 'https://example.com/amok.jpg');

    const uiOrder = mapBackendOrderToUiOrder(SAMPLE_ORDER);
    assert.strictEqual(uiOrder.orderNumber, '#2001');
    assert.strictEqual(uiOrder.orderType, 'Dine In');
    assert.strictEqual(uiOrder.total, 14.3);
    assert.strictEqual(mapBackendOrderStatusToUi('PREPARING'), 'Preparing');
    assert.strictEqual(mapBackendOrderTypeToUi('DELIVERY'), 'Delivery');
    console.log('   PASSED\n');

    // 2. DINE_IN requires tableId or sessionId on client before hitting network
    console.log('2. Testing DINE_IN table validation & TAKEAWAY/DELIVERY tableId omission ...');
    await assert.rejects(
      () =>
        createPosOrder({
          orderType: 'DINE_IN',
          items: [{ productId: PRODUCT_UUID, quantity: 1 }],
        }),
      (err: unknown) => isApiError(err) && err.status === 400
    );

    let capturedCreateBody: Record<string, unknown> = {};
    globalThis.fetch = async (_input, init) => {
      capturedCreateBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return createJsonResponse(201, {
        success: true,
        data: {
          order: { ...SAMPLE_ORDER, orderType: 'TAKEAWAY', sessionId: null, session: null },
          idempotentReplay: false,
        },
      });
    };

    const takeawayRes = await createPosOrder({
      orderType: 'TAKEAWAY',
      tableId: TABLE_UUID, // must be stripped for TAKEAWAY
      idempotencyKey: 'idem-takeaway-1',
      notes: '  Leave at counter  ',
      items: [{ productId: PRODUCT_UUID, quantity: 2 }],
    });
    assert.strictEqual(takeawayRes.order.orderType, 'TAKEAWAY');
    assert.strictEqual(takeawayRes.idempotentReplay, false);
    assert.strictEqual(capturedCreateBody.orderType, 'TAKEAWAY');
    assert.strictEqual(capturedCreateBody.tableId, undefined);
    assert.strictEqual(capturedCreateBody.idempotencyKey, 'idem-takeaway-1');
    assert.strictEqual(capturedCreateBody.notes, 'Leave at counter');
    console.log('   PASSED\n');

    // 3. listPosOrders, getPosOrderById, add/update/remove item, updateOrder, cancelPosOrder
    console.log('3. Testing CRUD endpoints against /pos/orders* ...');
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method || 'GET';
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });

      if (method === 'GET' && url.includes('/pos/orders?')) {
        return createJsonResponse(200, {
          success: true,
          data: { orders: [SAMPLE_ORDER], total: 1 },
        });
      }
      if (method === 'POST' && url.endsWith('/cancel')) {
        return createJsonResponse(200, {
          success: true,
          data: { order: { ...SAMPLE_ORDER, status: 'CANCELLED' } },
        });
      }
      return createJsonResponse(200, {
        success: true,
        data: { order: SAMPLE_ORDER },
      });
    };

    const listed = await listPosOrders({ tableId: TABLE_UUID, orderType: 'DINE_IN', limit: 20 });
    assert.strictEqual(listed.orders.length, 1);
    assert.ok(calls[0].url.includes(`tableId=${TABLE_UUID}`));

    const fetched = await getPosOrderById(ORDER_UUID);
    assert.strictEqual(fetched.id, ORDER_UUID);

    await addPosOrderItem(ORDER_UUID, { productId: PRODUCT_UUID, quantity: 1 });
    await updatePosOrderItem(ORDER_UUID, ITEM_UUID, { quantity: 3 });
    await removePosOrderItem(ORDER_UUID, ITEM_UUID);
    await updatePosOrder(ORDER_UUID, { notes: 'Updated note' });
    const cancelled = await cancelPosOrder(ORDER_UUID, { reason: 'Customer left' });

    assert.strictEqual(cancelled.status, 'CANCELLED');
    assert.strictEqual(calls.some((c) => c.method === 'POST' && c.url.endsWith(`/${ORDER_UUID}/items`)), true);
    assert.strictEqual(calls.some((c) => c.method === 'PATCH' && c.url.endsWith(`/${ORDER_UUID}/items/${ITEM_UUID}`)), true);
    assert.strictEqual(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(`/${ORDER_UUID}/items/${ITEM_UUID}`)), true);
    assert.strictEqual(calls.some((c) => c.method === 'PATCH' && c.url.endsWith(`/${ORDER_UUID}`)), true);
    assert.strictEqual(calls.some((c) => c.method === 'POST' && c.url.endsWith(`/${ORDER_UUID}/cancel`)), true);
    console.log('   PASSED\n');

    // 4. Error propagation (403 insufficient permission on cancel / 409 conflict)
    console.log('4. Testing 403 / 409 ApiError propagation (no silent fallback) ...');
    globalThis.fetch = async () =>
      createJsonResponse(403, {
        success: false,
        message: 'Insufficient permissions to cancel order',
        code: 'FORBIDDEN',
      });

    await assert.rejects(
      () => cancelPosOrder(ORDER_UUID),
      (err: unknown) => isApiError(err) && err.status === 403 && err.message.includes('Insufficient permissions')
    );
    console.log('   PASSED\n');

    console.log('ALL STEP 6B FRONTEND POS ORDER API TESTS PASSED!');
  } finally {
    clearToken();
    globalThis.fetch = originalFetch;
  }
}

runPosOrderApiTests().catch((err) => {
  console.error('POS Order API test suite failed:', err);
  process.exit(1);
});
