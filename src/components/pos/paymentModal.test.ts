/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PaymentModal } from './PaymentModal';
import {
  buildUsdQuickBillOptions,
  canSubmitPaymentAction,
  evaluateCashInputState,
} from './paymentModalUtils';
import {
  buildCompletedReceipt,
  buildSettledPaymentSnapshotFromTransaction,
  UsePosCheckoutResult,
} from '../../hooks/usePosCheckout';
import { BackendPosCheckoutTransactionDto } from '../../services/posCheckoutApi';
import { BackendPosOrderDto } from '../../services/posOrderApi';

const SAMPLE_TX: BackendPosCheckoutTransactionDto = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  transactionNumber: 'TX-20261127-STEP7F',
  sessionId: 'bbbb1111-1111-4111-8111-111111111111',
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
  cashier: { id: 'user-1', name: 'Admin' },
  completedAt: null,
  createdAt: '2026-11-27T08:00:00.000Z',
  updatedAt: '2026-11-27T08:00:00.000Z',
};

function makeCheckoutStub(
  overrides: Partial<UsePosCheckoutResult> = {}
): UsePosCheckoutResult {
  return {
    phase: 'ready_for_payment',
    targetOrder: null,
    transaction: SAMPLE_TX,
    paymentResult: null,
    finalizationResult: null,
    completedReceipt: null,
    remainingBalanceCents: 1430,
    error: null,
    isBusy: false,
    isCancellingCheckout: false,
    startCheckout: async () => {},
    retryCheckout: async () => {},
    submitUsdCashPayment: async () => {},
    retryFinalization: async () => {},
    cancelUnpaidCheckout: async () => true,
    resetCheckout: () => {},
    ...overrides,
  };
}

function runPaymentModalUxTests() {
  console.log('====================================================================');
  console.log('STEP 7F: PAYMENT MODAL UX TESTS');
  console.log('====================================================================\n');

  // 1. Exact + $5, $10, $20, $50, $100 quick bill buttons
  console.log('1. Testing Exact + $5, $10, $20, $50, $100 quick USD bills ...');
  const bills = buildUsdQuickBillOptions(1430);
  assert.deepStrictEqual(
    bills.map((b) => b.label),
    ['Exact ($14.30)', '$5', '$10', '$20', '$50', '$100']
  );
  assert.deepStrictEqual(
    bills.map((b) => b.value),
    ['14.30', '5.00', '10.00', '20.00', '50.00', '100.00']
  );

  // Quick bill below required payment ($5, $10 when due is $14.30) populates value cleanly
  // while refusing submission and displaying insufficient warning
  const fiveDollarEval = evaluateCashInputState('5.00', 1430, true);
  assert.strictEqual(fiveDollarEval.isValidForSubmit, false);
  assert.strictEqual(fiveDollarEval.validationSeverity, 'warning');
  assert.ok(fiveDollarEval.validationMessage?.includes('$9.30'));

  const tenDollarEval = evaluateCashInputState('10.00', 1430, true);
  assert.strictEqual(tenDollarEval.isValidForSubmit, false);

  // Quick bill >= due ($20.00) allows submission and calculates exact change ($5.70)
  const twentyDollarEval = evaluateCashInputState('20.00', 1430, true);
  assert.strictEqual(twentyDollarEval.isValidForSubmit, true);
  assert.strictEqual(twentyDollarEval.changeCents, 570);
  assert.strictEqual(twentyDollarEval.validationMessage, null);

  const exactEval = evaluateCashInputState('14.30', 1430, true);
  assert.strictEqual(exactEval.isValidForSubmit, true);
  assert.strictEqual(exactEval.changeCents, 0);
  console.log('   PASSED\n');

  // 2. Typing intermediate values should NOT flash errors prematurely
  console.log('2. Testing intermediate typing vs submit-triggered validation ...');
  const intermediateDot = evaluateCashInputState('20.', 1430, false);
  assert.strictEqual(intermediateDot.isIntermediateTyping, true);
  assert.strictEqual(intermediateDot.validationMessage, null);
  assert.strictEqual(intermediateDot.isValidForSubmit, false);

  const typingDigit2 = evaluateCashInputState('2', 1430, false);
  assert.strictEqual(typingDigit2.validationMessage, null);
  assert.strictEqual(typingDigit2.isValidForSubmit, false);

  // On submit attempt with invalid value ('abc' or '12.345' or empty), error displays and submission blocks
  const invalidOnSubmit = evaluateCashInputState('abc', 1430, true);
  assert.strictEqual(invalidOnSubmit.isValidForSubmit, false);
  assert.strictEqual(invalidOnSubmit.validationSeverity, 'error');
  assert.ok(invalidOnSubmit.validationMessage?.includes('valid USD amount'));

  const emptyOnSubmit = evaluateCashInputState('', 1430, true);
  assert.strictEqual(emptyOnSubmit.isValidForSubmit, false);
  assert.strictEqual(emptyOnSubmit.validationSeverity, 'error');
  console.log('   PASSED\n');

  // 3. Duplicate submission & Enter submit gating
  console.log('3. Testing Enter / duplicate submission prevention & recovery gating ...');
  assert.strictEqual(
    canSubmitPaymentAction({
      phase: 'ready_for_payment',
      hasTransaction: true,
      hasRecordedPayment: false,
      isBusy: false,
      isCashValidForSubmit: true,
    }),
    true
  );
  assert.strictEqual(
    canSubmitPaymentAction({
      phase: 'collecting_payment',
      hasTransaction: true,
      hasRecordedPayment: false,
      isBusy: true,
      isCashValidForSubmit: true,
    }),
    false
  );
  assert.strictEqual(
    canSubmitPaymentAction({
      phase: 'finalization_error',
      hasTransaction: true,
      hasRecordedPayment: true,
      isBusy: false,
      isCashValidForSubmit: true,
    }),
    false
  );
  console.log('   PASSED\n');

  // 4. Rendered PaymentModal HTML assertions (inputMode="decimal", quick bills, compact unavailable methods, recovery)
  console.log('4. Testing PaymentModal rendered markup across ready and recovery phases ...');
  const readyHtml = renderToStaticMarkup(
    React.createElement(PaymentModal, {
      isOpen: true,
      onClose: () => {},
      orderDraft: {
        orderNumber: '#1099',
        tableName: 'Table 01',
        note: '',
        status: 'Pending',
        items: [],
        subtotal: 13,
        tax: 1.3,
        serviceCharge: 0,
        total: 14.3,
      },
      checkout: makeCheckoutStub(),
    })
  );
  assert.ok(readyHtml.includes('inputMode="decimal"'));
  assert.strictEqual(readyHtml.includes('type="number"'), false);
  assert.ok(readyHtml.includes('Exact ($14.30)'));
  assert.ok(readyHtml.includes('$5'));
  assert.ok(readyHtml.includes('$10'));
  assert.ok(readyHtml.includes('$20'));
  assert.ok(readyHtml.includes('$50'));
  assert.ok(readyHtml.includes('$100'));
  assert.ok(readyHtml.includes('KHR'));
  assert.ok(readyHtml.includes('Card'));
  assert.ok(readyHtml.includes('QR Pay'));
  assert.ok(readyHtml.includes('type="submit"'));

  const recoveryHtml = renderToStaticMarkup(
    React.createElement(PaymentModal, {
      isOpen: true,
      onClose: () => {},
      orderDraft: {
        orderNumber: '#1099',
        tableName: 'Table 01',
        note: '',
        status: 'Pending',
        items: [],
        subtotal: 13,
        tax: 1.3,
        serviceCharge: 0,
        total: 14.3,
      },
      checkout: makeCheckoutStub({
        phase: 'finalization_error',
        error: 'Temporary database lock',
        paymentResult: {
          payment: {
            id: 'pay-1',
            transactionId: SAMPLE_TX.id,
            cashierId: 'user-1',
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
            ...SAMPLE_TX,
            amountPaid: '14.30',
            remainingBalance: '0.00',
            paymentStatus: 'PAID',
            status: 'COMPLETED',
            completedAt: '2026-11-27T08:01:00.000Z',
          },
          idempotentReplay: false,
        },
      }),
    })
  );
  assert.ok(recoveryHtml.includes('USD Cash Payment Recorded — Do Not Collect Again'));
  assert.ok(recoveryHtml.includes('Retry Finalization'));
  assert.strictEqual(recoveryHtml.includes('cash-received-input'), false);
  console.log('   PASSED\n');

  // 5. STEP 7G Itemized Receipt Snapshot, Summary, Long Names, DINE_IN / TAKEAWAY, & Print CSS
  console.log('5. Testing STEP 7G itemized receipt snapshot, summary fields, DINE_IN/TAKEAWAY, and print CSS ...');
  const LONG_DISH_NAME =
    'Royal Cambodian Coconut Steamed Fish Amok wrapped in Fresh Banana Leaf';
  const orderWith1Item: BackendPosOrderDto = {
    id: 'ord-1',
    orderNumber: '#2041',
    source: 'POS',
    orderType: 'DINE_IN',
    status: 'COMPLETED',
    paymentStatus: 'PAID',
    sessionId: SAMPLE_TX.sessionId,
    customerId: null,
    customer: null,
    session: {
      id: SAMPLE_TX.sessionId!,
      sessionNumber: 'SES-2041',
      status: 'COMPLETED',
      tableId: 'tbl-1',
      totalAmount: '14.30',
      table: { id: 'tbl-1', legacyId: 't1', name: 'Table 01', section: 'Main', status: 'AVAILABLE' },
    },
    subtotal: '13.00',
    taxAmount: '1.30',
    serviceChargeAmount: '0.00',
    discountAmount: '0.00',
    total: '14.30',
    notes: null,
    cancellationReason: null,
    cancelledAt: null,
    createdAt: '2026-11-27T08:00:00.000Z',
    updatedAt: '2026-11-27T08:01:00.000Z',
    items: [
      {
        id: 'oi-1',
        orderId: 'ord-1',
        productId: 'prod-1',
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

  const settledPayment = {
    payment: {
      id: 'pay-receipt-1',
      transactionId: SAMPLE_TX.id,
      cashierId: 'user-1',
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
      idempotencyKey: 'pay-key-receipt-1',
      paidAt: '2026-11-27T08:01:00.000Z',
      createdAt: '2026-11-27T08:01:00.000Z',
    },
    transaction: {
      ...SAMPLE_TX,
      subtotal: '13.00',
      taxAmount: '1.30',
      serviceChargeAmount: '0.65',
      grossAmount: '14.95',
      amountPaid: '14.95',
      remainingBalance: '0.00',
      paymentStatus: 'PAID',
      status: 'COMPLETED',
      completedAt: '2026-11-27T08:01:00.000Z',
    },
    idempotentReplay: false,
  };

  const singleItemReceipt = buildCompletedReceipt(
    {
      ...SAMPLE_TX,
      subtotal: '13.00',
      taxAmount: '1.30',
      serviceChargeAmount: '0.65',
      grossAmount: '14.95',
      amountPaid: '14.95',
      paymentStatus: 'PAID',
      status: 'COMPLETED',
      completedAt: '2026-11-27T08:01:00.000Z',
    },
    settledPayment,
    orderWith1Item
  );
  assert.strictEqual(singleItemReceipt.items.length, 1);
  assert.strictEqual(singleItemReceipt.items[0].name, 'Fish Amok');
  assert.strictEqual(singleItemReceipt.items[0].quantity, 2);
  assert.strictEqual(singleItemReceipt.items[0].unitPrice, 6.5);
  assert.strictEqual(singleItemReceipt.items[0].lineTotal, 13);

  // Even when live orderDraft.items is emptied after finalization, completedReceipt still renders itemized lines
  const dineInReceiptHtml = renderToStaticMarkup(
    React.createElement(PaymentModal, {
      isOpen: true,
      onClose: () => {},
      restaurantName: 'Autumn',
      orderDraft: {
        orderNumber: '',
        tableName: '',
        note: '',
        status: 'Draft',
        items: [],
        subtotal: 0,
        total: 0,
      },
      checkout: makeCheckoutStub({
        phase: 'completed',
        completedReceipt: singleItemReceipt,
      }),
    })
  );
  assert.ok(dineInReceiptHtml.includes('Autumn'));
  assert.ok(dineInReceiptHtml.includes('receipt-itemized-list'));
  assert.ok(dineInReceiptHtml.includes('Fish Amok'));
  assert.ok(dineInReceiptHtml.includes('x2'));
  assert.ok(dineInReceiptHtml.includes('$6.50'));
  assert.ok(dineInReceiptHtml.includes('$13.00'));
  assert.ok(dineInReceiptHtml.includes('Table 01'));
  assert.ok(dineInReceiptHtml.includes('Subtotal:'));
  assert.ok(dineInReceiptHtml.includes('Tax:'));
  assert.ok(dineInReceiptHtml.includes('$1.30'));
  assert.ok(dineInReceiptHtml.includes('Service Charge:'));
  assert.ok(dineInReceiptHtml.includes('$0.65'));
  assert.ok(dineInReceiptHtml.includes('$14.95'));
  assert.ok(dineInReceiptHtml.includes('Amount Paid:'));
  assert.ok(dineInReceiptHtml.includes('$20.00'));
  assert.ok(dineInReceiptHtml.includes('$5.70'));
  assert.ok(dineInReceiptHtml.includes('CASH (USD)'));
  assert.ok(dineInReceiptHtml.includes('pos-modal-backdrop'));
  assert.ok(dineInReceiptHtml.includes('pos-modal-dialog'));
  assert.ok(dineInReceiptHtml.includes('pos-modal-body'));

  // Multi-item TAKEAWAY receipt with long product name & no table line
  const multiTakeawayOrder: BackendPosOrderDto = {
    ...orderWith1Item,
    orderType: 'TAKEAWAY',
    sessionId: null,
    session: null,
    items: [
      {
        ...orderWith1Item.items[0],
        id: 'oi-long',
        productName: LONG_DISH_NAME,
        quantity: 3,
        unitPrice: '5.50',
        lineTotal: '16.50',
      },
      {
        ...orderWith1Item.items[0],
        id: 'oi-drink',
        productName: 'Iced Latte',
        quantity: 2,
        unitPrice: '3.25',
        lineTotal: '6.50',
      },
    ],
  };
  const takeawayReceipt = buildCompletedReceipt(
    {
      ...SAMPLE_TX,
      sessionId: null,
      directOrderId: 'ord-1',
      tableName: null,
      orderType: 'TAKEAWAY',
      subtotal: '23.00',
      taxAmount: '0.00',
      serviceChargeAmount: '0.00',
      grossAmount: '23.00',
      amountPaid: '23.00',
      paymentStatus: 'PAID',
      status: 'COMPLETED',
    },
    {
      ...settledPayment,
      payment: {
        ...settledPayment.payment,
        amount: '23.00',
        cashReceived: '25.00',
        changeGiven: '2.00',
      },
    },
    multiTakeawayOrder
  );
  const takeawayReceiptHtml = renderToStaticMarkup(
    React.createElement(PaymentModal, {
      isOpen: true,
      onClose: () => {},
      orderDraft: {
        orderNumber: '',
        note: '',
        status: 'Draft',
        items: [],
        subtotal: 0,
        total: 0,
      },
      checkout: makeCheckoutStub({
        phase: 'completed',
        completedReceipt: takeawayReceipt,
      }),
    })
  );
  assert.ok(takeawayReceiptHtml.includes(LONG_DISH_NAME));
  assert.ok(takeawayReceiptHtml.includes('break-words'));
  assert.ok(takeawayReceiptHtml.includes('x3'));
  assert.ok(takeawayReceiptHtml.includes('$16.50'));
  assert.ok(takeawayReceiptHtml.includes('Iced Latte'));
  assert.ok(takeawayReceiptHtml.includes('x2'));
  assert.ok(takeawayReceiptHtml.includes('TAKEAWAY'));
  assert.strictEqual(takeawayReceiptHtml.includes('Table:'), false);
  assert.ok(takeawayReceiptHtml.includes('$25.00'));
  assert.ok(takeawayReceiptHtml.includes('$2.00'));

  // Print CSS check (src/index.css)
  const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  assert.ok(indexCss.includes('@media print'));
  assert.ok(indexCss.includes('#dashboard-layout-root'));
  assert.ok(indexCss.includes('#tab-panel-container'));
  assert.ok(indexCss.includes('.pos-modal-backdrop'));
  assert.ok(indexCss.includes('.pos-modal-dialog'));
  assert.ok(indexCss.includes('.pos-modal-body'));
  assert.ok(indexCss.includes('transform: none !important'));
  assert.ok(indexCss.includes('max-height: none !important'));
  assert.ok(indexCss.includes('overflow: visible !important'));
  assert.ok(indexCss.includes('#printable-receipt'));
  console.log('   PASSED\n');

  console.log('6. Testing BUG-06 completed/paid checkout replay recovery ...');
  const settledReplayTx: BackendPosCheckoutTransactionDto = {
    ...SAMPLE_TX,
    status: 'COMPLETED',
    paymentStatus: 'PAID',
    amountPaid: '14.30',
    completedAt: '2026-11-30T16:30:00.000Z',
  };
  const recoveredPayment = buildSettledPaymentSnapshotFromTransaction(settledReplayTx);
  assert.strictEqual(recoveredPayment.payment.status, 'SUCCESS');
  assert.strictEqual(recoveredPayment.payment.method, 'CASH');
  assert.strictEqual(recoveredPayment.payment.currency, 'USD');
  assert.strictEqual(recoveredPayment.payment.amount, '14.30');
  assert.strictEqual(recoveredPayment.transaction.remainingBalance, '0.00');
  assert.strictEqual(recoveredPayment.idempotentReplay, true);

  // Recovered payment snapshot produces a valid receipt and blocks duplicate payment submission
  const recoveredReceipt = buildCompletedReceipt(settledReplayTx, recoveredPayment, orderWith1Item);
  assert.strictEqual(recoveredReceipt.transactionId, settledReplayTx.id);
  assert.strictEqual(recoveredReceipt.amountPaid, 14.3);
  assert.strictEqual(
    canSubmitPaymentAction({
      phase: 'finalizing',
      isBusy: true,
      hasTransaction: true,
      hasRecordedPayment: true,
      isCashValidForSubmit: true,
    }),
    false
  );

  // Verify usePosCheckout triggers executeFinalize on COMPLETED + PAID replay instead of dead-ending
  const usePosCheckoutSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/usePosCheckout.ts'),
    'utf8'
  );
  assert.ok(usePosCheckoutSrc.includes('buildSettledPaymentSnapshotFromTransaction(response.transaction)'));
  assert.ok(usePosCheckoutSrc.includes('await executeFinalize(settledReplayTx, settledReplayPayment, order)'));
  console.log('   PASSED\n');

  console.log('7. Testing BUG-07 SaleReceiptModal uses global print CSS without duplicate @media print ...');
  const saleReceiptModalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/sales/SaleReceiptModal.tsx'),
    'utf8'
  );
  assert.strictEqual(
    saleReceiptModalSrc.includes('@media print'),
    false,
    'SaleReceiptModal must rely on global src/index.css @media print rules'
  );
  assert.ok(saleReceiptModalSrc.includes('id="printable-receipt"'));
  assert.ok(saleReceiptModalSrc.includes('no-print'));
  assert.ok(saleReceiptModalSrc.includes('window.print()'));
  console.log('   PASSED\n');

  console.log('ALL STEP 7F, 7G, BUG-06 & BUG-07 RECEIPT AND MODAL UX TESTS PASSED!');
}

runPaymentModalUxTests();
