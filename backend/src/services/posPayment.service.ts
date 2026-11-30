/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PosPaymentRecord, posPaymentRepository } from '../repositories/posPayment.repository.js';
import { PosCheckoutTransactionRecord } from '../repositories/posCheckout.repository.js';
import { CollectUsdCashPaymentInput } from '../validators/posPayment.validator.js';

export interface PosPaymentDto {
  id: string;
  transactionId: string;
  cashierId: string | null;
  method: string;
  status: string;
  currency: string;
  amount: string;
  tenderCurrency: string;
  tenderAmount: string;
  exchangeRate: string;
  cashReceived: string | null;
  changeGiven: string | null;
  roundingAdjustment: string;
  idempotencyKey: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface CollectCashPaymentResponseDto {
  payment: PosPaymentDto;
  transaction: {
    id: string;
    transactionNumber: string;
    sessionId: string | null;
    directOrderId: string | null;
    orderType: string;
    currency: string;
    subtotal: string;
    taxAmount: string;
    serviceChargeAmount: string;
    discountAmount: string;
    grossAmount: string;
    amountPaid: string;
    writeOffAmount: string;
    remainingBalance: string;
    paymentStatus: string;
    status: string;
    isSplitPayment: boolean;
    paymentSummary: string;
    completedAt: string | null;
  };
  idempotentReplay: boolean;
}

function mapPaymentDto(record: PosPaymentRecord): PosPaymentDto {
  return {
    id: record.id,
    transactionId: record.transactionId,
    cashierId: record.processedById,
    method: record.method,
    status: record.status,
    currency: record.currency,
    amount: record.amount.toFixed(2),
    tenderCurrency: record.tenderCurrency,
    tenderAmount: record.tenderAmount.toFixed(2),
    exchangeRate: record.exchangeRate.toFixed(4),
    cashReceived: record.cashReceived ? record.cashReceived.toFixed(2) : null,
    changeGiven: record.changeGiven ? record.changeGiven.toFixed(2) : null,
    roundingAdjustment: record.roundingAdjustment.toFixed(2),
    idempotencyKey: record.idempotencyKey,
    paidAt: record.paidAt ? record.paidAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}

function mapTransactionSummary(
  tx: PosCheckoutTransactionRecord,
  remainingBalance: string
): CollectCashPaymentResponseDto['transaction'] {
  return {
    id: tx.id,
    transactionNumber: tx.transactionNumber,
    sessionId: tx.sessionId,
    directOrderId: tx.directOrderId,
    orderType: tx.orderType,
    currency: tx.currency,
    subtotal: tx.subtotal.toFixed(2),
    taxAmount: tx.taxAmount.toFixed(2),
    serviceChargeAmount: tx.serviceChargeAmount.toFixed(2),
    discountAmount: tx.discountAmount.toFixed(2),
    grossAmount: tx.grossAmount.toFixed(2),
    amountPaid: tx.amountPaid.toFixed(2),
    writeOffAmount: tx.writeOffAmount.toFixed(2),
    remainingBalance,
    paymentStatus: tx.paymentStatus,
    status: tx.status,
    isSplitPayment: tx.isSplitPayment,
    paymentSummary: tx.paymentSummary,
    completedAt: tx.completedAt ? tx.completedAt.toISOString() : null,
  };
}

export class PosPaymentService {
  async collectUsdCashPayment(
    restaurantId: string,
    userId: string,
    transactionId: string,
    input: CollectUsdCashPaymentInput
  ): Promise<CollectCashPaymentResponseDto> {
    const result = await posPaymentRepository.collectUsdCashPayment(
      restaurantId,
      userId,
      transactionId,
      input
    );

    return {
      payment: mapPaymentDto(result.payment),
      transaction: mapTransactionSummary(result.transaction, result.remainingBalance),
      idempotentReplay: result.idempotentReplay,
    };
  }
}

export const posPaymentService = new PosPaymentService();
