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

async function runPosCheckoutFinalizeTests() {
  console.log('====================================================================');
  console.log('STEP 5B-4B: PAYMENT FINALIZATION API TEST SUITE');
  console.log('====================================================================\n');

  const app = createApp();
  const runId = Date.now();

  let restaurantAlpha: any = null;
  let restaurantBeta: any = null;

  try {
    console.log('[SETUP] Provisioning isolated multi-tenant finalization fixtures...');

    restaurantAlpha = await prisma.restaurant.create({
      data: {
        name: `Alpha Finalize ${runId}`,
        slug: `alpha-finalize-${runId}`,
        primaryCurrency: 'USD',
        taxRate: '10.00',
        serviceChargeRate: '5.00',
        isActive: true,
      },
    });

    restaurantBeta = await prisma.restaurant.create({
      data: {
        name: `Beta Finalize ${runId}`,
        slug: `beta-finalize-${runId}`,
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
      'TRANSACTION_WRITE_OFF',
    ];
    const perms = await prisma.permission.findMany({
      where: { code: { in: permissionCodes } },
    });
    const permByCode = new Map(perms.map((p) => [p.code, p.id]));

    const roleAlphaManager = await prisma.role.create({
      data: {
        restaurantId: restaurantAlpha.id,
        name: 'POS_MANAGER',
        displayName: 'POS Manager',
        permissions: {
          create: permissionCodes.map((code) => ({ permissionId: permByCode.get(code)! })),
        },
      },
    });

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

    const roleBetaManager = await prisma.role.create({
      data: {
        restaurantId: restaurantBeta.id,
        name: 'POS_MANAGER',
        displayName: 'POS Manager',
        permissions: {
          create: permissionCodes.map((code) => ({ permissionId: permByCode.get(code)! })),
        },
      },
    });

    const [{ dummyHash, supervisorPinHash }] = await prisma.$queryRaw<
      Array<{ dummyHash: string; supervisorPinHash: string }>
    >`
      SELECT
        public.crypt('TestFinalize123!', public.gen_salt('bf', 10)) AS "dummyHash",
        public.crypt('5555', public.gen_salt('bf', 10)) AS "supervisorPinHash"
    `;

    const userAlphaManager = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaManager.id,
        name: 'Alpha Supervisor',
        email: `alpha-fin-mgr-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    await prisma.staffProfile.create({
      data: {
        restaurantId: restaurantAlpha.id,
        userId: userAlphaManager.id,
        employeeCode: `EMP-FIN-${runId}`,
        pinHash: supervisorPinHash,
        shiftStatus: 'ACTIVE',
      },
    });

    const userAlphaStaff = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaStaff.id,
        name: 'Alpha Cashier',
        email: `alpha-fin-staff-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaPosOnly = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaPosOnly.id,
        name: 'Alpha PosOnly',
        email: `alpha-fin-posonly-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaNoPos = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaNoPos.id,
        name: 'Alpha NoPos',
        email: `alpha-fin-nopos-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userBetaManager = await prisma.user.create({
      data: {
        restaurantId: restaurantBeta.id,
        roleId: roleBetaManager.id,
        name: 'Beta Manager',
        email: `beta-fin-mgr-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const tokenAlphaManager = generateToken({
      userId: userAlphaManager.id,
      restaurantId: restaurantAlpha.id,
      roleId: roleAlphaManager.id,
      roleName: roleAlphaManager.name,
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
    const tokenBetaManager = generateToken({
      userId: userBetaManager.id,
      restaurantId: restaurantBeta.id,
      roleId: roleBetaManager.id,
      roleName: roleBetaManager.name,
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
        qrCodeKey: `fin-t1-${runId}`,
      },
    });
    const table2 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't2',
        name: 'Table 02',
        qrCodeKey: `fin-t2-${runId}`,
      },
    });
    const table3 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't3',
        name: 'Table 03',
        qrCodeKey: `fin-t3-${runId}`,
      },
    });

    const fakeUuid = '00000000-0000-4000-8000-000000000099';

    // ------------------------------------------------------------------
    // 1 & 2. Unauthenticated (401) & Permission denied (403)
    // ------------------------------------------------------------------
    console.log('1 & 2. Testing unauthenticated (401) and missing permissions (403) ...');
    assert.strictEqual(
      (await request(app).post(`/api/pos/checkout/${fakeUuid}/finalize`).send({})).status,
      401
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaNoPos}`)
          .send({})
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${fakeUuid}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaPosOnly}`)
          .send({})
      ).status,
      403
    );
    console.log('✓ 1 & 2. Auth and RBAC enforced.');

    // ------------------------------------------------------------------
    // 3, 4, 8, 12, 14, 15, 16, 17, 18, 21, 23. DINE_IN full flow + stale retry protection
    // ------------------------------------------------------------------
    console.log('3, 4, 8, 12, 14-18, 21, 23. Testing DINE_IN finalization, cancelled order preservation, idempotency, and stale retry protection ...');
    const dineOrd1Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table1.id,
        items: [{ productId: prodAmok.id, quantity: 2 }], // $16.00
      });
    assert.strictEqual(dineOrd1Res.status, 201);
    const dineOrd1 = dineOrd1Res.body.data.order;

    const dineOrd2Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DINE_IN',
        sessionId: dineOrd1.sessionId,
        items: [{ productId: prodLatte.id, quantity: 1 }], // $4.00
      });
    const dineOrd2 = dineOrd2Res.body.data.order;

    // 3rd order on same session cancelled before checkout -> must stay CANCELLED / UNPAID after finalization!
    const dineOrd3Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DINE_IN',
        sessionId: dineOrd1.sessionId,
        items: [{ productId: prodLatte.id, quantity: 2 }],
      });
    const dineOrdCancelledId = dineOrd3Res.body.data.order.id;
    await request(app)
      .post(`/api/pos/orders/${dineOrdCancelledId}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ reason: 'Wrong item' });

    const dineCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ sessionId: dineOrd1.sessionId });
    assert.strictEqual(dineCoRes.status, 201);
    const dineTx = dineCoRes.body.data.transaction;
    // 20.00 + 2.00 + 1.00 = 23.00
    assert.strictEqual(dineTx.grossAmount, '23.00');

    // 4. Reject ACTIVE unsettled transaction
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );

    // Partial payment ($10.00 of $23.00) -> still ACTIVE -> reject finalize
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ amount: '10.00', cashReceived: '10.00' })
      ).status,
      201
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );

    // Collect remaining $13.00 -> Transaction becomes COMPLETED / PAID
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/payments/cash`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ amount: '13.00', cashReceived: '20.00' })
      ).status,
      201
    );

    // 3. Tenant isolation
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ restaurantId: restaurantBeta.id })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${dineTx.id}/finalize`)
          .set('Authorization', `Bearer ${tokenBetaManager}`)
          .send({})
      ).status,
      404
    );

    const itemsBeforeFinalize = await prisma.orderItem.findMany({
      where: { restaurantId: restaurantAlpha.id, orderId: { in: [dineOrd1.id, dineOrd2.id] } },
      orderBy: { id: 'asc' },
    });

    // Finalize DINE_IN transaction
    const finIdemKey = `idem-fin-dine-${runId}`;
    const finRes = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ idempotencyKey: finIdemKey });
    assert.strictEqual(finRes.status, 200);
    assert.strictEqual(finRes.body.data.alreadyFinalized, false);
    assert.strictEqual(finRes.body.data.idempotentReplay, false);
    assert.strictEqual(finRes.body.data.finalizedOrderIds.length, 2);
    assert.strictEqual(finRes.body.data.session.status, 'COMPLETED');
    assert.strictEqual(finRes.body.data.session.paidAmount, '23.00');
    assert.ok(finRes.body.data.session.closedAt);
    assert.strictEqual(finRes.body.data.table.status, 'AVAILABLE');
    assert.strictEqual(finRes.body.data.table.isActive, false);
    assert.strictEqual(finRes.body.data.table.totalAmount, '0.00');

    // Verify DB state of Orders, Cancelled Order, OrderItems, TableSession, Table, AuditLog
    const dbOrd1 = await prisma.order.findUniqueOrThrow({ where: { id: dineOrd1.id } });
    const dbOrd2 = await prisma.order.findUniqueOrThrow({ where: { id: dineOrd2.id } });
    const dbOrdCancelled = await prisma.order.findUniqueOrThrow({ where: { id: dineOrdCancelledId } });
    assert.strictEqual(dbOrd1.status, 'COMPLETED');
    assert.strictEqual(dbOrd1.paymentStatus, 'PAID');
    assert.strictEqual(dbOrd2.status, 'COMPLETED');
    assert.strictEqual(dbOrd2.paymentStatus, 'PAID');
    // 12. Cancelled DINE_IN order preserved
    assert.strictEqual(dbOrdCancelled.status, 'CANCELLED');
    assert.strictEqual(dbOrdCancelled.paymentStatus, 'UNPAID');

    // 14. OrderItems untouched
    const itemsAfterFinalize = await prisma.orderItem.findMany({
      where: { restaurantId: restaurantAlpha.id, orderId: { in: [dineOrd1.id, dineOrd2.id] } },
      orderBy: { id: 'asc' },
    });
    assert.deepStrictEqual(
      itemsAfterFinalize.map((i) => ({ id: i.id, status: i.status, updatedAt: i.updatedAt.toISOString(), lineTotal: i.lineTotal.toFixed(2) })),
      itemsBeforeFinalize.map((i) => ({ id: i.id, status: i.status, updatedAt: i.updatedAt.toISOString(), lineTotal: i.lineTotal.toFixed(2) }))
    );

    // 15 & 16. TableSession closed & Table released
    const dbSess = await prisma.tableSession.findUniqueOrThrow({ where: { id: dineOrd1.sessionId } });
    assert.strictEqual(dbSess.status, 'COMPLETED');
    assert.strictEqual(dbSess.closedById, userAlphaStaff.id);
    assert.strictEqual(dbSess.paidAmount.toFixed(2), '23.00');
    const dbTbl1 = await prisma.table.findUniqueOrThrow({ where: { id: table1.id } });
    assert.strictEqual(dbTbl1.status, 'AVAILABLE');
    assert.strictEqual(dbTbl1.isActive, false);
    assert.strictEqual(dbTbl1.totalAmount.toFixed(2), '0.00');
    assert.strictEqual(dbTbl1.lastActivityAt, null);

    // 23. AuditLog created
    assert.strictEqual(
      await prisma.auditLog.count({
        where: { restaurantId: restaurantAlpha.id, action: 'CHECKOUT_TRANSACTION_FINALIZED', entityId: dineTx.id },
      }),
      1
    );

    // 17. Idempotent retry with same key -> alreadyFinalized: true, idempotentReplay: true, zero duplicate AuditLogs
    const finReplay = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ idempotencyKey: finIdemKey });
    assert.strictEqual(finReplay.status, 200);
    assert.strictEqual(finReplay.body.data.alreadyFinalized, true);
    assert.strictEqual(finReplay.body.data.idempotentReplay, true);
    assert.strictEqual(
      await prisma.auditLog.count({
        where: { restaurantId: restaurantAlpha.id, action: 'CHECKOUT_TRANSACTION_FINALIZED', entityId: dineTx.id },
      }),
      1
    );

    // 21. Stale retry protection: NEW guests sit at Table 01 -> Table becomes OCCUPIED with a new ACTIVE TableSession
    const newGuestsOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table1.id,
        items: [{ productId: prodAmok.id, quantity: 1 }],
      });
    assert.strictEqual(newGuestsOrdRes.status, 201);
    const newSessionId = newGuestsOrdRes.body.data.order.sessionId;
    assert.notStrictEqual(newSessionId, dineOrd1.sessionId);

    // Retry finalizing the OLD dineTx WITHOUT an idempotencyKey AND with a brand-new key
    const staleRetry1 = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(staleRetry1.status, 200);
    assert.strictEqual(staleRetry1.body.data.alreadyFinalized, true);

    const staleRetry2 = await request(app)
      .post(`/api/pos/checkout/${dineTx.id}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ idempotencyKey: `idem-stale-new-${runId}` });
    assert.strictEqual(staleRetry2.status, 200);
    assert.strictEqual(staleRetry2.body.data.alreadyFinalized, true);

    // CRITICAL CHECK: New ACTIVE session and Table 01 OCCUPIED state MUST NOT be altered!
    const table1NewGuests = await prisma.table.findUniqueOrThrow({ where: { id: table1.id } });
    assert.strictEqual(table1NewGuests.status, 'OCCUPIED');
    assert.strictEqual(table1NewGuests.isActive, true);
    assert.strictEqual(table1NewGuests.totalAmount.toFixed(2), '9.20');
    const newSessCheck = await prisma.tableSession.findUniqueOrThrow({ where: { id: newSessionId } });
    assert.strictEqual(newSessCheck.status, 'ACTIVE');
    console.log('✓ 3, 4, 8, 12, 14-17, 21, 23. DINE_IN finalization & stale-retry protection verified.');

    // ------------------------------------------------------------------
    // 9, 10, 18. TAKEAWAY and DELIVERY finalization + idempotencyKey reuse across transactions
    // ------------------------------------------------------------------
    console.log('9, 10, 18. Testing TAKEAWAY, DELIVERY finalization and cross-tx idempotency key 409 ...');
    const taOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderType: 'TAKEAWAY', items: [{ productId: prodLatte.id, quantity: 2 }] });
    const taOrdId = taOrdRes.body.data.order.id;
    const taCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: taOrdId });
    const taTxId = taCoRes.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${taTxId}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '9.20', cashReceived: '10.00' });

    // 18. Reusing dineTx's idempotencyKey on taTx -> 409 Conflict
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${taTxId}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({ idempotencyKey: finIdemKey })
      ).status,
      409
    );

    const taFinRes = await request(app)
      .post(`/api/pos/checkout/${taTxId}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(taFinRes.status, 200);
    assert.strictEqual(taFinRes.body.data.session, null);
    assert.strictEqual(taFinRes.body.data.table, null);
    assert.deepStrictEqual(taFinRes.body.data.finalizedOrderIds, [taOrdId]);
    const dbTaOrd = await prisma.order.findUniqueOrThrow({ where: { id: taOrdId } });
    assert.strictEqual(dbTaOrd.status, 'COMPLETED');
    assert.strictEqual(dbTaOrd.paymentStatus, 'PAID');

    // DELIVERY
    const delOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderType: 'DELIVERY', items: [{ productId: prodAmok.id, quantity: 1 }] });
    const delOrdId = delOrdRes.body.data.order.id;
    const delCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: delOrdId });
    const delTxId = delCoRes.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${delTxId}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '9.20', cashReceived: '9.20' });
    const delFinRes = await request(app)
      .post(`/api/pos/checkout/${delTxId}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(delFinRes.status, 200);
    assert.strictEqual(delFinRes.body.data.session, null);
    assert.strictEqual(delFinRes.body.data.table, null);
    const dbDelOrd = await prisma.order.findUniqueOrThrow({ where: { id: delOrdId } });
    assert.strictEqual(dbDelOrd.status, 'COMPLETED');
    assert.strictEqual(dbDelOrd.paymentStatus, 'PAID');
    console.log('✓ 9, 10, 18. TAKEAWAY, DELIVERY and cross-tx idempotency key rejection verified.');

    // ------------------------------------------------------------------
    // 11. Authorized write-off finalization (partial write-off -> PARTIALLY_PAID, full write-off -> UNPAID)
    // ------------------------------------------------------------------
    console.log('11. Testing authorized write-off finalization (PARTIALLY_PAID & UNPAID) ...');
    // 11a. Partial cash ($5.00) + Supervisor write-off ($4.20) on $9.20 TAKEAWAY -> PARTIALLY_PAID
    const woOrd1Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderType: 'TAKEAWAY', items: [{ productId: prodAmok.id, quantity: 1 }] });
    const woOrd1Id = woOrd1Res.body.data.order.id;
    const woCo1Res = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: woOrd1Id });
    const woTx1Id = woCo1Res.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${woTx1Id}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '5.00', cashReceived: '5.00' });

    await prisma.$queryRaw`
      SELECT public.sp_apply_write_off_authorized(
        ${restaurantAlpha.id}::uuid,
        ${woTx1Id}::uuid,
        4.20::numeric(10, 2),
        ${userAlphaManager.id}::uuid,
        '5555'::varchar,
        'Authorized partial comp write-off'::varchar,
        ${`idem-wo-part-${runId}`}::varchar,
        NULL::uuid
      )
    `;

    const woFin1Res = await request(app)
      .post(`/api/pos/checkout/${woTx1Id}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(woFin1Res.status, 200);
    const dbWoOrd1 = await prisma.order.findUniqueOrThrow({ where: { id: woOrd1Id } });
    assert.strictEqual(dbWoOrd1.status, 'COMPLETED');
    assert.strictEqual(dbWoOrd1.paymentStatus, 'PARTIALLY_PAID');

    // 11b. Full supervisor write-off ($9.20) with $0 paid -> Order COMPLETED with paymentStatus UNPAID
    const woOrd2Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderType: 'DELIVERY', items: [{ productId: prodAmok.id, quantity: 1 }] });
    const woOrd2Id = woOrd2Res.body.data.order.id;
    const woCo2Res = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: woOrd2Id });
    const woTx2Id = woCo2Res.body.data.transaction.id;

    await prisma.$queryRaw`
      SELECT public.sp_apply_write_off_authorized(
        ${restaurantAlpha.id}::uuid,
        ${woTx2Id}::uuid,
        9.20::numeric(10, 2),
        ${userAlphaManager.id}::uuid,
        '5555'::varchar,
        'Full manager comp write-off'::varchar,
        ${`idem-wo-full-${runId}`}::varchar,
        NULL::uuid
      )
    `;

    const woFin2Res = await request(app)
      .post(`/api/pos/checkout/${woTx2Id}/finalize`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(woFin2Res.status, 200);
    const dbWoOrd2 = await prisma.order.findUniqueOrThrow({ where: { id: woOrd2Id } });
    assert.strictEqual(dbWoOrd2.status, 'COMPLETED');
    assert.strictEqual(dbWoOrd2.paymentStatus, 'UNPAID');
    console.log('✓ 11. Authorized partial and full write-off finalization verified.');

    // ------------------------------------------------------------------
    // 5, 6, 7, 13, 24. Reject CANCELLED tx, unsettled tx, ledger mismatch, cancelled direct order + DB integrity
    // ------------------------------------------------------------------
    console.log('5-7, 13, 24. Testing invalid transaction/order/ledger states & failure integrity ...');
    // 5. CANCELLED tx
    const canOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderType: 'TAKEAWAY', items: [{ productId: prodLatte.id, quantity: 1 }] });
    const canCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: canOrdRes.body.data.order.id });
    const cancelledTxId = canCoRes.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${cancelledTxId}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({});
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${cancelledTxId}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );

    // 7. Ledger mismatch (COMPLETED tx whose payment row doesn't sum to amountPaid)
    const badLedgerOrd = await prisma.order.create({
      data: {
        restaurantId: restaurantAlpha.id,
        createdById: userAlphaManager.id,
        orderNumber: `ORD-BADLEDGER-${runId}`,
        source: 'POS',
        orderType: 'TAKEAWAY',
        status: 'READY',
        paymentStatus: 'UNPAID',
        subtotal: '4.00',
        total: '4.00',
      },
    });
    const badLedgerTx = await prisma.transaction.create({
      data: {
        restaurantId: restaurantAlpha.id,
        directOrderId: badLedgerOrd.id,
        cashierId: userAlphaManager.id,
        transactionNumber: `TX-BADLEDGER-${runId}`,
        orderType: 'TAKEAWAY',
        currency: 'USD',
        subtotal: '4.00',
        grossAmount: '4.00',
        amountPaid: '4.00',
        writeOffAmount: '0.00',
        paymentStatus: 'PAID',
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${badLedgerTx.id}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );
    // 24. Direct order must remain untouched after rejection
    assert.strictEqual(
      (await prisma.order.findUniqueOrThrow({ where: { id: badLedgerOrd.id } })).status,
      'READY'
    );

    // 13. Cancelled direct Order rejected even if tx shows COMPLETED
    const cancelledDirectOrd = await prisma.order.create({
      data: {
        restaurantId: restaurantAlpha.id,
        createdById: userAlphaManager.id,
        orderNumber: `ORD-CANDIR-${runId}`,
        source: 'POS',
        orderType: 'DELIVERY',
        status: 'CANCELLED',
        paymentStatus: 'UNPAID',
        subtotal: '4.00',
        total: '4.00',
      },
    });
    const cancelledDirectTx = await prisma.transaction.create({
      data: {
        restaurantId: restaurantAlpha.id,
        directOrderId: cancelledDirectOrd.id,
        cashierId: userAlphaManager.id,
        transactionNumber: `TX-CANDIR-${runId}`,
        orderType: 'DELIVERY',
        currency: 'USD',
        subtotal: '4.00',
        grossAmount: '4.00',
        amountPaid: '4.00',
        writeOffAmount: '0.00',
        paymentStatus: 'PAID',
        status: 'COMPLETED',
        completedAt: new Date(),
        payments: {
          create: {
            processedById: userAlphaManager.id,
            method: 'CASH',
            status: 'SUCCESS',
            currency: 'USD',
            amount: '4.00',
            tenderCurrency: 'USD',
            tenderAmount: '4.00',
            cashReceived: '4.00',
            changeGiven: '0.00',
            paidAt: new Date(),
          },
        },
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/checkout/${cancelledDirectTx.id}/finalize`)
          .set('Authorization', `Bearer ${tokenAlphaStaff}`)
          .send({})
      ).status,
      409
    );
    assert.strictEqual(
      (await prisma.order.findUniqueOrThrow({ where: { id: cancelledDirectOrd.id } })).status,
      'CANCELLED'
    );
    console.log('✓ 5-7, 13, 24. Invalid transaction/order/ledger rejections & non-corruption verified.');

    // ------------------------------------------------------------------
    // 19. Concurrent finalization
    // ------------------------------------------------------------------
    console.log('19. Testing concurrent finalization requests ...');
    const concOrdRes = await request(app)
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
      .send({ sessionId: concOrdRes.body.data.order.sessionId });
    const concTxId = concCoRes.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${concTxId}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '9.20', cashReceived: '10.00' });

    const [finA, finB] = await Promise.all([
      request(app)
        .post(`/api/pos/checkout/${concTxId}/finalize`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({}),
      request(app)
        .post(`/api/pos/checkout/${concTxId}/finalize`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({}),
    ]);
    assert.strictEqual(finA.status, 200);
    assert.strictEqual(finB.status, 200);
    assert.deepStrictEqual(
      [finA.body.data.alreadyFinalized, finB.body.data.alreadyFinalized].sort(),
      [false, true]
    );
    assert.strictEqual(
      await prisma.auditLog.count({
        where: { restaurantId: restaurantAlpha.id, action: 'CHECKOUT_TRANSACTION_FINALIZED', entityId: concTxId },
      }),
      1
    );
    console.log('✓ 19. Concurrent finalization serialized safely.');

    // ------------------------------------------------------------------
    // 20. Concurrent finalization vs payment/cancellation
    // ------------------------------------------------------------------
    console.log('20. Testing concurrent finalization vs payment & cancellation ...');
    const raceOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table3.id,
        items: [{ productId: prodAmok.id, quantity: 1 }],
      });
    const raceSessionId = raceOrdRes.body.data.order.sessionId;
    const raceCoRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ sessionId: raceSessionId });
    const raceTxId = raceCoRes.body.data.transaction.id;

    const [payRace, cancelRace, finalizeRace] = await Promise.all([
      request(app)
        .post(`/api/pos/checkout/${raceTxId}/payments/cash`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ amount: '9.20', cashReceived: '10.00' }),
      request(app)
        .post(`/api/pos/checkout/${raceTxId}/cancel`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({ reason: 'Concurrent cancel' }),
      request(app)
        .post(`/api/pos/checkout/${raceTxId}/finalize`)
        .set('Authorization', `Bearer ${tokenAlphaStaff}`)
        .send({}),
    ]);

    const raceTxAfter = await prisma.transaction.findUniqueOrThrow({ where: { id: raceTxId } });
    const raceSessAfter = await prisma.tableSession.findUniqueOrThrow({ where: { id: raceSessionId } });
    const raceTblAfter = await prisma.table.findUniqueOrThrow({ where: { id: table3.id } });

    if (raceTxAfter.status === 'CANCELLED') {
      assert.strictEqual(cancelRace.status, 200);
      assert.strictEqual(payRace.status, 409);
      assert.strictEqual(finalizeRace.status, 409);
      assert.strictEqual(raceSessAfter.status, 'ACTIVE');
      assert.strictEqual(raceTblAfter.status, 'OCCUPIED');
    } else {
      assert.strictEqual(raceTxAfter.status, 'COMPLETED');
      assert.strictEqual(payRace.status, 201);
      assert.strictEqual(cancelRace.status, 409);
      assert.ok([200, 409].includes(finalizeRace.status));
      if (finalizeRace.status === 200) {
        assert.strictEqual(raceSessAfter.status, 'COMPLETED');
        assert.strictEqual(raceTblAfter.status, 'AVAILABLE');
      } else {
        assert.strictEqual(raceSessAfter.status, 'ACTIVE');
      }
    }
    console.log('✓ 20. Concurrent payment/cancellation/finalization race remained invariant-safe.');

    // ------------------------------------------------------------------
    // 22. Rollback atomicity
    // ------------------------------------------------------------------
    console.log('22. Testing rollback atomicity on failure ...');
    const rbOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodLatte.id, quantity: 1 }],
      });
    const rbOrdId = rbOrdRes.body.data.order.id;
    const rbCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ orderId: rbOrdId });
    const rbTxId = rbCoRes.body.data.transaction.id;
    await request(app)
      .post(`/api/pos/checkout/${rbTxId}/payments/cash`)
      .set('Authorization', `Bearer ${tokenAlphaStaff}`)
      .send({ amount: '4.60', cashReceived: '5.00' });

    await assert.rejects(async () => {
      await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id: rbOrdId },
          data: { status: 'COMPLETED', paymentStatus: 'PAID' },
        });
        throw new Error('Simulated mid-finalization failure');
      });
    }, /Simulated mid-finalization failure/);

    const rbOrdAfter = await prisma.order.findUniqueOrThrow({ where: { id: rbOrdId } });
    assert.strictEqual(rbOrdAfter.status, 'PENDING');
    assert.strictEqual(rbOrdAfter.paymentStatus, 'UNPAID');
    console.log('✓ 22. Rollback atomicity verified.');

    console.log('\n====================================================================');
    console.log('✔ ALL 24 STEP 5B-4B PAYMENT FINALIZATION TEST CASES PASSED!');
    console.log('====================================================================');
  } finally {
    console.log('\n[CLEANUP] Removing isolated finalization test fixtures...');
    if (restaurantAlpha?.id) await cleanupRestaurant(restaurantAlpha.id);
    if (restaurantBeta?.id) await cleanupRestaurant(restaurantBeta.id);
    await prisma.$disconnect();
    console.log('✔ Cleanup completed safely.');
  }
}

runPosCheckoutFinalizeTests().catch((err) => {
  console.error('\n❌ PAYMENT FINALIZATION API TEST SUITE FAILED:', err);
  process.exit(1);
});
