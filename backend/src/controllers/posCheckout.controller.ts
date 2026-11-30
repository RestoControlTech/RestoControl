/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { NextFunction, Request, Response } from 'express';
import { posCheckoutService } from '../services/posCheckout.service.js';
import {
  CancelCheckoutInput,
  CreateDineInCheckoutInput,
  CreateDirectOrderCheckoutInput,
  FinalizeCheckoutInput,
} from '../validators/posCheckout.validator.js';

export class PosCheckoutController {
  /**
   * GET /api/pos/checkout/:transactionId
   */
  async getTransactionById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restaurantId = req.restaurantId!;
      const transaction = await posCheckoutService.getTransactionById(
        restaurantId,
        req.params.transactionId
      );

      res.status(200).json({
        success: true,
        data: { transaction },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/pos/checkout/dine-in
   */
  async createDineInCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restaurantId = req.restaurantId!;
      const userId = req.user!.id;
      const body = req.body as CreateDineInCheckoutInput;
      const result = await posCheckoutService.createDineInCheckout(restaurantId, userId, body);

      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/pos/checkout/order
   */
  async createDirectOrderCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restaurantId = req.restaurantId!;
      const userId = req.user!.id;
      const body = req.body as CreateDirectOrderCheckoutInput;
      const result = await posCheckoutService.createDirectOrderCheckout(restaurantId, userId, body);

      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/pos/checkout/:transactionId/cancel
   */
  async cancelCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restaurantId = req.restaurantId!;
      const userId = req.user!.id;
      const body = (req.body || {}) as CancelCheckoutInput;
      const result = await posCheckoutService.cancelCheckout(
        restaurantId,
        userId,
        req.params.transactionId,
        body
      );

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/pos/checkout/:transactionId/finalize
   */
  async finalizeCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const restaurantId = req.restaurantId!;
      const userId = req.user!.id;
      const body = (req.body || {}) as FinalizeCheckoutInput;
      const result = await posCheckoutService.finalizeCheckout(
        restaurantId,
        userId,
        req.params.transactionId,
        body
      );

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
}

export const posCheckoutController = new PosCheckoutController();
