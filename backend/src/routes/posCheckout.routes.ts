/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import { posCheckoutController } from '../controllers/posCheckout.controller.js';
import { posPaymentController } from '../controllers/posPayment.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requirePermission } from '../middleware/authorize.js';
import { tenantContext } from '../middleware/tenantContext.js';
import { validate } from '../middleware/validate.js';
import {
  cancelCheckoutSchema,
  checkoutTransactionParamsSchema,
  createDineInCheckoutSchema,
  createDirectOrderCheckoutSchema,
  finalizeCheckoutSchema,
} from '../validators/posCheckout.validator.js';
import {
  cashPaymentParamsSchema,
  collectUsdCashPaymentSchema,
} from '../validators/posPayment.validator.js';

export const posCheckoutRouter = Router();

// Enforce authentication, tenant isolation, and POS access
posCheckoutRouter.use(authenticate, tenantContext, requirePermission('pos.use'));

// GET /api/pos/checkout/:transactionId
posCheckoutRouter.get(
  '/:transactionId',
  requirePermission('orders.view'),
  validate({ params: checkoutTransactionParamsSchema }),
  (req, res, next) => posCheckoutController.getTransactionById(req, res, next)
);

// POST /api/pos/checkout/dine-in
posCheckoutRouter.post(
  '/dine-in',
  requirePermission('orders.update'),
  validate({ body: createDineInCheckoutSchema }),
  (req, res, next) => posCheckoutController.createDineInCheckout(req, res, next)
);

// POST /api/pos/checkout/order
posCheckoutRouter.post(
  '/order',
  requirePermission('orders.update'),
  validate({ body: createDirectOrderCheckoutSchema }),
  (req, res, next) => posCheckoutController.createDirectOrderCheckout(req, res, next)
);

// POST /api/pos/checkout/:transactionId/cancel
posCheckoutRouter.post(
  '/:transactionId/cancel',
  requirePermission('orders.update'),
  validate({ params: checkoutTransactionParamsSchema, body: cancelCheckoutSchema }),
  (req, res, next) => posCheckoutController.cancelCheckout(req, res, next)
);

// POST /api/pos/checkout/:transactionId/finalize
posCheckoutRouter.post(
  '/:transactionId/finalize',
  requirePermission('orders.update'),
  validate({ params: checkoutTransactionParamsSchema, body: finalizeCheckoutSchema }),
  (req, res, next) => posCheckoutController.finalizeCheckout(req, res, next)
);

// POST /api/pos/checkout/:transactionId/payments/cash (USD CASH ONLY)
posCheckoutRouter.post(
  '/:transactionId/payments/cash',
  requirePermission('orders.update'),
  validate({ params: cashPaymentParamsSchema, body: collectUsdCashPaymentSchema }),
  (req, res, next) => posPaymentController.collectUsdCashPayment(req, res, next)
);
