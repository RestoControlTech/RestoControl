/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import {
  posCheckoutTransactionInclude,
  PosCheckoutTransactionRecord,
} from './posCheckout.repository.js';
import {
  centsToUsdString,
  CollectUsdCashPaymentInput,
  decimalToCents,
} from '../validators/posPayment.validator.js';

export const posPaymentSelect = {
  id: true,
  transactionId: true,
  processedById: true,
  method: true,
  status: true,
  currency: true,
  amount: true,
  tenderCurrency: true,
  tenderAmount: true,
  exchangeRate: true,
  cashReceived: true,
  changeGiven: true,
  roundingAdjustment: true,
  idempotencyKey: true,
  paidAt: true,
  createdAt: true,
} satisfies Prisma.PaymentSelect;

export type PosPaymentRecord = Prisma.PaymentGetPayload<{ select: typeof posPaymentSelect }>;

interface LockedTxRow {
  id: string;
  restaurantId: string;
  sessionId: string | null;
  directOrderId: string | null;
  currency: string;
  grossAmount: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
  writeOffAmount: Prisma.Decimal;
  paymentStatus: string;
  status: string;
}

interface SpCollectPaymentResult {
  status: string;
  idempotentReplay: boolean;
  paymentId: string;
  transactionId: string;
  amount: number;
  amountPaid: number;
  transactionStatus: string;
  paymentStatus: string;
}

function formatPaymentSummary(
  payments: Array<{ method: string; amount: Prisma.Decimal }>
): string {
  const labelMap: Record<string, string> = {
    CASH: 'Cash',
    CREDIT_CARD: 'Credit Card',
    DEBIT_CARD: 'Debit Card',
    KHQR: 'KHQR',
    DIGITAL_WALLET: 'Digital Wallet',
  };

  return payments
    .map((p) => `${labelMap[p.method] ?? p.method} ($${p.amount.toFixed(2)})`)
    .join(', ');
}

function mapSpCollectPaymentError(err: unknown): never {
  if (err && typeof err === 'object') {
    const code = 'code' in err && typeof err.code === 'string' ? err.code : '';
    const message = 'message' in err && typeof err.message === 'string' ? err.message : '';

    if (
      code === '23514' ||
      code === 'P2010' ||
      message.includes('Overpayment') ||
      message.includes('Idempotency key') ||
      message.includes('Cannot collect payment')
    ) {
      throw new ConflictError('Payment could not be collected due to transaction state or conflict');
    }
    if (code === '23505' || (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) {
      throw new ConflictError('Idempotency key conflict while recording payment');
    }
  }
  throw err;
}

export class PosPaymentRepository {
  /**
   * Atomically collects a USD cash payment against an ACTIVE checkout Transaction
   * using sp_collect_payment inside the global parent-first lock hierarchy:
   * Advisory(idempotency) -> Table -> TableSession -> Orders -> Transaction -> Payment.
   */
  async collectUsdCashPayment(
    restaurantId: string,
    userId: string,
    transactionId: string,
    input: CollectUsdCashPaymentInput
  ): Promise<{
    payment: PosPaymentRecord;
    transaction: PosCheckoutTransactionRecord;
    remainingBalance: string;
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
          const lockScope = `pos_payment_cash:${input.idempotencyKey}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockScope}))`;
        }

        // 1. Acquire parent locks strictly in global lock hierarchy
        if (txMeta.sessionId && txMeta.session?.tableId) {
          await tx.$queryRaw`
            SELECT id FROM public."tables"
            WHERE id = ${txMeta.session.tableId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
          const lockedSessions = await tx.$queryRaw<Array<{ id: string; status: string }>>`
            SELECT id, status::text AS status
            FROM public."table_sessions"
            WHERE id = ${txMeta.sessionId}::uuid
              AND "restaurantId" = ${restaurantId}::uuid
            FOR UPDATE
          `;
          if (!lockedSessions[0] || lockedSessions[0].status !== 'ACTIVE') {
            throw new ConflictError(
              `Cannot collect payment because table session is ${lockedSessions[0]?.status ?? 'unavailable'}`
            );
          }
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

        // 2. Lock target Transaction row
        const lockedTxs = await tx.$queryRaw<LockedTxRow[]>`
          SELECT id, "restaurantId", "sessionId", "directOrderId", currency,
                 "grossAmount", "amountPaid", "writeOffAmount",
                 "paymentStatus"::text AS "paymentStatus", status::text AS status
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

        // 3. Check idempotency BEFORE status checks so valid retries of a completed payment succeed cleanly
        if (input.idempotencyKey) {
          const existingPayment = await tx.payment.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
            select: {
              ...posPaymentSelect,
              restaurantId: true,
            },
          });

          if (existingPayment) {
            if (
              existingPayment.restaurantId !== restaurantId ||
              existingPayment.transactionId !== transactionId
            ) {
              throw new ConflictError(
                'Idempotency key has already been used for a different payment or transaction'
              );
            }

            const existingAmountCents = decimalToCents(existingPayment.amount);
            const existingTenderCents = decimalToCents(existingPayment.tenderAmount);
            const existingCashReceivedCents = existingPayment.cashReceived
              ? decimalToCents(existingPayment.cashReceived)
              : null;
            const existingChangeGivenCents = existingPayment.changeGiven
              ? decimalToCents(existingPayment.changeGiven)
              : null;
            const existingExchangeRate = existingPayment.exchangeRate.toFixed(4);

            const matchesPayload =
              existingPayment.method === 'CASH' &&
              existingPayment.currency === 'USD' &&
              existingPayment.tenderCurrency === 'USD' &&
              existingExchangeRate === '1.0000' &&
              existingAmountCents === input.amountCents &&
              existingTenderCents === input.amountCents &&
              existingCashReceivedCents === input.cashReceivedCents &&
              existingChangeGivenCents === input.changeGivenCents;

            if (!matchesPayload) {
              throw new ConflictError(
                'Idempotency key already used with different payment details'
              );
            }

            const hydratedTx = await tx.transaction.findFirstOrThrow({
              where: { id: transactionId, restaurantId },
              include: posCheckoutTransactionInclude,
            });
            const remainingCents = Math.max(
              0,
              decimalToCents(hydratedTx.grossAmount) -
                decimalToCents(hydratedTx.amountPaid) -
                decimalToCents(hydratedTx.writeOffAmount)
            );

            return {
              payment: existingPayment,
              transaction: hydratedTx,
              remainingBalance: centsToUsdString(remainingCents),
              idempotentReplay: true,
            };
          }
        }

        // 4. Validate Transaction lifecycle & currency
        if (txRow.status === 'CANCELLED') {
          throw new ConflictError('Cannot collect payment on a CANCELLED transaction');
        }
        if (txRow.status === 'COMPLETED' || txRow.paymentStatus === 'PAID') {
          throw new ConflictError('Cannot collect payment on an already COMPLETED transaction');
        }
        if (txRow.status !== 'ACTIVE') {
          throw new ConflictError(`Cannot collect payment on transaction in ${txRow.status} status`);
        }
        if (txRow.currency !== 'USD') {
          throw new BadRequestError('USD cash payment requires a USD transaction');
        }

        // 5. Verify server-side remaining balance in exact integer cents
        const existingSuccessPayments = await tx.payment.findMany({
          where: {
            restaurantId,
            transactionId,
            status: 'SUCCESS',
          },
          select: {
            id: true,
            amount: true,
            method: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        const paidFromLedgerCents = existingSuccessPayments.reduce(
          (sum, p) => sum + decimalToCents(p.amount),
          0
        );
        const grossCents = decimalToCents(txRow.grossAmount);
        const writeOffCents = decimalToCents(txRow.writeOffAmount);
        const remainingCents = grossCents - paidFromLedgerCents - writeOffCents;

        if (remainingCents <= 0) {
          throw new ConflictError('Transaction has no remaining balance due');
        }
        if (input.amountCents > remainingCents) {
          throw new ConflictError(
            `Payment amount $${input.amount} exceeds remaining balance $${centsToUsdString(remainingCents)}`
          );
        }

        // 6. Delegate atomic payment insert + transaction progression to hardened SP sp_collect_payment
        let spResult: SpCollectPaymentResult;
        try {
          const rows = await tx.$queryRaw<Array<{ result: SpCollectPaymentResult }>>`
            SELECT public.sp_collect_payment(
              ${restaurantId}::uuid,
              ${transactionId}::uuid,
              ${input.amount}::numeric(10, 2),
              ${input.amount}::numeric(14, 2),
              'USD'::varchar,
              'USD'::varchar,
              1.0000::numeric(12, 4),
              0.00::numeric(10, 2),
              ${input.cashReceived}::numeric(14, 2),
              ${input.changeGiven}::numeric(14, 2),
              'CASH'::"PaymentMethod",
              ${input.idempotencyKey ?? null}::varchar,
              ${userId}::uuid,
              NULL::varchar
            ) AS result
          `;
          spResult = rows[0].result;
        } catch (err) {
          mapSpCollectPaymentError(err);
        }

        // 7. Synchronize paymentSummary and isSplitPayment cleanly while preserving financial history
        const allSuccessPayments = await tx.payment.findMany({
          where: {
            restaurantId,
            transactionId,
            status: 'SUCCESS',
          },
          select: {
            method: true,
            amount: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        await tx.transaction.update({
          where: { id: transactionId },
          data: {
            isSplitPayment: allSuccessPayments.length > 1,
            paymentSummary: formatPaymentSummary(allSuccessPayments),
          },
        });

        const newRemainingCents = remainingCents - input.amountCents;

        // 8. Record immutable AuditLog entry for this cash payment collection
        await tx.auditLog.create({
          data: {
            restaurantId,
            userId,
            action: 'CASH_PAYMENT_COLLECTED',
            entityType: 'Payment',
            entityId: spResult.paymentId,
            details: {
              transactionId,
              paymentId: spResult.paymentId,
              method: 'CASH',
              currency: 'USD',
              amount: input.amount,
              tenderCurrency: 'USD',
              tenderAmount: input.amount,
              exchangeRate: '1.0000',
              cashReceived: input.cashReceived,
              changeGiven: input.changeGiven,
              roundingAdjustment: '0.00',
              remainingBalance: centsToUsdString(newRemainingCents),
              transactionStatus: spResult.transactionStatus,
              paymentStatus: spResult.paymentStatus,
              idempotencyKey: input.idempotencyKey ?? null,
            },
          },
        });

        const payment = await tx.payment.findFirstOrThrow({
          where: { id: spResult.paymentId, restaurantId },
          select: posPaymentSelect,
        });

        const hydratedTx = await tx.transaction.findFirstOrThrow({
          where: { id: transactionId, restaurantId },
          include: posCheckoutTransactionInclude,
        });

        return {
          payment,
          transaction: hydratedTx,
          remainingBalance: centsToUsdString(newRemainingCents),
          idempotentReplay: Boolean(spResult.idempotentReplay),
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );
  }
}

export const posPaymentRepository = new PosPaymentRepository();
