/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextFunction, Request, Response } from 'express';
import { posPaymentService } from '../services/posPayment.service.js';
import { CollectUsdCashPaymentInput } from '../validators/posPayment.validator.js';

export class PosPaymentController {
  /**
   * POST /api/pos/checkout/:transactionId/payments/cash
   */
  async collectUsdCashPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restaurantId = req.restaurantId!;
      const userId = req.user!.id;
      const body = req.body as CollectUsdCashPaymentInput;

      const result = await posPaymentService.collectUsdCashPayment(
        restaurantId,
        userId,
        req.params.transactionId,
        body
      );

      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
}

export const posPaymentController = new PosPaymentController();
