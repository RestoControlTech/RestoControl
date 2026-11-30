/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { generateToken } from '../src/utils/jwt.js';

async function cleanupRestaurant(restaurantId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica';");
    await tx.payment.deleteMany({ where: { restaurantId } });
    await tx.transaction.deleteMany({ where: { restaurantId } });
    await tx.orderItem.deleteMany({ where: { restaurantId } });
    await tx.order.deleteMany({ where: { restaurantId } });
    await tx.tableSession.deleteMany({ where: { restaurantId } });
    await tx.table.deleteMany({ where: { restaurantId } });
    await tx.customer.deleteMany({ where: { restaurantId } });
    await tx.product.deleteMany({ where: { restaurantId } });
    await tx.category.deleteMany({ where: { restaurantId } });
    await tx.auditLog.deleteMany({ where: { restaurantId } });
    await tx.user.deleteMany({ where: { restaurantId } });
    await tx.rolePermission.deleteMany({ where: { restaurantId } });
    await tx.role.deleteMany({ where: { restaurantId } });
    await tx.restaurant.delete({ where: { id: restaurantId } });
  });
}

async function runPosCashPaymentTests() {
  console.log('====================================================================');
  console.log('STEP 5B-3: USD CASH PAYMENT API TEST SUITE');
  console.log('====================================================================\n');

  const app = createApp();
  const runId = Date.now();

  let restaurantAlpha: any = null;
  let restaurantBeta: any = null;

  try {
    console.log('[SETUP] Provisioning isolated multi-tenant payment fixtures...');

    restaurantAlpha = await prisma.restaurant.create({
      data: {
        name: `Alpha CashPay ${runId}`,
        slug: `alpha-cashpay-${runId}`,
        primaryCurrency: 'USD',
        taxRate: '10.00',
        serviceChargeRate: '5.00',
        isActive: true,
      },
    });

    restaurantBeta = await prisma.restaurant.create({
      data: {
        name: `Beta CashPay ${runId}`,
        slug: `beta-cashpay-${runId}`,
        primaryCurrency: 'USD',
        taxRate: '0.00',
        serviceChargeRate: '0.00',
        isActive: true,
      },
    });

    const permissionCodes = ['pos.use', 'orders.create', 'orders.update', 'orders.view'];
    const perms = await prisma.permission.findMany({
      where: { code: { in: permissionCodes } },
    });
    const permByCode = new Map(perms.map((p) => [p.code, p.id]));

    const roleAlphaStaff = await prisma.role.create({
      data: {
        restaurantId: restaurantAlpha.id,
        name: 'POS_STAFF',
        displayName: 'POS Staff',
        permissions: {
          create: permissionCodes.map((code) => ({ permissionId: permByCode.get(code)! })),
        },
      },
    });

    const roleAlphaPosOnly = await prisma.role.create({
      data: {
        restaurantId: restaurantAlpha.id,
        name: 'POS_ONLY',
        displayName: 'POS Only',
        permissions: {
          create: [{ permissionId: permByCode.get('pos.use')! }],
        },
      },
    });

    const roleAlphaNoPos = await prisma.role.create({
      data: {
        restaurantId: restaurantAlpha.id,
        name: 'NO_POS',
        displayName: 'No POS',
      },
    });

    const roleBetaStaff = await prisma.role.create({
      data: {
        restaurantId: restaurantBeta.id,
        name: 'POS_STAFF',
        displayName: 'POS Staff',
        permissions: {
          create: permissionCodes.map((code) => ({ permissionId: permByCode.get(code)! })),
        },
      },
    });

    const [{ dummyHash }] = await prisma.$queryRaw<Array<{ dummyHash: string }>>`
      SELECT public.crypt('TestCashPay123!', public.gen_salt('bf', 10)) AS "dummyHash"
    `;

    const userAlphaStaff = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaStaff.id,
        name: 'Alpha Cashier',
        email: `alpha-cp-staff-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaPosOnly = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaPosOnly.id,
        name: 'Alpha PosOnly',
        email: `alpha-cp-posonly-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaNoPos = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaNoPos.id,
        name: 'Alpha NoPos',
        email: `alpha-cp-nopos-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userBetaStaff = await prisma.user.create({
      data: {
        restaurantId: restaurantBeta.id,
        roleId: roleBetaStaff.id,
        name: 'Beta Cashier',
        email: `beta-cp-staff-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const tokenAlphaStaff = generateToken({
      userId: userAlphaStaff.id,
      restaurantId: restaurantAlpha.id,
      roleId: roleAlphaStaff.id,
      roleName: roleAlphaStaff.name,
    });
    const tokenAlphaPosOnly = generateToken({
      userId: userAlphaPosOnly.id,
      restaurantId: restaurantAlpha.id,
      roleId: roleAlphaPosOnly.id,
      roleName: roleAlphaPosOnly.name,
    });
    const tokenAlphaNoPos = generateToken({
      userId: userAlphaNoPos.id,
      restaurantId: restaurantAlpha.id,
      roleId: roleAlphaNoPos.id,
      roleName: roleAlphaNoPos.name,
    });
    const tokenBetaStaff = generateToken({
      userId: userBetaStaff.id,
      restaurantId: restaurantBeta.id,
      roleId: roleBetaStaff.id,
      roleName: roleBetaStaff.name,
    });

    const catAlpha = await prisma.category.create({
      data: { restaurantId: restaurantAlpha.id, name: 'Main Dishes', sortOrder: 1 },
    });
    const prodAmok = await prisma.product.create({
      data: {
        restaurantId: restaurantAlpha.id,
        categoryId: catAlpha.id,
        name: 'Fish Amok',
        price: '8.00',
        isAvailable: true,
      },
    });
    const prodLatte = await prisma.product.create({
      data: {
        restaurantId: restaurantAlpha.id,
        categoryId: catAlpha.id,
        name: 'Iced Latte',
        price: '4.00',
        isAvailable: true,
      },
    });

    const table1 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't1',
        name: 'Table 01',
        qrCodeKey: `cp-t1-${runId}`,
      },
    });
    const table2 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't2',
        name: 'Table 02',
        qrCodeKey: `cp-t2-${runId}`,
      },
    });
    const table3 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't3',
        name: 'Table 03',
        qrCodeKey: `cp-t3-${runId}`,
      },
    });

    const fakeUuid = '00000000-0000-4000-8000-000000000099';

    // ------------------------------------------------------------------
    // 1 & 2. Unauthenticated (401) & Permission denied (403)
    // ------------------------------------------------------------------
    console.log('1 & 2. Testing unauthenticated (401) and missing permissions (403) ...');
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/payments/cash`)
          .send({ amount: 10, cashReceived: 10 })
      ).status,
      401
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaNoPos}`)
          .send({ amount: 10, cashReceived: 10 })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaPosOnly}`)
          .send({ amount: 10, cashReceived: 10 })
      ).status,
      403
    );
    console.log('✓ 1 & 2. Auth and RBAC enforced.');

    // Create DINE_IN Order & Checkout Transaction ($16.00 subtotal + $1.60 tax + $0.80 svc = $18.40)
    const dineOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table1.id,
        items: [{ productId: prodAmok.id, quantity: 2 }],
      });
    assert.strictEqual(dineOrdRes.status, 201);
    const dineOrder = dineOrdRes.body.data.order;

    const dineCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: dineOrder.sessionId });
    assert.strictEqual(dineCoRes.status, 201);
    const dineTx = dineCoRes.body.data.transaction;
    assert.strictEqual(dineTx.grossAmount, '18.40');

    // ------------------------------------------------------------------
    // 3 & 13. Tenant isolation & invalid transaction
    // ------------------------------------------------------------------
    console.log('3 & 13. Testing tenant isolation and invalid transaction ID ...');
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ restaurantId: restaurantBeta.id, amount: 18.4, cashReceived: 18.4 })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
          .set('Authorization', `Bearer ${tokenBetaStaff}`)
          .send({ amount: 18.4, cashReceived: 18.4 })
      ).status,
      404
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ amount: 10, cashReceived: 10 })
      ).status,
      404
    );
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/not-a-uuid/payments/cash')
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ amount: 10, cashReceived: 10 })
      ).status,
      400
    );
    console.log('✓ 3 & 13. Tenant isolation and invalid transaction handling verified.');

    // ------------------------------------------------------------------
    // 6, 7, 8, 9 & method/currency guards + zero corruption on failed attempts
    // ------------------------------------------------------------------
    console.log('6-9. Testing invalid inputs (zero, negative, >2 decimals, method/currency, low cashReceived) ...');
    const invalidPayloads: Array<{ label: string; body: Record<string, unknown> }> = [
      { label: 'zero amount', body: { amount: 0, cashReceived: 10 } },
      { label: 'zero string amount', body: { amount: '0.00', cashReceived: '10.00' } },
      { label: 'negative amount', body: { amount: -5, cashReceived: 10 } },
      { label: 'negative cashReceived', body: { amount: 5, cashReceived: -5 } },
      { label: '3 decimals amount', body: { amount: '10.123', cashReceived: '10.13' } },
      { label: '3 decimals number', body: { amount: 10.999, cashReceived: 11 } },
      { label: 'non-numeric amount', body: { amount: 'abc', cashReceived: '20.00' } },
      { label: 'cashReceived below amount', body: { amount: '10.00', cashReceived: '9.99' } },
      { label: 'KHR currency blocked', body: { amount: 10, cashReceived: 10, currency: 'KHR' } },
      { label: 'CARD method blocked', body: { amount: 10, cashReceived: 10, method: 'CREDIT_CARD' } },
      { label: 'KHQR method blocked', body: { amount: 10, cashReceived: 10, method: 'KHQR' } },
    ];

    for (const tc of invalidPayloads) {
      const res = await request(app)
        .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send(tc.body);
      assert.strictEqual(res.status, 400, `Expected 400 for ${tc.label}, got ${res.status}`);
    }

    // Also reject amount exceeding remaining balance ($18.41 > $18.40) -> 409
    const overpayEarlyRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '18.41', cashReceived: '20.00' });
    assert.strictEqual(overpayEarlyRes.status, 409);

    // Assert zero corruption on Transaction, Payment, Order, TableSession, Table after failed attempts
    assert.strictEqual(await prisma.payment.count({ where: { transactionId: dineTx.id } }), 0);
    const dineTxCheck = await prisma.transaction.findUniqueOrThrow({ where: { id: dineTx.id } });
    assert.strictEqual(dineTxCheck.status, 'ACTIVE');
    assert.strictEqual(dineTxCheck.paymentStatus, 'UNPAID');
    assert.strictEqual(dineTxCheck.amountPaid.toFixed(2), '0.00');
    console.log('✓ 6-9. Invalid inputs & overpayment rejected with zero entity corruption.');

    // ------------------------------------------------------------------
    // 4, 14, 15, 18, 19. Exact USD cash payment + idempotency + AuditLog + no finalization
    // ------------------------------------------------------------------
    console.log('4, 14, 15, 18. Testing exact USD cash payment, idempotency & AuditLog ...');
    const exactIdemKey = `idem-cash-exact-${runId}`;
    const exactPayRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        amount: '18.40',
        cashReceived: '18.40',
        idempotencyKey: exactIdemKey,
        // Tampered totals intentionally sent -> must be ignored
        grossAmount: 0.01,
        changeGiven: 99.0,
      });
    assert.strictEqual(exactPayRes.status, 201);
    assert.strictEqual(exactPayRes.body.data.idempotentReplay, false);
    const pExact = exactPayRes.body.data.payment;
    assert.strictEqual(pExact.method, 'CASH');
    assert.strictEqual(pExact.status, 'SUCCESS');
    assert.strictEqual(pExact.currency, 'USD');
    assert.strictEqual(pExact.tenderCurrency, 'USD');
    assert.strictEqual(pExact.amount, '18.40');
    assert.strictEqual(pExact.tenderAmount, '18.40');
    assert.strictEqual(pExact.exchangeRate, '1.0000');
    assert.strictEqual(pExact.cashReceived, '18.40');
    assert.strictEqual(pExact.changeGiven, '0.00');
    assert.strictEqual(pExact.roundingAdjustment, '0.00');
    assert.strictEqual(pExact.cashierId, userAlphaStaff.id);
    assert.ok(pExact.paidAt);

    const txAfterExact = exactPayRes.body.data.transaction;
    assert.strictEqual(txAfterExact.amountPaid, '18.40');
    assert.strictEqual(txAfterExact.remainingBalance, '0.00');
    assert.strictEqual(txAfterExact.paymentStatus, 'PAID');
    assert.strictEqual(txAfterExact.status, 'COMPLETED');
    assert.strictEqual(txAfterExact.paymentSummary, 'Cash ($18.40)');

    // Strict scope check: Order, TableSession, and Table remain untouched (no order completion or table release)
    const ordStillPending = await prisma.order.findUniqueOrThrow({ where: { id: dineOrder.id } });
    assert.strictEqual(ordStillPending.status, 'PENDING');
    assert.strictEqual(ordStillPending.paymentStatus, 'UNPAID');
    const sessStillActive = await prisma.tableSession.findUniqueOrThrow({
      where: { id: dineOrder.sessionId },
    });
    assert.strictEqual(sessStillActive.status, 'ACTIVE');
    const tableStillOccupied = await prisma.table.findUniqueOrThrow({ where: { id: table1.id } });
    assert.strictEqual(tableStillOccupied.status, 'OCCUPIED');

    // AuditLog verification
    const cashAuditLogs = await prisma.auditLog.findMany({
      where: {
        restaurantId: restaurantAlpha.id,
        action: 'CASH_PAYMENT_COLLECTED',
        entityId: pExact.id,
      },
    });
    assert.strictEqual(cashAuditLogs.length, 1);

    // 14. Same idempotencyKey + same details -> 200 idempotentReplay, zero duplicate payment or AuditLog
    const replayRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        amount: 18.4,
        cashReceived: 18.4,
        idempotencyKey: exactIdemKey,
      });
    assert.strictEqual(replayRes.status, 200);
    assert.strictEqual(replayRes.body.data.idempotentReplay, true);
    assert.strictEqual(replayRes.body.data.payment.id, pExact.id);
    assert.strictEqual(await prisma.payment.count({ where: { transactionId: dineTx.id } }), 1);
    assert.strictEqual(
      await prisma.auditLog.count({
        where: { restaurantId: restaurantAlpha.id, action: 'CASH_PAYMENT_COLLECTED', entityId: pExact.id },
      }),
      1
    );

    // 15. Same idempotencyKey + different cashReceived -> 409 Conflict
    const mismatchCashRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        amount: '18.40',
        cashReceived: '20.00',
        idempotencyKey: exactIdemKey,
      });
    assert.strictEqual(mismatchCashRes.status, 409);

    // 15b. Same idempotencyKey + different amount -> 409 Conflict
    const mismatchAmtRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        amount: '10.00',
        cashReceived: '18.40',
        idempotencyKey: exactIdemKey,
      });
    assert.strictEqual(mismatchAmtRes.status, 409);

    // 12. Reject new payment on COMPLETED transaction (with fresh idempotencyKey) -> 409
    const payCompletedRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        amount: '1.00',
        cashReceived: '1.00',
        idempotencyKey: `idem-after-done-${runId}`,
      });
    assert.strictEqual(payCompletedRes.status, 409);
    console.log('✓ 4, 12, 14, 15, 18. Exact payment, replay, mismatch conflict, COMPLETED rejection & AuditLog verified.');

    // ------------------------------------------------------------------
    // 5, 10, 19. Partial payment + payment with change + totals consistency
    // ------------------------------------------------------------------
    console.log('5, 10, 19. Testing partial payment, payment with change, and ledger totals ...');
    const taOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [
          { productId: prodAmok.id, quantity: 1 }, // 8.00
          { productId: prodLatte.id, quantity: 1 }, // 4.00 -> 12.00 + 1.20 + 0.60 = 13.80
        ],
      });
    const taCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: taOrdRes.body.data.order.id });
    const taTx = taCoRes.body.data.transaction;
    assert.strictEqual(taTx.grossAmount, '13.80');

    // Partial payment 1: $5.00 with $10.00 cashReceived -> $5.00 change
    const part1Res = await request(app)
      .post(`/api/pos/checkout/${taTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '5.00', cashReceived: '10.00', idempotencyKey: `idem-p1-${runId}` });
    assert.strictEqual(part1Res.status, 201);
    assert.strictEqual(part1Res.body.data.payment.changeGiven, '5.00');
    assert.strictEqual(part1Res.body.data.transaction.amountPaid, '5.00');
    assert.strictEqual(part1Res.body.data.transaction.remainingBalance, '8.80');
    assert.strictEqual(part1Res.body.data.transaction.paymentStatus, 'PARTIALLY_PAID');
    assert.strictEqual(part1Res.body.data.transaction.status, 'ACTIVE');
    assert.strictEqual(part1Res.body.data.transaction.isSplitPayment, false);

    // 10. Attempt payment exceeding remaining ($8.81 > $8.80) -> 409
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${taTx.id}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ amount: '8.81', cashReceived: '10.00' })
      ).status,
      409
    );

    // Partial payment 2: $8.80 with $20.00 cashReceived -> $11.20 change -> settles $13.80
    const part2Res = await request(app)
      .post(`/api/pos/checkout/${taTx.id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '8.80', cashReceived: '20.00', idempotencyKey: `idem-p2-${runId}` });
    assert.strictEqual(part2Res.status, 201);
    assert.strictEqual(part2Res.body.data.payment.changeGiven, '11.20');
    assert.strictEqual(part2Res.body.data.transaction.amountPaid, '13.80');
    assert.strictEqual(part2Res.body.data.transaction.remainingBalance, '0.00');
    assert.strictEqual(part2Res.body.data.transaction.paymentStatus, 'PAID');
    assert.strictEqual(part2Res.body.data.transaction.status, 'COMPLETED');
    assert.strictEqual(part2Res.body.data.transaction.isSplitPayment, true);
    assert.strictEqual(part2Res.body.data.transaction.paymentSummary, 'Cash ($5.00), Cash ($8.80)');

    // Verify ledger sum equals transaction amountPaid
    const taPayments = await prisma.payment.findMany({
      where: { transactionId: taTx.id, status: 'SUCCESS' },
    });
    assert.strictEqual(taPayments.length, 2);
    const ledgerSum = taPayments.reduce((s, p) => s + Number(p.amount.toString()), 0);
    assert.strictEqual(ledgerSum.toFixed(2), '13.80');
    console.log('✓ 5, 10, 19. Change calculation, partial overpayment check & ledger consistency verified.');

    // ------------------------------------------------------------------
    // 11. Reject CANCELLED transaction
    // ------------------------------------------------------------------
    console.log('11. Testing rejection on CANCELLED transaction ...');
    const canOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DELIVERY',
        items: [{ productId: prodLatte.id, quantity: 1 }],
      });
    const canCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: canOrdRes.body.data.order.id });
    const cancelledTxId = canCoRes.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${cancelledTxId}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ reason: 'Test cancel' });

    const payCancelledRes = await request(app)
      .post(`/api/pos/checkout/${cancelledTxId}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '4.60', cashReceived: '5.00' });
    assert.strictEqual(payCancelledRes.status, 409);
    assert.strictEqual(await prisma.payment.count({ where: { transactionId: cancelledTxId } }), 0);
    console.log('✓ 11. CANCELLED transaction payment rejected.');

    // ------------------------------------------------------------------
    // 16. Concurrent cash payments cannot overpay
    // ------------------------------------------------------------------
    console.log('16. Testing concurrent cash payments cannot overpay ...');
    const concOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table2.id,
        items: [{ productId: prodAmok.id, quantity: 2 }], // $18.40 gross
      });
    const concCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: concOrdRes.body.data.order.sessionId });
    const concTxId = concCoRes.body.data.transaction.id;

    // Two concurrent $12.00 cash payments against an $18.40 bill: only 1 may succeed!
    const [racePayA, racePayB] = await Promise.all([
      request(app)
        .post(`/api/pos/checkout/${concTxId}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ amount: '12.00', cashReceived: '20.00', idempotencyKey: `idem-race-a-${runId}` }),
      request(app)
        .post(`/api/pos/checkout/${concTxId}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ amount: '12.00', cashReceived: '20.00', idempotencyKey: `idem-race-b-${runId}` }),
    ]);
    const raceStatuses = [racePayA.status, racePayB.status].sort((a, b) => a - b);
    assert.deepStrictEqual(raceStatuses, [201, 409]);

    const txAfterRace = await prisma.transaction.findUniqueOrThrow({ where: { id: concTxId } });
    assert.strictEqual(txAfterRace.amountPaid.toFixed(2), '12.00');
    assert.strictEqual(txAfterRace.paymentStatus, 'PARTIALLY_PAID');
    assert.strictEqual(await prisma.payment.count({ where: { transactionId: concTxId } }), 1);

    // Also test concurrent identical idempotencyKey: zero duplicates!
    const sharedRaceKey = `idem-race-shared-${runId}`;
    const [sameKeyA, sameKeyB] = await Promise.all([
      request(app)
        .post(`/api/pos/checkout/${concTxId}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ amount: '6.40', cashReceived: '10.00', idempotencyKey: sharedRaceKey }),
      request(app)
        .post(`/api/pos/checkout/${concTxId}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ amount: '6.40', cashReceived: '10.00', idempotencyKey: sharedRaceKey }),
    ]);
    assert.deepStrictEqual([sameKeyA.status, sameKeyB.status].sort((a, b) => a - b), [200, 201]);
    assert.strictEqual(sameKeyA.body.data.payment.id, sameKeyB.body.data.payment.id);
    assert.strictEqual(await prisma.payment.count({ where: { transactionId: concTxId } }), 2);
    assert.strictEqual(
      (await prisma.transaction.findUniqueOrThrow({ where: { id: concTxId } })).amountPaid.toFixed(2),
      '18.40'
    );
    console.log('✓ 16. Concurrent cash payment race & duplicate-key serialization verified.');

    // ------------------------------------------------------------------
    // 17. Concurrent payment vs cancellation race safety
    // ------------------------------------------------------------------
    console.log('17. Testing concurrent payment vs cancellation race safety ...');
    const pcOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table3.id,
        items: [{ productId: prodAmok.id, quantity: 1 }], // $9.20 gross
      });
    const pcCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: pcOrdRes.body.data.order.sessionId });
    const pcTxId = pcCoRes.body.data.transaction.id;

    const [payAttempt, cancelAttempt] = await Promise.all([
      request(app)
        .post(`/api/pos/checkout/${pcTxId}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ amount: '9.20', cashReceived: '10.00', idempotencyKey: `idem-pc-${runId}` }),
      request(app)
        .post(`/api/pos/checkout/${pcTxId}/cancel`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ reason: 'Concurrent cancel race' }),
    ]);

    const finalPcTx = await prisma.transaction.findUniqueOrThrow({ where: { id: pcTxId } });
    const finalPcPayments = await prisma.payment.count({
      where: { transactionId: pcTxId, status: 'SUCCESS' },
    });

    if (payAttempt.status === 201) {
      assert.strictEqual(cancelAttempt.status, 409);
      assert.strictEqual(finalPcTx.status, 'COMPLETED');
      assert.strictEqual(finalPcTx.amountPaid.toFixed(2), '9.20');
      assert.strictEqual(finalPcPayments, 1);
    } else {
      assert.strictEqual(payAttempt.status, 409);
      assert.strictEqual(cancelAttempt.status, 200);
      assert.strictEqual(finalPcTx.status, 'CANCELLED');
      assert.strictEqual(finalPcTx.amountPaid.toFixed(2), '0.00');
      assert.strictEqual(finalPcPayments, 0);
    }
    console.log('✓ 17. Concurrent payment vs cancellation race serialized safely.');

    // ------------------------------------------------------------------
    // 20. Database rollback on failure (SP + AuditLog atomicity)
    // ------------------------------------------------------------------
    console.log('20. Testing database transaction rollback on failure ...');
    const rbOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodLatte.id, quantity: 1 }], // $4.60 gross
      });
    const rbCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: rbOrdRes.body.data.order.id });
    const rbTxId = rbCoRes.body.data.transaction.id;

    await assert.rejects(async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT public.sp_collect_payment(
            ${restaurantAlpha.id}::uuid,
            ${rbTxId}::uuid,
            4.60::numeric(10, 2),
            4.60::numeric(14, 2),
            'USD'::varchar,
            'USD'::varchar,
            1.0000::numeric(12, 4),
            0.00::numeric(10, 2),
            5.00::numeric(14, 2),
            0.40::numeric(14, 2),
            'CASH'::"PaymentMethod",
            ${`idem-rb-${runId}`}::varchar,
            ${userAlphaStaff.id}::uuid,
            NULL::varchar
          ) AS result
        `;
        throw new Error('Simulated failure after sp_collect_payment');
      });
    }, /Simulated failure after sp_collect_payment/);

    const rbTxAfter = await prisma.transaction.findUniqueOrThrow({ where: { id: rbTxId } });
    assert.strictEqual(rbTxAfter.status, 'ACTIVE');
    assert.strictEqual(rbTxAfter.amountPaid.toFixed(2), '0.00');
    assert.strictEqual(rbTxAfter.paymentStatus, 'UNPAID');
    assert.strictEqual(await prisma.payment.count({ where: { transactionId: rbTxId } }), 0);
    console.log('✓ 20. Database rollback atomicity verified.');

    console.log('\n====================================================================');
    console.log('✔ ALL 20 STEP 5B-3 USD CASH PAYMENT TEST CASES PASSED!');
    console.log('====================================================================');
  } finally {
    console.log('\n[CLEANUP] Removing isolated USD cash payment test fixtures...');
    if (restaurantAlpha?.id) await cleanupRestaurant(restaurantAlpha.id);
    if (restaurantBeta?.id) await cleanupRestaurant(restaurantBeta.id);
    await prisma.$disconnect();
    console.log('✔ Cleanup completed safely.');
  }
}

runPosCashPaymentTests().catch((err) => {
  console.error('\n❌ USD CASH PAYMENT API TEST SUITE FAILED:', err);
  process.exit(1);
});
