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

async function runPosCheckoutCancelTests() {
  console.log('====================================================================');
  console.log('STEP 5B-2: CANCEL / REOPEN UNPAID CHECKOUT API TEST SUITE');
  console.log('====================================================================\n');

  const app = createApp();
  const runId = Date.now();

  let restaurantAlpha: any = null;
  let restaurantBeta: any = null;

  try {
    console.log('[SETUP] Provisioning isolated multi-tenant fixtures...');

    restaurantAlpha = await prisma.restaurant.create({
      data: {
        name: `Alpha CancelCO ${runId}`,
        slug: `alpha-cancel-co-${runId}`,
        primaryCurrency: 'USD',
        taxRate: '10.00',
        serviceChargeRate: '5.00',
        isActive: true,
      },
    });

    restaurantBeta = await prisma.restaurant.create({
      data: {
        name: `Beta CancelCO ${runId}`,
        slug: `beta-cancel-co-${runId}`,
        primaryCurrency: 'USD',
        taxRate: '0.00',
        serviceChargeRate: '0.00',
        isActive: true,
      },
    });

    const permissionCodes = [
      'pos.use',
      'orders.create',
      'orders.update',
      'orders.view',
      'orders.cancel',
    ];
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
          create: ['pos.use', 'orders.create', 'orders.update', 'orders.view'].map((code) => ({
            permissionId: permByCode.get(code)!,
          })),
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
          create: ['pos.use', 'orders.create', 'orders.update', 'orders.view'].map((code) => ({
            permissionId: permByCode.get(code)!,
          })),
        },
      },
    });

    const [{ dummyHash }] = await prisma.$queryRaw<Array<{ dummyHash: string }>>`
      SELECT public.crypt('TestCancelCO123!', public.gen_salt('bf', 10)) AS "dummyHash"
    `;

    const userAlphaStaff = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaStaff.id,
        name: 'Alpha Staff',
        email: `alpha-cco-staff-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaPosOnly = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaPosOnly.id,
        name: 'Alpha PosOnly',
        email: `alpha-cco-posonly-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaNoPos = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaNoPos.id,
        name: 'Alpha NoPos',
        email: `alpha-cco-nopos-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userBetaStaff = await prisma.user.create({
      data: {
        restaurantId: restaurantBeta.id,
        roleId: roleBetaStaff.id,
        name: 'Beta Staff',
        email: `beta-cco-staff-${runId}@test.local`,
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
        qrCodeKey: `cco-t1-${runId}`,
      },
    });
    const table2 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't2',
        name: 'Table 02',
        qrCodeKey: `cco-t2-${runId}`,
      },
    });

    const fakeUuid = '00000000-0000-4000-8000-000000000099';

    // ------------------------------------------------------------------
    // 1. Unauthenticated request -> 401
    // ------------------------------------------------------------------
    console.log('1. Testing unauthenticated request returns 401 ...');
    assert.strictEqual(
      (await request(app).post(`/api/pos/checkout/${fakeUuid}/cancel`).send({})).status,
      401
    );
    console.log('✓ 1. Unauthenticated request returned 401.');

    // ------------------------------------------------------------------
    // 2. Permission denied -> 403
    // ------------------------------------------------------------------
    console.log('2. Testing missing permissions return 403 ...');
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaNoPos}`)
          .send({})
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaPosOnly}`)
          .send({})
      ).status,
      403
    );
    console.log('✓ 2. Missing permissions returned 403.');

    // ------------------------------------------------------------------
    // 3. Create DINE_IN order & checkout -> Verify frozen -> Cancel -> Reopen & edit -> Re-checkout
    // ------------------------------------------------------------------
    console.log('3. Testing DINE_IN unpaid checkout cancellation and order reopening ...');
    const dineOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table1.id,
        items: [{ productId: prodAmok.id, quantity: 2 }], // $16.00 subtotal, $18.40 total
      });
    assert.strictEqual(dineOrdRes.status, 201);
    const dineOrder = dineOrdRes.body.data.order;

    const dineCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: dineOrder.sessionId });
    assert.strictEqual(dineCoRes.status, 201);
    const dineTx = dineCoRes.body.data.transaction;

    // Tenant isolation: Beta cannot cancel Alpha transaction; body restaurantId mismatch -> 403
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ restaurantId: restaurantBeta.id })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/cancel`)
          .set('Authorization', `Bearer ${tokenBetaStaff}`)
          .send({ reason: 'Cross tenant attack' })
      ).status,
      404
    );

    // Order is frozen while transaction is ACTIVE
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/orders/${dineOrder.id}/items`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ productId: prodLatte.id, quantity: 1 })
      ).status,
      409
    );

    // Insert a FAILED payment attempt on dineTx to verify financial history is preserved on cancel
    await prisma.payment.create({
      data: {
        restaurantId: restaurantAlpha.id,
        transactionId: dineTx.id,
        processedById: userAlphaStaff.id,
        method: 'CREDIT_CARD',
        status: 'FAILED',
        currency: 'USD',
        amount: '18.40',
        tenderCurrency: 'USD',
        tenderAmount: '18.40',
        failureReason: 'Card declined',
      },
    });

    // Cancel unpaid ACTIVE transaction
    const cancelRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ reason: 'Guest wants another latte', idempotencyKey: `idem-cancel-1-${runId}` });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.body.data.alreadyCancelled, false);
    assert.strictEqual(cancelRes.body.data.idempotentReplay, false);
    assert.strictEqual(cancelRes.body.data.transaction.status, 'CANCELLED');
    assert.strictEqual(cancelRes.body.data.transaction.amountPaid, '0.00');
    assert.strictEqual(cancelRes.body.data.transaction.grossAmount, '18.40');

    // Financial history preserved (Transaction + FAILED Payment remain in PostgreSQL)
    assert.strictEqual(
      await prisma.transaction.count({ where: { id: dineTx.id, status: 'CANCELLED' } }),
      1
    );
    assert.strictEqual(
      await prisma.payment.count({ where: { transactionId: dineTx.id, status: 'FAILED' } }),
      1
    );

    // Session & Table were NOT closed/released, and Order totals were untouched
    const sessionCheck = await prisma.tableSession.findUniqueOrThrow({
      where: { id: dineOrder.sessionId },
    });
    assert.strictEqual(sessionCheck.status, 'ACTIVE');
    const table1Check = await prisma.table.findUniqueOrThrow({ where: { id: table1.id } });
    assert.strictEqual(table1Check.status, 'OCCUPIED');
    const orderCheck = await prisma.order.findUniqueOrThrow({ where: { id: dineOrder.id } });
    assert.strictEqual(orderCheck.total.toFixed(2), '18.40');

    // Order is now editable again!
    const editAfterCancelRes = await request(app)
      .post(`/api/pos/orders/${dineOrder.id}/items`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ productId: prodLatte.id, quantity: 1 });
    assert.strictEqual(editAfterCancelRes.status, 201);
    assert.strictEqual(editAfterCancelRes.body.data.order.subtotal, '20.00');
    // 20.00 + 2.00 tax + 1.00 svc = 23.00
    assert.strictEqual(editAfterCancelRes.body.data.order.total, '23.00');

    // Re-checkout succeeds with updated amount ($23.00)
    const reCheckoutRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: dineOrder.sessionId });
    assert.strictEqual(reCheckoutRes.status, 201);
    assert.strictEqual(reCheckoutRes.body.data.transaction.grossAmount, '23.00');
    assert.strictEqual(reCheckoutRes.body.data.transaction.itemSummary, '2x Fish Amok, 1x Iced Latte');
    console.log('✓ 3. Unpaid checkout cancelled, history preserved, order edited & re-checked out.');

    // ------------------------------------------------------------------
    // 4. Already CANCELLED transaction handling & idempotency
    // ------------------------------------------------------------------
    console.log('4. Testing already CANCELLED transaction and idempotent replay ...');
    const replaySameKey = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ idempotencyKey: `idem-cancel-1-${runId}` });
    assert.strictEqual(replaySameKey.status, 200);
    assert.strictEqual(replaySameKey.body.data.alreadyCancelled, true);
    assert.strictEqual(replaySameKey.body.data.idempotentReplay, true);

    const repeatNoKey = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(repeatNoKey.status, 200);
    assert.strictEqual(repeatNoKey.body.data.alreadyCancelled, true);
    assert.strictEqual(repeatNoKey.body.data.transaction.status, 'CANCELLED');
    console.log('✓ 4. Already CANCELLED transaction returned safe clear response.');

    // ------------------------------------------------------------------
    // 5. Reject cancellation when amountPaid > 0, writeOffAmount > 0, SUCCESS payment, or COMPLETED
    // ------------------------------------------------------------------
    console.log('5. Testing rejection for paid, partially paid, write-off, and COMPLETED transactions ...');
    const taOrd1Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodAmok.id, quantity: 2 }], // subtotal 16.00, gross 18.40
      });
    const taCo1Res = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: taOrd1Res.body.data.order.id });
    const txPaidPartial = taCo1Res.body.data.transaction;

    // 5a. amountPaid > 0 (PARTIALLY_PAID ACTIVE) -> 409 and untouched
    await prisma.transaction.update({
      where: { id: txPaidPartial.id },
      data: { amountPaid: '5.00', paymentStatus: 'PARTIALLY_PAID' },
    });
    const cancelPartialRes = await request(app)
      .post(`/api/pos/checkout/${txPaidPartial.id}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ idempotencyKey: `idem-should-rollback-${runId}` });
    assert.strictEqual(cancelPartialRes.status, 409);
    assert.strictEqual(
      (await prisma.transaction.findUniqueOrThrow({ where: { id: txPaidPartial.id } })).status,
      'ACTIVE'
    );
    // Ensure failed cancel did not persist the idempotency key in audit_logs
    const failedAuditCount = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS count FROM public."audit_logs"
      WHERE "restaurantId" = ${restaurantAlpha.id}::uuid
        AND action = 'CHECKOUT_TRANSACTION_CANCELLED'
        AND details->>'idempotencyKey' = ${`idem-should-rollback-${runId}`}
    `;
    assert.strictEqual(Number(failedAuditCount[0].count), 0);

    // 5b. SUCCESS payment exists (even if transaction row was modified directly) -> 409
    await prisma.transaction.update({
      where: { id: txPaidPartial.id },
      data: { amountPaid: '0.00', paymentStatus: 'UNPAID' },
    });
    await prisma.payment.create({
      data: {
        restaurantId: restaurantAlpha.id,
        transactionId: txPaidPartial.id,
        processedById: userAlphaStaff.id,
        method: 'CASH',
        status: 'SUCCESS',
        currency: 'USD',
        amount: '5.00',
        tenderCurrency: 'USD',
        tenderAmount: '5.00',
        cashReceived: '5.00',
        changeGiven: '0.00',
        paidAt: new Date(),
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${txPaidPartial.id}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );

    // 5c. COMPLETED transaction -> 409
    const taOrd2Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodLatte.id, quantity: 1 }],
      });
    const taCo2Res = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: taOrd2Res.body.data.order.id });
    const txCompleted = taCo2Res.body.data.transaction;
    await prisma.transaction.update({
      where: { id: txCompleted.id },
      data: {
        amountPaid: txCompleted.grossAmount,
        paymentStatus: 'PAID',
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${txCompleted.id}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );

    // 5d. writeOffAmount > 0 -> 409 (completed via full write-off)
    const taOrd3Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DELIVERY',
        items: [{ productId: prodLatte.id, quantity: 1 }],
      });
    const taCo3Res = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: taOrd3Res.body.data.order.id });
    const txWriteOff = taCo3Res.body.data.transaction;
    await prisma.transaction.update({
      where: { id: txWriteOff.id },
      data: {
        writeOffAmount: txWriteOff.grossAmount,
        paymentStatus: 'UNPAID',
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${txWriteOff.id}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );
    console.log('✓ 5. Rejections for paid, write-off, SUCCESS payment, and COMPLETED verified.');

    // ------------------------------------------------------------------
    // 6. Concurrent cancellation requests
    // ------------------------------------------------------------------
    console.log('6. Testing concurrent cancellation requests ...');
    const concOrderRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table2.id,
        items: [{ productId: prodAmok.id, quantity: 1 }],
      });
    const concCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: concOrderRes.body.data.order.sessionId });
    const concTxId = concCoRes.body.data.transaction.id;

    const [cancelA, cancelB] = await Promise.all([
      request(app)
        .post(`/api/pos/checkout/${concTxId}/cancel`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ reason: 'Race cancel A' }),
      request(app)
        .post(`/api/pos/checkout/${concTxId}/cancel`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ reason: 'Race cancel B' }),
    ]);

    assert.strictEqual(cancelA.status, 200);
    assert.strictEqual(cancelB.status, 200);
    assert.strictEqual(cancelA.body.data.transaction.status, 'CANCELLED');
    assert.strictEqual(cancelB.body.data.transaction.status, 'CANCELLED');
    const alreadyFlags = [cancelA.body.data.alreadyCancelled, cancelB.body.data.alreadyCancelled].sort();
    assert.deepStrictEqual(alreadyFlags, [false, true], 'Exactly one request performs cancellation');
    assert.strictEqual(
      await prisma.auditLog.count({
        where: {
          restaurantId: restaurantAlpha.id,
          entityId: concTxId,
          action: 'CHECKOUT_TRANSACTION_CANCELLED',
        },
      }),
      1,
      'Concurrent cancel must write only one cancellation audit log'
    );
    console.log('✓ 6. Concurrent cancellation requests serialized cleanly.');

    // ------------------------------------------------------------------
    // 7. Database rollback atomicity check
    // ------------------------------------------------------------------
    console.log('7. Testing database transaction rollback on failure ...');
    const rbOrderRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodAmok.id, quantity: 1 }],
      });
    const rbCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: rbOrderRes.body.data.order.id });
    const rbTxId = rbCoRes.body.data.transaction.id;

    // Force an unexpected error mid-transaction after updating transaction status and verify rollback
    await assert.rejects(async () => {
      await prisma.$transaction(async (tx) => {
        await tx.transaction.update({
          where: { id: rbTxId },
          data: { status: 'CANCELLED' },
        });
        throw new Error('Simulated mid-transaction failure');
      });
    }, /Simulated mid-transaction failure/);

    const txAfterRollback = await prisma.transaction.findUniqueOrThrow({ where: { id: rbTxId } });
    assert.strictEqual(txAfterRollback.status, 'ACTIVE');
    console.log('✓ 7. Database rollback atomicity verified.');

    console.log('\n====================================================================');
    console.log('✔ ALL 7 STEP 5B-2 CANCEL CHECKOUT TEST GROUPS PASSED!');
    console.log('====================================================================');
  } finally {
    console.log('\n[CLEANUP] Removing isolated cancel-checkout test fixtures...');
    if (restaurantAlpha?.id) await cleanupRestaurant(restaurantAlpha.id);
    if (restaurantBeta?.id) await cleanupRestaurant(restaurantBeta.id);
    await prisma.$disconnect();
    console.log('✔ Cleanup completed safely.');
  }
}

runPosCheckoutCancelTests().catch((err) => {
  console.error('\n❌ POS CHECKOUT CANCEL API TEST SUITE FAILED:', err);
  process.exit(1);
});
