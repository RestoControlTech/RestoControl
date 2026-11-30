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
    // Audit logs are append-only in normal operation; test cleanup uses replica mode within this single tx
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

async function runPosCheckoutTests() {
  console.log('====================================================================');
  console.log('STEP 5B-1: POS CHECKOUT / TRANSACTION CREATION API TEST SUITE');
  console.log('====================================================================\n');

  const app = createApp();
  const runId = Date.now();

  let restaurantAlpha: any = null;
  let restaurantBeta: any = null;

  try {
    console.log('[SETUP] Provisioning isolated multi-tenant checkout fixtures...');

    // Alpha has 10% tax and 5% service charge
    restaurantAlpha = await prisma.restaurant.create({
      data: {
        name: `Alpha Checkout ${runId}`,
        slug: `alpha-checkout-${runId}`,
        primaryCurrency: 'USD',
        taxRate: '10.00',
        serviceChargeRate: '5.00',
        isActive: true,
      },
    });

    restaurantBeta = await prisma.restaurant.create({
      data: {
        name: `Beta Checkout ${runId}`,
        slug: `beta-checkout-${runId}`,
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

    const [{ dummyHash }] = await prisma.$queryRaw<Array<{ dummyHash: string }>>`
      SELECT public.crypt('TestCheckout123!', public.gen_salt('bf', 10)) AS "dummyHash"
    `;

    const userAlphaManager = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaManager.id,
        name: 'Alpha Manager',
        email: `alpha-co-mgr-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaPosOnly = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaPosOnly.id,
        name: 'Alpha PosOnly',
        email: `alpha-co-posonly-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userAlphaNoPos = await prisma.user.create({
      data: {
        restaurantId: restaurantAlpha.id,
        roleId: roleAlphaNoPos.id,
        name: 'Alpha NoPos',
        email: `alpha-co-nopos-${runId}@test.local`,
        passwordHash: dummyHash,
        isActive: true,
      },
    });

    const userBetaManager = await prisma.user.create({
      data: {
        restaurantId: restaurantBeta.id,
        roleId: roleBetaManager.id,
        name: 'Beta Manager',
        email: `beta-co-mgr-${runId}@test.local`,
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
        qrCodeKey: `co-t1-${runId}`,
      },
    });
    const table2 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't2',
        name: 'Table 02',
        qrCodeKey: `co-t2-${runId}`,
      },
    });
    const table3 = await prisma.table.create({
      data: {
        restaurantId: restaurantAlpha.id,
        legacyId: 't3',
        name: 'Table 03',
        qrCodeKey: `co-t3-${runId}`,
      },
    });
    const tableBeta = await prisma.table.create({
      data: {
        restaurantId: restaurantBeta.id,
        legacyId: 't1',
        name: 'Beta Table 01',
        qrCodeKey: `co-beta-t1-${runId}`,
      },
    });

    const emptySession = await prisma.tableSession.create({
      data: {
        restaurantId: restaurantAlpha.id,
        tableId: table2.id,
        sessionNumber: `SES-EMPTY-${runId}`,
        status: 'ACTIVE',
        openedById: userAlphaManager.id,
      },
    });

    const betaSession = await prisma.tableSession.create({
      data: {
        restaurantId: restaurantBeta.id,
        tableId: tableBeta.id,
        sessionNumber: `SES-BETA-${runId}`,
        status: 'ACTIVE',
        openedById: userBetaManager.id,
      },
    });

    const customerAlpha = await prisma.customer.create({
      data: { restaurantId: restaurantAlpha.id, name: 'Dara Seng', phone: '012999888' },
    });

    const fakeUuid = '00000000-0000-4000-8000-000000000099';

    // ------------------------------------------------------------------
    // 1. Unauthenticated requests return 401
    // ------------------------------------------------------------------
    console.log('1. Testing unauthenticated requests return 401 ...');
    assert.strictEqual(
      (await request(app).post('/api/pos/checkout/dine-in').send({ sessionId: fakeUuid })).status,
      401
    );
    assert.strictEqual(
      (await request(app).post('/api/pos/checkout/order').send({ orderId: fakeUuid })).status,
      401
    );
    assert.strictEqual((await request(app).get(`/api/pos/checkout/${fakeUuid}`)).status, 401);
    console.log('✓ 1. Unauthenticated requests returned 401.');

    // ------------------------------------------------------------------
    // 2. Permission denied returns 403
    // ------------------------------------------------------------------
    console.log('2. Testing permission checks return 403 ...');
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/dine-in')
          .set('Authorization', `Bearer ${tokenAlphaNoPos}`)
          .send({ sessionId: fakeUuid })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/order')
          .set('Authorization', `Bearer ${tokenAlphaPosOnly}`)
          .send({ orderId: fakeUuid })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .get(`/api/pos/checkout/${fakeUuid}`)
          .set('Authorization', `Bearer ${tokenAlphaPosOnly}`)
      ).status,
      403
    );
    console.log('✓ 2. Missing permissions returned 403.');

    // ------------------------------------------------------------------
    // 3. Tenant isolation
    // ------------------------------------------------------------------
    console.log('3. Testing strict tenant isolation ...');
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/dine-in')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ restaurantId: restaurantBeta.id, sessionId: emptySession.id })
      ).status,
      403
    );
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/dine-in')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ sessionId: betaSession.id })
      ).status,
      404
    );
    console.log('✓ 3. Tenant isolation verified.');

    // ------------------------------------------------------------------
    // 4. Empty session, empty order & rollback on failure
    // ------------------------------------------------------------------
    console.log('4. Testing empty session, empty order, and rollback on failure ...');
    const emptySessionRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ sessionId: emptySession.id, idempotencyKey: `idem-fail-empty-${runId}` });
    assert.strictEqual(emptySessionRes.status, 400);

    // Confirm failed checkout did NOT create a transaction or consume the idempotencyKey in audit_logs
    assert.strictEqual(
      await prisma.transaction.count({ where: { restaurantId: restaurantAlpha.id } }),
      0
    );
    assert.strictEqual(
      await prisma.auditLog.count({ where: { restaurantId: restaurantAlpha.id } }),
      0
    );

    const emptyTakeawayRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ orderType: 'TAKEAWAY', items: [] });
    assert.strictEqual(emptyTakeawayRes.status, 201);
    const emptyOrderId = emptyTakeawayRes.body.data.order.id;

    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/order')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ orderId: emptyOrderId })
      ).status,
      400
    );
    assert.strictEqual(
      await prisma.transaction.count({ where: { restaurantId: restaurantAlpha.id } }),
      0
    );
    console.log('✓ 4. Empty session/order rejected with zero persisted rows.');

    // ------------------------------------------------------------------
    // 5. DINE-IN checkout (multi-order session + cancelled order skipped + frozen afterward)
    // ------------------------------------------------------------------
    console.log('5. Testing DINE_IN checkout, calculations, itemSummary, and bill freeze ...');
    const dineOrd1Res = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table1.id,
        customerId: customerAlpha.id,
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
        items: [
          { productId: prodLatte.id, quantity: 1 }, // $4.00
          { productId: prodAmok.id, quantity: 1 }, // $8.00
        ],
      });
    assert.strictEqual(dineOrd2Res.status, 201);
    const dineOrd2 = dineOrd2Res.body.data.order;

    // Add a 3rd order on same session and cancel it to confirm cancelled orders are excluded
    const dineOrdCancelledRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DINE_IN',
        sessionId: dineOrd1.sessionId,
        items: [{ productId: prodLatte.id, quantity: 5 }],
      });
    assert.strictEqual(dineOrdCancelledRes.status, 201);
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/orders/${dineOrdCancelledRes.body.data.order.id}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ reason: 'Cancelled round' })
      ).status,
      200
    );

    // Reject DINE_IN order via /checkout/order
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/order')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ orderId: dineOrd1.id })
      ).status,
      400
    );

    // Perform DINE_IN checkout (tampered totals sent deliberately; backend must ignore them)
    // Subtotal = 16.00 + 4.00 + 8.00 = 28.00
    // Tax 10% = 2.80; Service Charge 5% = 1.40; Discount = 0.00; Gross = 32.20
    const dineInCheckoutRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        sessionId: dineOrd1.sessionId,
        idempotencyKey: `idem-dinein-co-${runId}`,
        notes: 'Check ready',
        subtotal: 0.01,
        taxAmount: 0.0,
        grossAmount: 0.01,
      });
    assert.strictEqual(dineInCheckoutRes.status, 201);
    assert.strictEqual(dineInCheckoutRes.body.data.idempotentReplay, false);
    const dineTx = dineInCheckoutRes.body.data.transaction;
    assert.strictEqual(dineTx.sessionId, dineOrd1.sessionId);
    assert.strictEqual(dineTx.directOrderId, null);
    assert.strictEqual(dineTx.tableName, 'Table 01');
    assert.strictEqual(dineTx.orderType, 'DINE_IN');
    assert.strictEqual(dineTx.status, 'ACTIVE');
    assert.strictEqual(dineTx.paymentStatus, 'UNPAID');
    assert.strictEqual(dineTx.currency, 'USD');
    assert.strictEqual(dineTx.subtotal, '28.00');
    assert.strictEqual(dineTx.taxAmount, '2.80');
    assert.strictEqual(dineTx.serviceChargeAmount, '1.40');
    assert.strictEqual(dineTx.discountAmount, '0.00');
    assert.strictEqual(dineTx.grossAmount, '32.20');
    assert.strictEqual(dineTx.amountPaid, '0.00');
    assert.strictEqual(dineTx.itemSummary, '3x Fish Amok, 1x Iced Latte');
    assert.strictEqual(dineTx.customer?.id, customerAlpha.id);

    // Table and Session must NOT be closed/released during checkout creation (STEP 5B-1 strict scope)
    const sessionAfterCo = await prisma.tableSession.findUniqueOrThrow({
      where: { id: dineOrd1.sessionId },
    });
    assert.strictEqual(sessionAfterCo.status, 'ACTIVE');
    const table1AfterCo = await prisma.table.findUniqueOrThrow({ where: { id: table1.id } });
    assert.strictEqual(table1AfterCo.status, 'OCCUPIED');

    // Tenant cannot read Beta / Beta cannot read Alpha transaction
    assert.strictEqual(
      (
        await request(app)
          .get(`/api/pos/checkout/${dineTx.id}`)
          .set('Authorization', `Bearer ${tokenBetaManager}`)
      ).status,
      404
    );
    assert.strictEqual(
      (
        await request(app)
          .get(`/api/pos/checkout/${dineTx.id}`)
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
      ).status,
      200
    );

    // Frozen behavior after Transaction creation: cannot add item, modify item, cancel order, or add order to session
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/orders/${dineOrd1.id}/items`)
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ productId: prodLatte.id, quantity: 1 })
      ).status,
      409
    );
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/orders/${dineOrd2.id}/cancel`)
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ reason: 'Too late' })
      ).status,
      409
    );
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/orders')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({
            orderType: 'DINE_IN',
            sessionId: dineOrd1.sessionId,
            items: [{ productId: prodLatte.id, quantity: 1 }],
          })
      ).status,
      409
    );
    // Verify DB-level trigger also blocks direct item modification
    await assert.rejects(
      () =>
        prisma.orderItem.create({
          data: {
            restaurantId: restaurantAlpha.id,
            orderId: dineOrd1.id,
            productId: prodLatte.id,
            productName: 'Iced Latte',
            quantity: 1,
            unitPrice: '4.00',
            lineTotal: '4.00',
          },
        }),
      /bill is frozen/i
    );

    // Duplicate active transaction without same idempotencyKey -> 409
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/dine-in')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ sessionId: dineOrd1.sessionId })
      ).status,
      409
    );

    // Idempotent replay with same key -> 200 and same transaction ID
    const dineReplayRes = await request(app)
      .post('/api/pos/checkout/dine-in')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        sessionId: dineOrd1.sessionId,
        idempotencyKey: `idem-dinein-co-${runId}`,
      });
    assert.strictEqual(dineReplayRes.status, 200);
    assert.strictEqual(dineReplayRes.body.data.idempotentReplay, true);
    assert.strictEqual(dineReplayRes.body.data.transaction.id, dineTx.id);

    // Idempotency key reuse on different target -> 409
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/dine-in')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({
            sessionId: emptySession.id,
            idempotencyKey: `idem-dinein-co-${runId}`,
          })
      ).status,
      409
    );
    console.log('✓ 5. DINE_IN checkout, calculations, idempotency, and bill freeze verified.');

    // ------------------------------------------------------------------
    // 6. TAKEAWAY and DELIVERY checkout + frozen behavior
    // ------------------------------------------------------------------
    console.log('6. Testing TAKEAWAY and DELIVERY checkout ...');
    const taOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [
          { productId: prodAmok.id, quantity: 1 }, // 8.00
          { productId: prodLatte.id, quantity: 2 }, // 8.00
        ],
      });
    assert.strictEqual(taOrdRes.status, 201);
    const taOrder = taOrdRes.body.data.order;

    const taCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ orderId: taOrder.id, idempotencyKey: `idem-ta-co-${runId}` });
    assert.strictEqual(taCoRes.status, 201);
    const taTx = taCoRes.body.data.transaction;
    assert.strictEqual(taTx.sessionId, null);
    assert.strictEqual(taTx.directOrderId, taOrder.id);
    assert.strictEqual(taTx.tableName, null);
    assert.strictEqual(taTx.orderType, 'TAKEAWAY');
    assert.strictEqual(taTx.status, 'ACTIVE');
    assert.strictEqual(taTx.paymentStatus, 'UNPAID');
    // 16.00 + 1.60 tax + 0.80 svc = 18.40
    assert.strictEqual(taTx.subtotal, '16.00');
    assert.strictEqual(taTx.taxAmount, '1.60');
    assert.strictEqual(taTx.serviceChargeAmount, '0.80');
    assert.strictEqual(taTx.grossAmount, '18.40');
    assert.strictEqual(taTx.itemSummary, '1x Fish Amok, 2x Iced Latte');

    // Order is frozen after TAKEAWAY checkout creation
    assert.strictEqual(
      (
        await request(app)
          .post(`/api/pos/orders/${taOrder.id}/items`)
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ productId: prodLatte.id, quantity: 1 })
      ).status,
      409
    );

    const delOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DELIVERY',
        customerId: customerAlpha.id,
        items: [{ productId: prodLatte.id, quantity: 3 }], // 12.00
      });
    assert.strictEqual(delOrdRes.status, 201);
    const delOrder = delOrdRes.body.data.order;

    const delCoRes = await request(app)
      .post('/api/pos/checkout/order')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ orderId: delOrder.id });
    assert.strictEqual(delCoRes.status, 201);
    const delTx = delCoRes.body.data.transaction;
    assert.strictEqual(delTx.sessionId, null);
    assert.strictEqual(delTx.directOrderId, delOrder.id);
    assert.strictEqual(delTx.orderType, 'DELIVERY');
    // 12.00 + 1.20 + 0.60 = 13.80
    assert.strictEqual(delTx.grossAmount, '13.80');
    assert.strictEqual(delTx.itemSummary, '3x Iced Latte');
    console.log('✓ 6. TAKEAWAY and DELIVERY checkout verified.');

    // ------------------------------------------------------------------
    // 7. Cancelled, Completed, and Already Paid order rejections
    // ------------------------------------------------------------------
    console.log('7. Testing cancelled, completed, and already-paid order rejections ...');
    const cancelOrdRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodLatte.id, quantity: 1 }],
      });
    const cancelledOrdId = cancelOrdRes.body.data.order.id;
    await request(app)
      .post(`/api/pos/orders/${cancelledOrdId}/cancel`)
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({ reason: 'Test' });
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/order')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ orderId: cancelledOrdId })
      ).status,
      409
    );

    const completedOrd = await prisma.order.create({
      data: {
        restaurantId: restaurantAlpha.id,
        createdById: userAlphaManager.id,
        orderNumber: `ORD-DONE-${runId}`,
        source: 'POS',
        orderType: 'TAKEAWAY',
        status: 'COMPLETED',
        paymentStatus: 'UNPAID',
        subtotal: '8.00',
        total: '8.00',
        items: {
          create: {
            productId: prodAmok.id,
            productName: 'Fish Amok',
            quantity: 1,
            unitPrice: '8.00',
            lineTotal: '8.00',
          },
        },
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/order')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ orderId: completedOrd.id })
      ).status,
      409
    );

    const paidOrd = await prisma.order.create({
      data: {
        restaurantId: restaurantAlpha.id,
        createdById: userAlphaManager.id,
        orderNumber: `ORD-PAID-${runId}`,
        source: 'POS',
        orderType: 'TAKEAWAY',
        status: 'READY',
        paymentStatus: 'PAID',
        subtotal: '8.00',
        total: '8.00',
        items: {
          create: {
            productId: prodAmok.id,
            productName: 'Fish Amok',
            quantity: 1,
            unitPrice: '8.00',
            lineTotal: '8.00',
          },
        },
      },
    });
    assert.strictEqual(
      (
        await request(app)
          .post('/api/pos/checkout/order')
          .set('Authorization', `Bearer ${tokenAlphaManager}`)
          .send({ orderId: paidOrd.id })
      ).status,
      409
    );
    console.log('✓ 7. Cancelled, completed, and already-paid orders rejected.');

    // ------------------------------------------------------------------
    // 8. Concurrent checkout requests (without & with idempotencyKey)
    // ------------------------------------------------------------------
    console.log('8. Testing concurrent checkout requests ...');
    const concOrderRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'DINE_IN',
        tableId: table3.id,
        items: [{ productId: prodAmok.id, quantity: 2 }],
      });
    assert.strictEqual(concOrderRes.status, 201);
    const concSessionId = concOrderRes.body.data.order.sessionId;

    // 8a. Concurrent checkout WITHOUT idempotencyKey -> 1 creates (201), 1 conflicts (409)
    const [coA, coB] = await Promise.all([
      request(app)
        .post('/api/pos/checkout/dine-in')
        .set('Authorization', `Bearer ${tokenAlphaManager}`)
        .send({ sessionId: concSessionId }),
      request(app)
        .post('/api/pos/checkout/dine-in')
        .set('Authorization', `Bearer ${tokenAlphaManager}`)
        .send({ sessionId: concSessionId }),
    ]);
    const statuses = [coA.status, coB.status].sort((a, b) => a - b);
    assert.deepStrictEqual(statuses, [201, 409]);
    assert.strictEqual(
      await prisma.transaction.count({
        where: { restaurantId: restaurantAlpha.id, sessionId: concSessionId },
      }),
      1
    );

    // 8b. Concurrent checkout WITH shared idempotencyKey on a fresh TAKEAWAY order -> both succeed returning SAME tx
    const concDirectRes = await request(app)
      .post('/api/pos/orders')
      .set('Authorization', `Bearer ${tokenAlphaManager}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ productId: prodLatte.id, quantity: 1 }],
      });
    const concDirectOrderId = concDirectRes.body.data.order.id;
    const sharedKey = `idem-conc-${runId}`;

    const [dirA, dirB] = await Promise.all([
      request(app)
        .post('/api/pos/checkout/order')
        .set('Authorization', `Bearer ${tokenAlphaManager}`)
        .send({ orderId: concDirectOrderId, idempotencyKey: sharedKey }),
      request(app)
        .post('/api/pos/checkout/order')
        .set('Authorization', `Bearer ${tokenAlphaManager}`)
        .send({ orderId: concDirectOrderId, idempotencyKey: sharedKey }),
    ]);
    const dirStatuses = [dirA.status, dirB.status].sort((a, b) => a - b);
    assert.deepStrictEqual(dirStatuses, [200, 201]);
    assert.strictEqual(dirA.body.data.transaction.id, dirB.body.data.transaction.id);
    assert.strictEqual(
      await prisma.transaction.count({
        where: { restaurantId: restaurantAlpha.id, directOrderId: concDirectOrderId },
      }),
      1
    );
    console.log('✓ 8. Concurrent checkout race & idempotency serialization verified.');

    console.log('\n====================================================================');
    console.log('✔ ALL 8 STEP 5B-1 POS CHECKOUT TEST GROUPS PASSED!');
    console.log('====================================================================');
  } finally {
    console.log('\n[CLEANUP] Removing isolated checkout test fixtures...');
    if (restaurantAlpha?.id) await cleanupRestaurant(restaurantAlpha.id);
    if (restaurantBeta?.id) await cleanupRestaurant(restaurantBeta.id);
    await prisma.$disconnect();
    console.log('✔ Cleanup completed safely.');
  }
}

runPosCheckoutTests().catch((err) => {
  console.error('\n❌ POS CHECKOUT API TEST SUITE FAILED:', err);
  process.exit(1);
});
