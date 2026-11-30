/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomBytes } from 'node:crypto';
import { OrderStatus, OrderType, PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import {
  CancelCheckoutInput,
  CreateDineInCheckoutInput,
  CreateDirectOrderCheckoutInput,
  FinalizeCheckoutInput,
} from '../validators/posCheckout.validator.js';

export const posCheckoutTransactionInclude = {
  customer: {
    select: {
      id: true,
      name: true,
      phone: true,
    },
  },
  cashier: {
    select: {
      id: true,
      name: true,
    },
  },
  session: {
    select: {
      id: true,
      sessionNumber: true,
      status: true,
      tableId: true,
      orders: {
        where: { status: { not: 'CANCELLED' as const } },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          total: true,
        },
        orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
      },
    },
  },
  directOrder: {
    select: {
      id: true,
      orderNumber: true,
      orderType: true,
      status: true,
      total: true,
    },
  },
} satisfies Prisma.TransactionInclude;

export type PosCheckoutTransactionRecord = Prisma.TransactionGetPayload<{
  include: typeof posCheckoutTransactionInclude;
}>;

interface LockedTableRow {
  id: string;
  name: string;
  deletedAt: Date | null;
}

interface LockedSessionRow {
  id: string;
  tableId: string;
  sessionNumber: string;
  status: string;
}

interface LockedOrderRow {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  status: OrderStatus;
  paymentStatus: string;
  sessionId: string | null;
  customerId: string | null;
}

interface CheckoutAuditRow {
  id: string;
  details: Prisma.JsonValue;
}

interface LockedTransactionRow {
  id: string;
  restaurantId: string;
  sessionId: string | null;
  directOrderId: string | null;
  status: string;
  paymentStatus: string;
  amountPaid: Prisma.Decimal;
  writeOffAmount: Prisma.Decimal;
}

function generateTransactionNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = randomBytes(4).toString('hex').toUpperCase();
  return `TX-${datePart}-${randomPart}`;
}

function decimalToCents(val: Prisma.Decimal | string | number): number {
  const raw = typeof val === 'string' ? val.trim() : val.toString().trim();
  const isNeg = raw.startsWith('-');
  const unsigned = isNeg ? raw.slice(1) : raw;
  const [whole = '0', frac = ''] = unsigned.split('.');
  const cents = Number(whole) * 100 + Number(frac.slice(0, 2).padEnd(2, '0'));
  return isNeg ? -cents : cents;
}

function centsToDecimalString(cents: number): string {
  return (cents / 100).toFixed(2);
}

function buildItemSummary(
  items: Array<{ productName: string; quantity: number }>
): string {
  const aggregated = new Map<string, number>();
  for (const item of items) {
    aggregated.set(item.productName, (aggregated.get(item.productName) ?? 0) + item.quantity);
  }
  return Array.from(aggregated.entries())
    .map(([name, qty]) => `${qty}x ${name}`)
    .join(', ');
}

function computeServerFinancials(
  items: Array<{ productName: string; quantity: number; unitPrice: Prisma.Decimal; lineTotal: Prisma.Decimal }>,
  taxRatePercent: number,
  serviceChargeRatePercent: number
) {
  let subtotalCents = 0;

  for (const item of items) {
    if (item.quantity <= 0) {
      throw new BadRequestError('Order contains an item with non-positive quantity');
    }
    const unitPriceCents = decimalToCents(item.unitPrice);
    const expectedLineCents = unitPriceCents * item.quantity;
    const storedLineCents = decimalToCents(item.lineTotal);
    // Use PostgreSQL unitPrice * quantity if there is any mismatch, ensuring server-authoritative sum
    subtotalCents += storedLineCents === expectedLineCents ? storedLineCents : expectedLineCents;
  }

  // Discounts are not enabled yet (ambiguous discount rules deferred per STEP 5B-1 scope)
  const discountCents = 0;
  const taxableBaseCents = Math.max(0, subtotalCents - discountCents);
  const taxAmountCents = Math.round((taxableBaseCents * taxRatePercent) / 100);
  const serviceChargeAmountCents = Math.round((taxableBaseCents * serviceChargeRatePercent) / 100);
  const grossAmountCents = taxableBaseCents + taxAmountCents + serviceChargeAmountCents;

  if (grossAmountCents <= 0) {
    throw new BadRequestError('Checkout requires a strictly positive payable total');
  }

  return {
    subtotalCents,
    discountCents,
    taxAmountCents,
    serviceChargeAmountCents,
    grossAmountCents,
    itemSummary: buildItemSummary(items),
  };
}

function mapTransactionCreationError(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw new ConflictError('An active checkout transaction already exists for this target');
  }
  if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
    throw new ConflictError('An active checkout transaction already exists for this target');
  }
  throw err;
}

export class PosCheckoutRepository {
  /**
   * Finds a checkout transaction scoped strictly to restaurantId.
   */
  async findById(
    restaurantId: string,
    transactionId: string
  ): Promise<PosCheckoutTransactionRecord | null> {
    return prisma.transaction.findFirst({
      where: { id: transactionId, restaurantId },
      include: posCheckoutTransactionInclude,
    });
  }

  /**
   * Acquires a transaction-scoped advisory lock when idempotencyKey is supplied so concurrent
   * replays or cross-target idempotency conflicts serialize deterministically before locking tables/orders.
   */
  private async lockIdempotencyScope(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    idempotencyKey?: string
  ): Promise<void> {
    if (!idempotencyKey) return;
    const lockScope = `pos_checkout:${restaurantId}:${idempotencyKey}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockScope}))`;
  }

  /**
   * Checks audit_logs for a prior checkout created with the same idempotencyKey in this restaurant.
   */
  private async findIdempotentReplay(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    idempotencyKey: string | undefined,
    expectedTarget:
      | { checkoutType: 'DINE_IN'; sessionId: string }
      | { checkoutType: 'DIRECT_ORDER'; orderId: string }
  ): Promise<PosCheckoutTransactionRecord | null> {
    if (!idempotencyKey) return null;

    const existingAudits = await tx.$queryRaw<CheckoutAuditRow[]>`
      SELECT id, details
      FROM public."audit_logs"
      WHERE "restaurantId" = ${restaurantId}::uuid
        AND action = 'CHECKOUT_TRANSACTION_CREATED'
        AND details->>'idempotencyKey' = ${idempotencyKey}
      ORDER BY "createdAt" DESC
      LIMIT 1
    `;

    const existingAudit = existingAudits[0];
    if (!existingAudit || !existingAudit.details || typeof existingAudit.details !== 'object') {
      return null;
    }

    const details = existingAudit.details as Record<string, unknown>;
    if (details.checkoutType !== expectedTarget.checkoutType) {
      throw new ConflictError('Idempotency key already used for a different checkout type');
    }

    if (
      expectedTarget.checkoutType === 'DINE_IN' &&
      details.sessionId !== expectedTarget.sessionId
    ) {
      throw new ConflictError('Idempotency key already used for a different table session');
    }

    if (
      expectedTarget.checkoutType === 'DIRECT_ORDER' &&
      details.orderId !== expectedTarget.orderId
    ) {
      throw new ConflictError('Idempotency key already used for a different order');
    }

    const existingTxId = typeof details.transactionId === 'string' ? details.transactionId : null;
    if (!existingTxId) {
      return null;
    }

    const existingTx = await tx.transaction.findFirst({
      where: { id: existingTxId, restaurantId },
      include: posCheckoutTransactionInclude,
    });
    if (!existingTx) {
      throw new ConflictError('Recorded idempotent checkout transaction is no longer available');
    }

    return existingTx;
  }

  /**
   * Creates an ACTIVE checkout Transaction for an ACTIVE DINE_IN TableSession.
   * Lock order: Advisory(idempotency) -> Table -> TableSession -> Orders (createdAt ASC, id ASC).
   */
  async createDineInCheckout(
    restaurantId: string,
    userId: string,
    input: CreateDineInCheckoutInput
  ): Promise<{ transaction: PosCheckoutTransactionRecord; idempotentReplay: boolean }> {
    const sessionMeta = await prisma.tableSession.findFirst({
      where: { id: input.sessionId, restaurantId },
      select: { id: true, tableId: true },
    });
    if (!sessionMeta) {
      throw new NotFoundError('Table session not found in this restaurant');
    }

    return prisma.$transaction(
      async (tx) => {
        await this.lockIdempotencyScope(tx, restaurantId, input.idempotencyKey);

        // 1. Lock Table first
        const tables = await tx.$queryRaw<LockedTableRow[]>`
          SELECT id, name, "deletedAt"
          FROM public."tables"
          WHERE id = ${sessionMeta.tableId}::uuid
            AND "restaurantId" = ${restaurantId}::uuid
            AND "deletedAt" IS NULL
          FOR UPDATE
        `;
        const table = tables[0];
        if (!table) {
          throw new NotFoundError('Table not found in this restaurant');
        }

        // 2. Lock TableSession second
        const sessions = await tx.$queryRaw<LockedSessionRow[]>`
          SELECT id, "tableId", "sessionNumber", status::text AS status
          FROM public."table_sessions"
          WHERE id = ${input.sessionId}::uuid
            AND "restaurantId" = ${restaurantId}::uuid
          FOR UPDATE
        `;
        const session = sessions[0];
        if (!session) {
          throw new NotFoundError('Table session not found in this restaurant');
        }

        // Check idempotent replay after acquiring parent locks
        const replayTx = await this.findIdempotentReplay(tx, restaurantId, input.idempotencyKey, {
          checkoutType: 'DINE_IN',
          sessionId: session.id,
        });
        if (replayTx) {
          return { transaction: replayTx, idempotentReplay: true };
        }

        if (session.status !== 'ACTIVE') {
          throw new ConflictError(
            `Cannot checkout table session ${session.sessionNumber} with status ${session.status}`
          );
        }

        // 3. Lock all session Orders in deterministic order
        const sessionOrders = await tx.$queryRaw<LockedOrderRow[]>`
          SELECT id, "orderNumber", "orderType"::text AS "orderType", status::text AS status,
                 "paymentStatus"::text AS "paymentStatus", "sessionId", "customerId"
          FROM public."orders"
          WHERE "sessionId" = ${session.id}::uuid
            AND "restaurantId" = ${restaurantId}::uuid
          ORDER BY "createdAt" ASC, id ASC
          FOR UPDATE
        `;

        // Reject duplicate ACTIVE or already COMPLETED transaction for this session
        const existingTx = await tx.transaction.findFirst({
          where: {
            restaurantId,
            sessionId: session.id,
            status: { in: ['ACTIVE', 'COMPLETED'] },
          },
          select: { id: true, status: true },
        });
        if (existingTx) {
          throw new ConflictError(
            existingTx.status === 'ACTIVE'
              ? 'An active checkout transaction already exists for this table session'
              : 'This table session already has a completed transaction'
          );
        }

        const payableOrders = sessionOrders.filter((o) => o.status !== 'CANCELLED');
        if (payableOrders.length === 0) {
          throw new BadRequestError('Cannot checkout a table session with no active orders');
        }

        for (const order of payableOrders) {
          if (order.orderType !== 'DINE_IN') {
            throw new BadRequestError('Session contains a non-DINE_IN order');
          }
          if (order.status === 'COMPLETED') {
            throw new ConflictError(
              `Order ${order.orderNumber} is already COMPLETED and cannot be checked out`
            );
          }
          if (order.paymentStatus !== 'UNPAID') {
            throw new ConflictError(
              `Order ${order.orderNumber} has paymentStatus ${order.paymentStatus} and cannot be checked out`
            );
          }
        }

        const orderIds = payableOrders.map((o) => o.id);
        const orderItems = await tx.orderItem.findMany({
          where: {
            restaurantId,
            orderId: { in: orderIds },
            status: { not: 'CANCELLED' },
          },
          select: {
            productName: true,
            quantity: true,
            unitPrice: true,
            lineTotal: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        if (orderItems.length === 0) {
          throw new BadRequestError('Cannot checkout a table session with empty order items');
        }

        const restaurant = await tx.restaurant.findUnique({
          where: { id: restaurantId },
          select: {
            primaryCurrency: true,
            taxRate: true,
            serviceChargeRate: true,
            isActive: true,
          },
        });
        if (!restaurant || !restaurant.isActive) {
          throw new NotFoundError('Authenticated restaurant is inactive or missing');
        }

        const fin = computeServerFinancials(
          orderItems,
          Number(restaurant.taxRate.toString()),
          Number(restaurant.serviceChargeRate.toString())
        );

        const uniqueCustomerIds = Array.from(
          new Set(payableOrders.map((o) => o.customerId).filter((c): c is string => Boolean(c)))
        );
        const resolvedCustomerId = uniqueCustomerIds.length === 1 ? uniqueCustomerIds[0] : null;

        let createdTxId: string;
        try {
          const createdTx = await tx.transaction.create({
            data: {
              restaurantId,
              sessionId: session.id,
              directOrderId: null,
              customerId: resolvedCustomerId,
              cashierId: userId,
              transactionNumber: generateTransactionNumber(),
              tableName: table.name,
              orderType: 'DINE_IN',
              currency: restaurant.primaryCurrency,
              subtotal: centsToDecimalString(fin.subtotalCents),
              taxAmount: centsToDecimalString(fin.taxAmountCents),
              serviceChargeAmount: centsToDecimalString(fin.serviceChargeAmountCents),
              discountAmount: centsToDecimalString(fin.discountCents),
              grossAmount: centsToDecimalString(fin.grossAmountCents),
              amountPaid: '0.00',
              writeOffAmount: '0.00',
              paymentStatus: 'UNPAID',
              status: 'ACTIVE',
              isSplitPayment: false,
              paymentSummary: '',
              itemSummary: fin.itemSummary,
              notes: input.notes ?? null,
            },
            select: { id: true },
          });
          createdTxId = createdTx.id;
        } catch (err) {
          mapTransactionCreationError(err);
        }

        await tx.auditLog.create({
          data: {
            restaurantId,
            userId,
            action: 'CHECKOUT_TRANSACTION_CREATED',
            entityType: 'Transaction',
            entityId: createdTxId,
            details: {
              checkoutType: 'DINE_IN',
              transactionId: createdTxId,
              sessionId: session.id,
              orderIds,
              idempotencyKey: input.idempotencyKey ?? null,
              grossAmount: centsToDecimalString(fin.grossAmountCents),
            },
          },
        });

        const hydratedTx = await tx.transaction.findFirstOrThrow({
          where: { id: createdTxId, restaurantId },
          include: posCheckoutTransactionInclude,
        });

        return { transaction: hydratedTx, idempotentReplay: false };
      },
      { maxWait: 10000, timeout: 15000 }
    );
  }

  /**
   * Creates an ACTIVE checkout Transaction for a direct TAKEAWAY or DELIVERY Order.
   * Rejects DINE_IN orders explicitly.
   */
  async createDirectOrderCheckout(
    restaurantId: string,
    userId: string,
    input: CreateDirectOrderCheckoutInput
  ): Promise<{ transaction: PosCheckoutTransactionRecord; idempotentReplay: boolean }> {
    return prisma.$transaction(
      async (tx) => {
        await this.lockIdempotencyScope(tx, restaurantId, input.idempotencyKey);

        // Lock target Order row strictly scoped to restaurantId
        const orders = await tx.$queryRaw<LockedOrderRow[]>`
          SELECT id, "orderNumber", "orderType"::text AS "orderType", status::text AS status,
                 "paymentStatus"::text AS "paymentStatus", "sessionId", "customerId"
          FROM public."orders"
          WHERE id = ${input.orderId}::uuid
            AND "restaurantId" = ${restaurantId}::uuid
          FOR UPDATE
        `;
        const order = orders[0];
        if (!order) {
          throw new NotFoundError('Order not found in this restaurant');
        }

        if (order.orderType === 'DINE_IN' || order.sessionId !== null) {
          throw new BadRequestError(
            'DINE_IN orders cannot be checked out via direct order checkout; use dine-in session checkout'
          );
        }

        // Check idempotent replay after locking order
        const replayTx = await this.findIdempotentReplay(tx, restaurantId, input.idempotencyKey, {
          checkoutType: 'DIRECT_ORDER',
          orderId: order.id,
        });
        if (replayTx) {
          return { transaction: replayTx, idempotentReplay: true };
        }

        if (order.status === 'CANCELLED' || order.status === 'COMPLETED') {
          throw new ConflictError(
            `Cannot checkout order ${order.orderNumber} in ${order.status} status`
          );
        }

        if (order.paymentStatus !== 'UNPAID') {
          throw new ConflictError(
            `Cannot checkout order ${order.orderNumber} with paymentStatus ${order.paymentStatus}`
          );
        }

        // Reject duplicate ACTIVE or COMPLETED transaction for this order
        const existingTx = await tx.transaction.findFirst({
          where: {
            restaurantId,
            directOrderId: order.id,
            status: { in: ['ACTIVE', 'COMPLETED'] },
          },
          select: { id: true, status: true },
        });
        if (existingTx) {
          throw new ConflictError(
            existingTx.status === 'ACTIVE'
              ? 'An active checkout transaction already exists for this order'
              : 'This order already has a completed transaction'
          );
        }

        const orderItems = await tx.orderItem.findMany({
          where: {
            restaurantId,
            orderId: order.id,
            status: { not: 'CANCELLED' },
          },
          select: {
            productName: true,
            quantity: true,
            unitPrice: true,
            lineTotal: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        if (orderItems.length === 0) {
          throw new BadRequestError('Cannot checkout an empty order with no items');
        }

        const restaurant = await tx.restaurant.findUnique({
          where: { id: restaurantId },
          select: {
            primaryCurrency: true,
            taxRate: true,
            serviceChargeRate: true,
            isActive: true,
          },
        });
        if (!restaurant || !restaurant.isActive) {
          throw new NotFoundError('Authenticated restaurant is inactive or missing');
        }

        const fin = computeServerFinancials(
          orderItems,
          Number(restaurant.taxRate.toString()),
          Number(restaurant.serviceChargeRate.toString())
        );

        let createdTxId: string;
        try {
          const createdTx = await tx.transaction.create({
            data: {
              restaurantId,
              sessionId: null,
              directOrderId: order.id,
              customerId: order.customerId,
              cashierId: userId,
              transactionNumber: generateTransactionNumber(),
              tableName: null,
              orderType: order.orderType,
              currency: restaurant.primaryCurrency,
              subtotal: centsToDecimalString(fin.subtotalCents),
              taxAmount: centsToDecimalString(fin.taxAmountCents),
              serviceChargeAmount: centsToDecimalString(fin.serviceChargeAmountCents),
              discountAmount: centsToDecimalString(fin.discountCents),
              grossAmount: centsToDecimalString(fin.grossAmountCents),
              amountPaid: '0.00',
              writeOffAmount: '0.00',
              paymentStatus: 'UNPAID',
              status: 'ACTIVE',
              isSplitPayment: false,
              paymentSummary: '',
              itemSummary: fin.itemSummary,
              notes: input.notes ?? null,
            },
            select: { id: true },
          });
          createdTxId = createdTx.id;
        } catch (err) {
          mapTransactionCreationError(err);
        }

        await tx.auditLog.create({
          data: {
            restaurantId,
            userId,
            action: 'CHECKOUT_TRANSACTION_CREATED',
            entityType: 'Transaction',
            entityId: createdTxId,
            details: {
              checkoutType: 'DIRECT_ORDER',
              transactionId: createdTxId,
              orderId: order.id,
              idempotencyKey: input.idempotencyKey ?? null,
              grossAmount: centsToDecimalString(fin.grossAmountCents),
            },
          },
        });

        const hydratedTx = await tx.transaction.findFirstOrThrow({
          where: { id: createdTxId, restaurantId },
          include: posCheckoutTransactionInclude,
        });

        return { transaction: hydratedTx, idempotentReplay: false };
      },
      { maxWait: 10000, timeout: 15000 }
    );
  }

  /**
   * Cancels an unpaid ACTIVE checkout Transaction so underlying POS orders can be edited again.
   * Global Lock Hierarchy: Advisory(idempotency) -> Table -> TableSession -> Orders -> Transaction.
   */
  async cancelCheckout(
    restaurantId: string,
    userId: string,
    transactionId: string,
    input: CancelCheckoutInput
  ): Promise<{
    transaction: PosCheckoutTransactionRecord;
    alreadyCancelled: boolean;
    idempotentReplay: boolean;
  }> {
    const txMeta = await prisma.transaction.findFirst({
      where: { id: transactionId, restaurantId },
      select: {
        id: true,
        sessionId: true,
        directOrderId: true,
        session: {
          select: { tableId: true },
        },
      },
    });

    if (!txMeta) {
      throw new NotFoundError('Checkout transaction not found in this restaurant');
    }

    return prisma.$transaction(
      async (tx) => {
        await this.lockIdempotencyScope(tx, restaurantId, input.idempotencyKey);

        // 1 & 2. Lock Table -> TableSession -> Orders when DINE_IN, or lock direct Order
        if (txMeta.sessionId && txMeta.session?.tableId) {
          await tx.$queryRaw`
            SELECT id FROM public."tables"
            WHERE id = ${txMeta.session.tableId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
          await tx.$queryRaw`
            SELECT id FROM public."table_sessions"
            WHERE id = ${txMeta.sessionId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
          await tx.$queryRaw`
            SELECT id FROM public."orders"
            WHERE "sessionId" = ${txMeta.sessionId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            ORDER BY "createdAt" ASC, id ASC
            FOR UPDATE
          `;
        } else if (txMeta.directOrderId) {
          await tx.$queryRaw`
            SELECT id FROM public."orders"
            WHERE id = ${txMeta.directOrderId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
        }

        // 3. Lock Transaction row
        const lockedTxs = await tx.$queryRaw<LockedTransactionRow[]>`
          SELECT id, "restaurantId", "sessionId", "directOrderId",
                 status::text AS status, "paymentStatus"::text AS "paymentStatus",
                 "amountPaid", "writeOffAmount"
          FROM public."transactions"
          WHERE id = ${transactionId}::uuid
            AND "restaurantId" = ${restaurantId}::uuid
          FOR UPDATE
        `;
        const txRow = lockedTxs[0];
        if (!txRow) {
          throw new NotFoundError('Checkout transaction not found in this restaurant');
        }

        if (
          txRow.sessionId !== txMeta.sessionId ||
          txRow.directOrderId !== txMeta.directOrderId
        ) {
          throw new ConflictError('Transaction target changed concurrently; please retry');
        }

        // 4. Scoped idempotency replay check after locks
        if (input.idempotencyKey) {
          const existingCancelAudits = await tx.$queryRaw<CheckoutAuditRow[]>`
            SELECT id, details
            FROM public."audit_logs"
            WHERE "restaurantId" = ${restaurantId}::uuid
              AND action = 'CHECKOUT_TRANSACTION_CANCELLED'
              AND details->>'idempotencyKey' = ${input.idempotencyKey}
            ORDER BY "createdAt" DESC
            LIMIT 1
          `;
          const priorAudit = existingCancelAudits[0];
          if (priorAudit?.details && typeof priorAudit.details === 'object') {
            const details = priorAudit.details as Record<string, unknown>;
            if (details.transactionId !== transactionId) {
              throw new ConflictError(
                'Idempotency key already used for cancelling a different transaction'
              );
            }
            const existingHydrated = await tx.transaction.findFirstOrThrow({
              where: { id: transactionId, restaurantId },
              include: posCheckoutTransactionInclude,
            });
            return {
              transaction: existingHydrated,
              alreadyCancelled: true,
              idempotentReplay: true,
            };
          }
        }

        // 5. Idempotent handling for repeated/concurrent cancel on already CANCELLED transaction
        if (txRow.status === 'CANCELLED') {
          const hydratedCancelled = await tx.transaction.findFirstOrThrow({
            where: { id: transactionId, restaurantId },
            include: posCheckoutTransactionInclude,
          });
          return {
            transaction: hydratedCancelled,
            alreadyCancelled: true,
            idempotentReplay: false,
          };
        }

        // 6. Strict cancellation eligibility rules
        if (txRow.status === 'COMPLETED') {
          throw new ConflictError('Cannot cancel a COMPLETED checkout transaction');
        }
        if (txRow.status !== 'ACTIVE') {
          throw new ConflictError(`Cannot cancel checkout transaction in ${txRow.status} status`);
        }

        const amountPaidCents = decimalToCents(txRow.amountPaid);
        const writeOffCents = decimalToCents(txRow.writeOffAmount);

        if (amountPaidCents > 0) {
          throw new ConflictError(
            'Cannot cancel checkout transaction because partial or full payment has already been collected'
          );
        }
        if (writeOffCents > 0) {
          throw new ConflictError(
            'Cannot cancel checkout transaction with a recorded write-off amount'
          );
        }
        if (txRow.paymentStatus !== 'UNPAID') {
          throw new ConflictError(
            `Cannot cancel checkout transaction with paymentStatus ${txRow.paymentStatus}`
          );
        }

        const blockingPaymentsCount = await tx.payment.count({
          where: {
            restaurantId,
            transactionId,
            status: { in: ['SUCCESS', 'CORRECTED'] },
          },
        });
        if (blockingPaymentsCount > 0) {
          throw new ConflictError(
            'Cannot cancel checkout transaction because successful payment records exist'
          );
        }

        // 7. Transition Transaction.status -> CANCELLED (preserves all records & lifts order freeze)
        await tx.transaction.update({
          where: { id: transactionId },
          data: { status: 'CANCELLED' },
        });

        await tx.auditLog.create({
          data: {
            restaurantId,
            userId,
            action: 'CHECKOUT_TRANSACTION_CANCELLED',
            entityType: 'Transaction',
            entityId: transactionId,
            details: {
              transactionId,
              sessionId: txRow.sessionId,
              directOrderId: txRow.directOrderId,
              reason: input.reason ?? null,
              idempotencyKey: input.idempotencyKey ?? null,
            },
          },
        });

        const updatedTx = await tx.transaction.findFirstOrThrow({
          where: { id: transactionId, restaurantId },
          include: posCheckoutTransactionInclude,
        });

        return {
          transaction: updatedTx,
          alreadyCancelled: false,
          idempotentReplay: false,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );
  }

  /**
   * Finalizes a financially settled (COMPLETED) checkout Transaction:
   * - Updates non-CANCELLED Orders to COMPLETED + Transaction.paymentStatus
   * - For DINE_IN, closes the TableSession and releases the Table
   * - For TAKEAWAY / DELIVERY, completes direct Order without touching Tables or TableSessions
   * - Protects stale retries from touching newly opened ACTIVE TableSessions or Tables
   * Lock Hierarchy: Advisory(idempotency) -> Table -> TableSession -> Orders -> Transaction
   */
  async finalizeCheckout(
    restaurantId: string,
    userId: string,
    transactionId: string,
    input: FinalizeCheckoutInput
  ): Promise<{
    transaction: PosCheckoutTransactionRecord;
    finalizedOrderIds: string[];
    session: {
      id: string;
      status: string;
      closedAt: Date | null;
      paidAmount: Prisma.Decimal;
    } | null;
    table: {
      id: string;
      status: string;
      isActive: boolean;
      totalAmount: Prisma.Decimal;
    } | null;
    alreadyFinalized: boolean;
    idempotentReplay: boolean;
  }> {
    const txMeta = await prisma.transaction.findFirst({
      where: { id: transactionId, restaurantId },
      select: {
        id: true,
        sessionId: true,
        directOrderId: true,
        session: {
          select: { tableId: true },
        },
      },
    });

    if (!txMeta) {
      throw new NotFoundError('Checkout transaction not found in this restaurant');
    }

    return prisma.$transaction(
      async (tx) => {
        if (input.idempotencyKey) {
          const lockScope = `pos_checkout_finalize:${restaurantId}:${input.idempotencyKey}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockScope}))`;
        }

        // 1. Lock parents strictly in global lock hierarchy
        let lockedSession: {
          id: string;
          tableId: string;
          status: string;
          closedAt: Date | null;
          paidAmount: Prisma.Decimal;
        } | null = null;
        let lockedTable: {
          id: string;
          status: string;
          isActive: boolean;
          totalAmount: Prisma.Decimal;
        } | null = null;
        let lockedOrders: LockedOrderRow[] = [];

        if (txMeta.sessionId && txMeta.session?.tableId) {
          const tableRows = await tx.$queryRaw<
            Array<{ id: string; status: string; isActive: boolean; totalAmount: Prisma.Decimal }>
          >`
            SELECT id, status::text AS status, "isActive", "totalAmount"
            FROM public."tables"
            WHERE id = ${txMeta.session.tableId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
          lockedTable = tableRows[0] ?? null;

          const sessionRows = await tx.$queryRaw<
            Array<{
              id: string;
              tableId: string;
              status: string;
              closedAt: Date | null;
              paidAmount: Prisma.Decimal;
            }>
          >`
            SELECT id, "tableId", status::text AS status, "closedAt", "paidAmount"
            FROM public."table_sessions"
            WHERE id = ${txMeta.sessionId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
          lockedSession = sessionRows[0] ?? null;

          lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
            SELECT id, "orderNumber", "orderType"::text AS "orderType", status::text AS status,
                   "paymentStatus"::text AS "paymentStatus", "sessionId", "customerId"
            FROM public."orders"
            WHERE "sessionId" = ${txMeta.sessionId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            ORDER BY "createdAt" ASC, id ASC
            FOR UPDATE
          `;
        } else if (txMeta.directOrderId) {
          lockedOrders = await tx.$queryRaw<LockedOrderRow[]>`
            SELECT id, "orderNumber", "orderType"::text AS "orderType", status::text AS status,
                   "paymentStatus"::text AS "paymentStatus", "sessionId", "customerId"
            FROM public."orders"
            WHERE id = ${txMeta.directOrderId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            ORDER BY "createdAt" ASC, id ASC
            FOR UPDATE
          `;
        }

        // 2. Lock Transaction row
        const lockedTxs = await tx.$queryRaw<
          Array<
            LockedTransactionRow & {
              orderType: OrderType;
              grossAmount: Prisma.Decimal;
              completedAt: Date | null;
            }
          >
        >`
          SELECT id, "restaurantId", "sessionId", "directOrderId",
                 "orderType"::text AS "orderType", status::text AS status,
                 "paymentStatus"::text AS "paymentStatus", "grossAmount",
                 "amountPaid", "writeOffAmount", "completedAt"
          FROM public."transactions"
          WHERE id = ${transactionId}::uuid
            AND "restaurantId" = ${restaurantId}::uuid
          FOR UPDATE
        `;
        const txRow = lockedTxs[0];
        if (!txRow) {
          throw new NotFoundError('Checkout transaction not found in this restaurant');
        }

        if (
          txRow.sessionId !== txMeta.sessionId ||
          txRow.directOrderId !== txMeta.directOrderId
        ) {
          throw new ConflictError('Transaction target changed concurrently; please retry');
        }

        // 3. Explicit idempotencyKey replay check after acquiring locks
        if (input.idempotencyKey) {
          const replayAudits = await tx.$queryRaw<CheckoutAuditRow[]>`
            SELECT id, details
            FROM public."audit_logs"
            WHERE "restaurantId" = ${restaurantId}::uuid
              AND action = 'CHECKOUT_TRANSACTION_FINALIZED'
              AND details->>'idempotencyKey' = ${input.idempotencyKey}
            ORDER BY "createdAt" DESC
            LIMIT 1
          `;
          const priorAudit = replayAudits[0];
          if (priorAudit?.details && typeof priorAudit.details === 'object') {
            const details = priorAudit.details as Record<string, unknown>;
            if (details.transactionId !== transactionId) {
              throw new ConflictError(
                'Idempotency key already used for finalizing a different transaction'
              );
            }

            const hydratedTx = await tx.transaction.findFirstOrThrow({
              where: { id: transactionId, restaurantId },
              include: posCheckoutTransactionInclude,
            });
            const nonCancelledOrderIds = lockedOrders
              .filter((o) => o.status !== 'CANCELLED')
              .map((o) => o.id);

            return {
              transaction: hydratedTx,
              finalizedOrderIds: nonCancelledOrderIds,
              session: lockedSession,
              table: lockedTable,
              alreadyFinalized: true,
              idempotentReplay: true,
            };
          }
        }

        // 4. Stale retry / already-finalized check (does NOT touch Table, Session, Orders, or AuditLog)
        const existingFinalizeAudits = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id
          FROM public."audit_logs"
          WHERE "restaurantId" = ${restaurantId}::uuid
            AND action = 'CHECKOUT_TRANSACTION_FINALIZED'
            AND "entityType" = 'Transaction'
            AND "entityId" = ${transactionId}::uuid
          LIMIT 1
        `;

        const nonCancelledOrders = lockedOrders.filter((o) => o.status !== 'CANCELLED');
        const allEligibleOrdersCompleted =
          nonCancelledOrders.length > 0 &&
          nonCancelledOrders.every(
            (o) => o.status === 'COMPLETED' && o.paymentStatus === txRow.paymentStatus
          );

        const structurallyFinalized =
          txRow.status === 'COMPLETED' &&
          allEligibleOrdersCompleted &&
          (txRow.orderType === 'DINE_IN' ? lockedSession?.status === 'COMPLETED' : true);

        if (existingFinalizeAudits[0] || structurallyFinalized) {
          const hydratedTx = await tx.transaction.findFirstOrThrow({
            where: { id: transactionId, restaurantId },
            include: posCheckoutTransactionInclude,
          });
          return {
            transaction: hydratedTx,
            finalizedOrderIds: nonCancelledOrders.map((o) => o.id),
            session: lockedSession,
            table: lockedTable,
            alreadyFinalized: true,
            idempotentReplay: false,
          };
        }

        // 5. Eligibility & financial settlement consistency validation
        if (txRow.status === 'CANCELLED') {
          throw new ConflictError('Cannot finalize a CANCELLED checkout transaction');
        }
        if (txRow.status === 'ACTIVE') {
          throw new ConflictError('Cannot finalize an ACTIVE unsettled transaction');
        }
        if (txRow.status !== 'COMPLETED') {
          throw new ConflictError(`Cannot finalize transaction in ${txRow.status} status`);
        }

        const grossCents = decimalToCents(txRow.grossAmount);
        const amountPaidCents = decimalToCents(txRow.amountPaid);
        const writeOffCents = decimalToCents(txRow.writeOffAmount);

        if (grossCents <= 0 || amountPaidCents + writeOffCents !== grossCents) {
          throw new ConflictError(
            'Transaction is not financially settled (amountPaid + writeOffAmount must equal grossAmount)'
          );
        }

        // Verify paymentStatus matches settled lifecycle state
        if (writeOffCents === 0) {
          if (txRow.paymentStatus !== 'PAID' || amountPaidCents !== grossCents) {
            throw new ConflictError(
              `Invalid settlement state: expected PAID for zero write-off transaction, got ${txRow.paymentStatus}`
            );
          }
        } else if (amountPaidCents > 0) {
          if (txRow.paymentStatus !== 'PARTIALLY_PAID') {
            throw new ConflictError(
              `Invalid settlement state: expected PARTIALLY_PAID for partial write-off, got ${txRow.paymentStatus}`
            );
          }
        } else {
          if (txRow.paymentStatus !== 'UNPAID' || writeOffCents !== grossCents) {
            throw new ConflictError(
              `Invalid settlement state: expected UNPAID for full write-off, got ${txRow.paymentStatus}`
            );
          }
        }

        // Verify payment ledger sum matches Transaction.amountPaid exactly
        const successPayments = await tx.payment.findMany({
          where: {
            restaurantId,
            transactionId,
            status: 'SUCCESS',
          },
          select: { amount: true },
        });
        const ledgerPaidCents = successPayments.reduce(
          (sum, p) => sum + decimalToCents(p.amount),
          0
        );
        if (ledgerPaidCents !== amountPaidCents) {
          throw new ConflictError(
            'Payment ledger mismatch: sum of SUCCESS payments does not match transaction amountPaid'
          );
        }

        // 6. Execute DINE_IN vs TAKEAWAY / DELIVERY finalization
        const finalizedOrderIds: string[] = [];
        let resultSession: {
          id: string;
          status: string;
          closedAt: Date | null;
          paidAmount: Prisma.Decimal;
        } | null = null;
        let resultTable: {
          id: string;
          status: string;
          isActive: boolean;
          totalAmount: Prisma.Decimal;
        } | null = null;

        if (txRow.orderType === 'DINE_IN') {
          if (!txRow.sessionId || txRow.directOrderId !== null) {
            throw new ConflictError('Invalid DINE_IN transaction relationship');
          }
          if (!lockedSession || !lockedTable) {
            throw new NotFoundError('Associated table or session not found in this restaurant');
          }
          if (lockedSession.status !== 'ACTIVE') {
            throw new ConflictError(
              `Cannot finalize DINE_IN transaction because table session is ${lockedSession.status}`
            );
          }

          if (nonCancelledOrders.length === 0) {
            throw new ConflictError(
              'Cannot finalize DINE_IN transaction with no non-cancelled orders'
            );
          }
          for (const order of nonCancelledOrders) {
            if (order.orderType !== 'DINE_IN') {
              throw new ConflictError('Session contains an incompatible non-DINE_IN order');
            }
          }

          // Update ONLY status & paymentStatus on non-CANCELLED orders (never touch order_items or financial totals)
          const orderIds = nonCancelledOrders.map((o) => o.id);
          await tx.order.updateMany({
            where: {
              restaurantId,
              id: { in: orderIds },
              status: { not: 'CANCELLED' },
            },
            data: {
              status: 'COMPLETED',
              paymentStatus: txRow.paymentStatus as PaymentStatus,
            },
          });
          finalizedOrderIds.push(...orderIds);

          const closedAt = txRow.completedAt ?? new Date();
          resultSession = await tx.tableSession.update({
            where: { id: lockedSession.id },
            data: {
              status: 'COMPLETED',
              closedAt,
              closedById: userId,
              paidAmount: txRow.amountPaid,
            },
            select: {
              id: true,
              status: true,
              closedAt: true,
              paidAmount: true,
            },
          });

          resultTable = await tx.table.update({
            where: { id: lockedTable.id },
            data: {
              status: 'AVAILABLE',
              isActive: false,
              totalAmount: '0.00',
              lastActivityAt: null,
            },
            select: {
              id: true,
              status: true,
              isActive: true,
              totalAmount: true,
            },
          });
        } else if (txRow.orderType === 'TAKEAWAY' || txRow.orderType === 'DELIVERY') {
          if (txRow.sessionId !== null || !txRow.directOrderId) {
            throw new ConflictError(`Invalid ${txRow.orderType} transaction relationship`);
          }
          const directOrder = lockedOrders[0];
          if (!directOrder || directOrder.id !== txRow.directOrderId) {
            throw new NotFoundError('Associated direct order not found in this restaurant');
          }
          if (directOrder.status === 'CANCELLED') {
            throw new ConflictError('Cannot finalize transaction for a CANCELLED order');
          }
          if (directOrder.orderType !== txRow.orderType || directOrder.sessionId !== null) {
            throw new ConflictError('Direct order type/session relationship is invalid');
          }

          await tx.order.update({
            where: { id: directOrder.id },
            data: {
              status: 'COMPLETED',
              paymentStatus: txRow.paymentStatus as PaymentStatus,
            },
          });
          finalizedOrderIds.push(directOrder.id);
        } else {
          throw new ConflictError(`Unsupported orderType ${txRow.orderType} for finalization`);
        }

        // 7. Record immutable AuditLog entry
        await tx.auditLog.create({
          data: {
            restaurantId,
            userId,
            action: 'CHECKOUT_TRANSACTION_FINALIZED',
            entityType: 'Transaction',
            entityId: transactionId,
            details: {
              transactionId,
              orderType: txRow.orderType,
              sessionId: txRow.sessionId,
              directOrderId: txRow.directOrderId,
              tableId: lockedTable?.id ?? null,
              finalizedOrderIds,
              paymentStatus: txRow.paymentStatus,
              grossAmount: txRow.grossAmount.toFixed(2),
              amountPaid: txRow.amountPaid.toFixed(2),
              writeOffAmount: txRow.writeOffAmount.toFixed(2),
              idempotencyKey: input.idempotencyKey ?? null,
            },
          },
        });

        const hydratedTx = await tx.transaction.findFirstOrThrow({
          where: { id: transactionId, restaurantId },
          include: posCheckoutTransactionInclude,
        });

        return {
          transaction: hydratedTx,
          finalizedOrderIds,
          session: resultSession,
          table: resultTable,
          alreadyFinalized: false,
          idempotentReplay: false,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );
  }
}

export const posCheckoutRepository = new PosCheckoutRepository();
