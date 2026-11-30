/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  posCheckoutRepository,
  PosCheckoutTransactionRecord,
} from '../repositories/posCheckout.repository.js';
import { NotFoundError } from '../utils/errors.js';
import {
  CancelCheckoutInput,
  CreateDineInCheckoutInput,
  CreateDirectOrderCheckoutInput,
  FinalizeCheckoutInput,
} from '../validators/posCheckout.validator.js';

export interface PosCheckoutTransactionDto {
  id: string;
  transactionNumber: string;
  sessionId: string | null;
  directOrderId: string | null;
  tableName: string | null;
  orderType: string;
  currency: string;
  subtotal: string;
  taxAmount: string;
  serviceChargeAmount: string;
  discountAmount: string;
  grossAmount: string;
  amountPaid: string;
  writeOffAmount: string;
  paymentStatus: string;
  status: string;
  isSplitPayment: boolean;
  paymentSummary: string;
  itemSummary: string | null;
  notes: string | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
  } | null;
  cashier: {
    id: string;
    name: string;
  } | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapCheckoutTransactionDto(
  record: PosCheckoutTransactionRecord
): PosCheckoutTransactionDto {
  return {
    id: record.id,
    transactionNumber: record.transactionNumber,
    sessionId: record.sessionId,
    directOrderId: record.directOrderId,
    tableName: record.tableName,
    orderType: record.orderType,
    currency: record.currency,
    subtotal: record.subtotal.toFixed(2),
    taxAmount: record.taxAmount.toFixed(2),
    serviceChargeAmount: record.serviceChargeAmount.toFixed(2),
    discountAmount: record.discountAmount.toFixed(2),
    grossAmount: record.grossAmount.toFixed(2),
    amountPaid: record.amountPaid.toFixed(2),
    writeOffAmount: record.writeOffAmount.toFixed(2),
    paymentStatus: record.paymentStatus,
    status: record.status,
    isSplitPayment: record.isSplitPayment,
    paymentSummary: record.paymentSummary,
    itemSummary: record.itemSummary,
    notes: record.notes,
    customer: record.customer,
    cashier: record.cashier,
    completedAt: record.completedAt ? record.completedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class PosCheckoutService {
  async getTransactionById(
    restaurantId: string,
    transactionId: string
  ): Promise<PosCheckoutTransactionDto> {
    const record = await posCheckoutRepository.findById(restaurantId, transactionId);
    if (!record) {
      throw new NotFoundError('Checkout transaction not found in this restaurant');
    }
    return mapCheckoutTransactionDto(record);
  }

  async createDineInCheckout(
    restaurantId: string,
    userId: string,
    input: CreateDineInCheckoutInput
  ): Promise<{ transaction: PosCheckoutTransactionDto; idempotentReplay: boolean }> {
    const result = await posCheckoutRepository.createDineInCheckout(restaurantId, userId, input);
    return {
      transaction: mapCheckoutTransactionDto(result.transaction),
      idempotentReplay: result.idempotentReplay,
    };
  }

  async createDirectOrderCheckout(
    restaurantId: string,
    userId: string,
    input: CreateDirectOrderCheckoutInput
  ): Promise<{ transaction: PosCheckoutTransactionDto; idempotentReplay: boolean }> {
    const result = await posCheckoutRepository.createDirectOrderCheckout(
      restaurantId,
      userId,
      input
    );
    return {
      transaction: mapCheckoutTransactionDto(result.transaction),
      idempotentReplay: result.idempotentReplay,
    };
  }

  async cancelCheckout(
    restaurantId: string,
    userId: string,
    transactionId: string,
    input: CancelCheckoutInput
  ): Promise<{
    transaction: PosCheckoutTransactionDto;
    alreadyCancelled: boolean;
    idempotentReplay: boolean;
    message: string;
  }> {
    const result = await posCheckoutRepository.cancelCheckout(
      restaurantId,
      userId,
      transactionId,
      input
    );
    return {
      transaction: mapCheckoutTransactionDto(result.transaction),
      alreadyCancelled: result.alreadyCancelled,
      idempotentReplay: result.idempotentReplay,
      message: result.alreadyCancelled
        ? 'Checkout transaction is already cancelled'
        : 'Checkout transaction cancelled; order(s) reopened for editing',
    };
  }

  async finalizeCheckout(
    restaurantId: string,
    userId: string,
    transactionId: string,
    input: FinalizeCheckoutInput
  ): Promise<{
    transaction: PosCheckoutTransactionDto;
    finalizedOrderIds: string[];
    session: {
      id: string;
      status: string;
      closedAt: string | null;
      paidAmount: string;
    } | null;
    table: {
      id: string;
      status: string;
      isActive: boolean;
      totalAmount: string;
    } | null;
    alreadyFinalized: boolean;
    idempotentReplay: boolean;
  }> {
    const result = await posCheckoutRepository.finalizeCheckout(
      restaurantId,
      userId,
      transactionId,
      input
    );

    return {
      transaction: mapCheckoutTransactionDto(result.transaction),
      finalizedOrderIds: result.finalizedOrderIds,
      session: result.session
        ? {
            id: result.session.id,
            status: result.session.status,
            closedAt: result.session.closedAt ? result.session.closedAt.toISOString() : null,
            paidAmount: result.session.paidAmount.toFixed(2),
          }
        : null,
      table: result.table
        ? {
            id: result.table.id,
            status: result.table.status,
            isActive: result.table.isActive,
            totalAmount: result.table.totalAmount.toFixed(2),
          }
        : null,
      alreadyFinalized: result.alreadyFinalized,
      idempotentReplay: result.idempotentReplay,
    };
  }
}

export const posCheckoutService = new PosCheckoutService();
