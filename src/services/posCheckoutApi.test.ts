/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import {
  cancelCheckoutTransaction,
  centsToUsdNumber,
  centsToUsdString,
  collectUsdCashPayment,
  computeRemainingBalanceCents,
  createDineInCheckout,
  createDirectOrderCheckout,
  decimalStringToCents,
  finalizeCheckoutTransaction,
  getCheckoutTransaction,
  parseUsdInputToCents,
  BackendPosCheckoutTransactionDto,
} from './posCheckoutApi';
import { isApiError } from './api/errors';
import { clearToken, setToken } from './authApi';

function createJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

const SAMPLE_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.posCheckoutTest.sig';
const TX_UUID = 'aaaa1111-1111-4111-8111-111111111111';
const SESSION_UUID = 'bbbb1111-1111-4111-8111-111111111111';
const ORDER_UUID = 'cccc1111-1111-4111-8111-111111111111';
const PAYMENT_UUID = 'dddd1111-1111-4111-8111-111111111111';

const SAMPLE_ACTIVE_TX: BackendPosCheckoutTransactionDto = {
  id: TX_UUID,
  transactionNumber: 'TX-20261127-ABCD1234',
  sessionId: SESSION_UUID,
  directOrderId: null,
  tableName: 'Table 01',
  orderType: 'DINE_IN',
  currency: 'USD',
  subtotal: '13.00',
  taxAmount: '1.30',
  serviceChargeAmount: '0.00',
  discountAmount: '0.00',
  grossAmount: '14.30',
  amountPaid: '0.00',
  writeOffAmount: '0.00',
  paymentStatus: 'UNPAID',
  status: 'ACTIVE',
  isSplitPayment: false,
  paymentSummary: '',
  itemSummary: '2x Fish Amok',
  notes: null,
  customer: null,
  cashier: { id: 'eeee1111-1111-4111-8111-111111111111', name: 'Admin' },
  completedAt: null,
  createdAt: '2026-11-27T08:00:00.000Z',
  updatedAt: '2026-11-27T08:00:00.000Z',
};

async function runPosCheckoutApiTests() {
  console.log('====================================================================');
  console.log('STEP 6C: FRONTEND POS CHECKOUT & USD CASH PAYMENT API TESTS');
  console.log('====================================================================\n');

  const originalFetch = globalThis.fetch;

  try {
    setToken(SAMPLE_TOKEN);

    // 1. Exact integer cent helpers & remaining balance
    console.log('1. Testing exact USD integer cent math and remaining balance ...');
    assert.strictEqual(parseUsdInputToCents('20'), 2000);
    assert.strictEqual(parseUsdInputToCents('14.30'), 1430);
    assert.strictEqual(parseUsdInputToCents('0'), null);
    assert.strictEqual(parseUsdInputToCents('-5.00'), null);
    assert.strictEqual(parseUsdInputToCents('12.345'), null);
    assert.strictEqual(decimalStringToCents('14.30'), 1430);
    assert.strictEqual(centsToUsdString(570), '5.70');
    assert.strictEqual(centsToUsdNumber(1430), 14.3);
    assert.strictEqual(computeRemainingBalanceCents(SAMPLE_ACTIVE_TX), 1430);
    assert.strictEqual(
      computeRemainingBalanceCents({
        grossAmount: '14.30',
        amountPaid: '10.00',
        writeOffAmount: '0.00',
      }),
      430
    );
    console.log('   PASSED\n');

    // 2. Client validation before network requests
    console.log('2. Testing client-side validation & USD Cash Only guards ...');
    await assert.rejects(
      () => createDineInCheckout({ sessionId: 'not-a-uuid' }),
      (err: unknown) => isApiError(err) && err.status === 400
    );
    await assert.rejects(
      () => createDirectOrderCheckout({ orderId: 'not-a-uuid' }),
      (err: unknown) => isApiError(err) && err.status === 400
    );
    await assert.rejects(
      () =>
        collectUsdCashPayment(TX_UUID, {
          amount: '14.30',
          cashReceived: '10.00',
        }),
      (err: unknown) => isApiError(err) && err.status === 400 && err.message.includes('greater than or equal')
    );
    await assert.rejects(
      () =>
        collectUsdCashPayment(TX_UUID, {
          amount: '14.30',
          cashReceived: 'abc',
        }),
      (err: unknown) => isApiError(err) && err.status === 400
    );
    console.log('   PASSED\n');

    // 3. DINE_IN, TAKEAWAY/DELIVERY checkout, GET, cash payment, cancel, finalize
    console.log('3. Testing checkout, USD cash payment, cancel, and finalization requests ...');
    const recordedCalls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method || 'GET';
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : undefined;
      recordedCalls.push({ url, method, body });

      if (url.endsWith('/pos/checkout/dine-in')) {
        return createJsonResponse(201, {
          success: true,
          data: { transaction: SAMPLE_ACTIVE_TX, idempotentReplay: false },
        });
      }
      if (url.endsWith('/pos/checkout/order')) {
        return createJsonResponse(201, {
          success: true,
          data: {
            transaction: {
              ...SAMPLE_ACTIVE_TX,
              sessionId: null,
              directOrderId: ORDER_UUID,
              tableName: null,
              orderType: 'TAKEAWAY',
            },
            idempotentReplay: false,
          },
        });
      }
      if (url.endsWith(`/pos/checkout/${TX_UUID}`) && method === 'GET') {
        return createJsonResponse(200, {
          success: true,
          data: { transaction: SAMPLE_ACTIVE_TX },
        });
      }
      if (url.endsWith(`/pos/checkout/${TX_UUID}/payments/cash`)) {
        return createJsonResponse(201, {
          success: true,
          data: {
            payment: {
              id: PAYMENT_UUID,
              transactionId: TX_UUID,
              cashierId: 'eeee1111-1111-4111-8111-111111111111',
              method: 'CASH',
              status: 'SUCCESS',
              currency: 'USD',
              amount: '14.30',
              tenderCurrency: 'USD',
              tenderAmount: '14.30',
              exchangeRate: '1.0000',
              cashReceived: '20.00',
              changeGiven: '5.70',
              roundingAdjustment: '0.00',
              idempotencyKey: 'pay-key-1',
              paidAt: '2026-11-27T08:01:00.000Z',
              createdAt: '2026-11-27T08:01:00.000Z',
            },
            transaction: {
              ...SAMPLE_ACTIVE_TX,
              amountPaid: '14.30',
              remainingBalance: '0.00',
              paymentStatus: 'PAID',
              status: 'COMPLETED',
              paymentSummary: 'Cash ($14.30)',
              completedAt: '2026-11-27T08:01:00.000Z',
            },
            idempotentReplay: false,
          },
        });
      }
      if (url.endsWith(`/pos/checkout/${TX_UUID}/finalize`)) {
        return createJsonResponse(200, {
          success: true,
          data: {
            transaction: {
              ...SAMPLE_ACTIVE_TX,
              amountPaid: '14.30',
              paymentStatus: 'PAID',
              status: 'COMPLETED',
              paymentSummary: 'Cash ($14.30)',
              completedAt: '2026-11-27T08:01:00.000Z',
            },
            finalizedOrderIds: [ORDER_UUID],
            session: {
              id: SESSION_UUID,
              status: 'COMPLETED',
              closedAt: '2026-11-27T08:01:05.000Z',
              paidAmount: '14.30',
            },
            table: {
              id: 'ffff1111-1111-4111-8111-111111111111',
              status: 'AVAILABLE',
              isActive: false,
              totalAmount: '0.00',
            },
            alreadyFinalized: false,
            idempotentReplay: false,
          },
        });
      }
      if (url.endsWith(`/pos/checkout/${TX_UUID}/cancel`)) {
        return createJsonResponse(200, {
          success: true,
          data: {
            transaction: { ...SAMPLE_ACTIVE_TX, status: 'CANCELLED' },
            alreadyCancelled: false,
            idempotentReplay: false,
            message: 'Checkout transaction cancelled',
          },
        });
      }
      throw new Error(`Unexpected endpoint called: ${method} ${url}`);
    };

    const dineInRes = await createDineInCheckout({
      sessionId: SESSION_UUID,
      idempotencyKey: 'chk-dine-1',
    });
    assert.strictEqual(dineInRes.transaction.id, TX_UUID);

    const directRes = await createDirectOrderCheckout({
      orderId: ORDER_UUID,
      idempotencyKey: 'chk-direct-1',
    });
    assert.strictEqual(directRes.transaction.orderType, 'TAKEAWAY');

    const loaded = await getCheckoutTransaction(TX_UUID);
    assert.strictEqual(loaded.transactionNumber, SAMPLE_ACTIVE_TX.transactionNumber);

    const paymentRes = await collectUsdCashPayment(TX_UUID, {
      amount: '14.30',
      cashReceived: '20',
      idempotencyKey: 'pay-key-1',
    });
    assert.strictEqual(paymentRes.payment.method, 'CASH');
    assert.strictEqual(paymentRes.payment.currency, 'USD');
    assert.strictEqual(paymentRes.payment.changeGiven, '5.70');
    assert.strictEqual(paymentRes.transaction.status, 'COMPLETED');

    const cashCall = recordedCalls.find((c) => c.url.endsWith('/payments/cash'));
    assert.strictEqual(cashCall?.body?.method, 'CASH');
    assert.strictEqual(cashCall?.body?.currency, 'USD');
    assert.strictEqual(cashCall?.body?.amount, '14.30');
    assert.strictEqual(cashCall?.body?.cashReceived, '20.00');
    assert.strictEqual(cashCall?.body?.idempotencyKey, 'pay-key-1');

    const finalizedRes = await finalizeCheckoutTransaction(TX_UUID, {
      idempotencyKey: 'fin-key-1',
    });
    assert.strictEqual(finalizedRes.table?.status, 'AVAILABLE');
    assert.strictEqual(finalizedRes.session?.status, 'COMPLETED');
    assert.deepStrictEqual(finalizedRes.finalizedOrderIds, [ORDER_UUID]);

    const cancelRes = await cancelCheckoutTransaction(TX_UUID, { reason: 'Changed mind' });
    assert.strictEqual(cancelRes.transaction.status, 'CANCELLED');
    console.log('   PASSED\n');

    // 4. Error propagation (no fake success or silent legacy fallback)
    console.log('4. Testing error propagation on checkout/payment/finalize failure ...');
    globalThis.fetch = async () =>
      createJsonResponse(409, {
        success: false,
        message: 'An active checkout transaction already exists for this order',
        code: 'CONFLICT',
      });

    await assert.rejects(
      () => createDirectOrderCheckout({ orderId: ORDER_UUID }),
      (err: unknown) =>
        isApiError(err) && err.status === 409 && err.message.includes('active checkout transaction')
    );

    globalThis.fetch = async () =>
      createJsonResponse(500, {
        success: false,
        message: 'Database finalization timeout',
        code: 'INTERNAL_ERROR',
      });

    await assert.rejects(
      () => finalizeCheckoutTransaction(TX_UUID, { idempotencyKey: 'fin-retry-1' }),
      (err: unknown) =>
        isApiError(err) && err.status === 500 && err.message.includes('finalization timeout')
    );
    console.log('   PASSED\n');

    console.log('ALL STEP 6C FRONTEND POS CHECKOUT & USD CASH PAYMENT TESTS PASSED!');
  } finally {
    clearToken();
    globalThis.fetch = originalFetch;
  }
}

runPosCheckoutApiTests().catch((err) => {
  console.error('POS Checkout API test suite failed:', err);
  process.exit(1);
});
