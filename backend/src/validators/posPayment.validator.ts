/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { z } from 'zod';

const USD_MONEY_REGEX = /^\d+(\.\d{1,2})?$/;

/**
 * Parses a positive USD monetary input (number or numeric string with at most 2 decimal places)
 * into exact integer cents using string arithmetic (zero floating-point math).
 */
export function parsePositiveUsdToCents(
  value: unknown,
  fieldLabel: string,
  maxWholeDigits: number
): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return null;
  }

  let raw: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    raw = String(value);
  } else if (typeof value === 'string') {
    raw = value.trim();
  } else {
    return null;
  }

  if (!USD_MONEY_REGEX.test(raw)) {
    return null;
  }

  const [wholePart, fracPart = ''] = raw.split('.');
  if (wholePart.length > maxWholeDigits) {
    return null;
  }

  const cents = Number(wholePart) * 100 + Number(fracPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return null;
  }

  return cents;
}

export function centsToUsdString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${whole}.${String(frac).padStart(2, '0')}`;
}

export function decimalToCents(val: { toString(): string } | string): number {
  const raw = typeof val === 'string' ? val.trim() : val.toString().trim();
  const isNeg = raw.startsWith('-');
  const unsigned = isNeg ? raw.slice(1) : raw;
  const [whole = '0', frac = ''] = unsigned.split('.');
  const cents = Number(whole) * 100 + Number(frac.slice(0, 2).padEnd(2, '0'));
  return isNeg ? -cents : cents;
}

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'idempotencyKey cannot be empty')
  .max(64, 'idempotencyKey must be at most 64 characters')
  .optional();

/**
 * Route params schema for POST /api/pos/checkout/:transactionId/payments/cash
 */
export const cashPaymentParamsSchema = z.object({
  transactionId: z.string().uuid('Invalid transactionId format'),
});

/**
 * Body schema for POST /api/pos/checkout/:transactionId/payments/cash (USD CASH ONLY)
 */
export const collectUsdCashPaymentSchema = z
  .object({
    amount: z.union([z.number(), z.string()]),
    cashReceived: z.union([z.number(), z.string()]),
    method: z.string().trim().toUpperCase().optional(),
    currency: z.string().trim().toUpperCase().optional(),
    idempotencyKey: idempotencyKeySchema,
  })
  .superRefine((data, ctx) => {
    if (data.method !== undefined && data.method !== 'CASH') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['method'],
        message: 'Only CASH payment method is supported on this endpoint',
      });
    }

    if (data.currency !== undefined && data.currency !== 'USD') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['currency'],
        message: 'Only USD currency is supported on this endpoint',
      });
    }

    const amountCents = parsePositiveUsdToCents(data.amount, 'amount', 8);
    if (amountCents === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'amount must be a positive USD decimal value with at most 2 decimal places',
      });
    }

    const cashReceivedCents = parsePositiveUsdToCents(data.cashReceived, 'cashReceived', 12);
    if (cashReceivedCents === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cashReceived'],
        message: 'cashReceived must be a positive USD decimal value with at most 2 decimal places',
      });
    }

    if (amountCents !== null && cashReceivedCents !== null && cashReceivedCents < amountCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cashReceived'],
        message: 'cashReceived must be greater than or equal to payment amount',
      });
    }
  })
  .transform((data) => {
    const amountCents = parsePositiveUsdToCents(data.amount, 'amount', 8)!;
    const cashReceivedCents = parsePositiveUsdToCents(data.cashReceived, 'cashReceived', 12)!;
    const changeGivenCents = cashReceivedCents - amountCents;

    return {
      amountCents,
      amount: centsToUsdString(amountCents),
      cashReceivedCents,
      cashReceived: centsToUsdString(cashReceivedCents),
      changeGivenCents,
      changeGiven: centsToUsdString(changeGivenCents),
      method: 'CASH' as const,
      currency: 'USD' as const,
      idempotencyKey: data.idempotencyKey,
    };
  });

export type CollectUsdCashPaymentInput = z.infer<typeof collectUsdCashPaymentSchema>;
