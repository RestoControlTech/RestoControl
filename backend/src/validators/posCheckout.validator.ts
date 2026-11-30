/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { z } from 'zod';

const optionalTrimmedString = (max: number, label: string) =>
  z.preprocess(
    (val) => {
      if (val === undefined || val === null) return val;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed === '' ? null : trimmed;
      }
      return val;
    },
    z.string().max(max, `${label} must be at most ${max} characters`).nullable().optional()
  );

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'idempotencyKey cannot be empty')
  .max(64, 'idempotencyKey must be at most 64 characters')
  .optional();

/**
 * Body schema for POST /api/pos/checkout/dine-in
 */
export const createDineInCheckoutSchema = z.object({
  sessionId: z.string().uuid('Invalid sessionId format'),
  idempotencyKey: idempotencyKeySchema,
  notes: optionalTrimmedString(500, 'notes'),
});

/**
 * Body schema for POST /api/pos/checkout/order (TAKEAWAY / DELIVERY)
 */
export const createDirectOrderCheckoutSchema = z.object({
  orderId: z.string().uuid('Invalid orderId format'),
  idempotencyKey: idempotencyKeySchema,
  notes: optionalTrimmedString(500, 'notes'),
});

/**
 * Route params schema for /api/pos/checkout/:transactionId
 */
export const checkoutTransactionParamsSchema = z.object({
  transactionId: z.string().uuid('Invalid transactionId format'),
});

/**
 * Body schema for POST /api/pos/checkout/:transactionId/cancel
 */
export const cancelCheckoutSchema = z
  .object({
    reason: optionalTrimmedString(255, 'reason'),
    idempotencyKey: idempotencyKeySchema,
  })
  .optional()
  .default({});

/**
 * Body schema for POST /api/pos/checkout/:transactionId/finalize
 */
export const finalizeCheckoutSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
  })
  .optional()
  .default({});

export type CreateDineInCheckoutInput = z.infer<typeof createDineInCheckoutSchema>;
export type CreateDirectOrderCheckoutInput = z.infer<typeof createDirectOrderCheckoutSchema>;
export type CancelCheckoutInput = z.infer<typeof cancelCheckoutSchema>;
export type FinalizeCheckoutInput = z.infer<typeof finalizeCheckoutSchema>;
