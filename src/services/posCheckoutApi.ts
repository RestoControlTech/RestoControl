/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiClient } from './api/client';
import { ApiError } from './api/errors';
import { isUuid } from './posOrderApi';

export interface BackendPosCheckoutTransactionDto {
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

export interface BackendPosPaymentDto {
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

export interface BackendCashPaymentTransactionSummaryDto {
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
}

export interface CreateDineInCheckoutPayload {
  sessionId: string;
  idempotencyKey?: string;
  notes?: string | null;
}

export interface CreateDirectOrderCheckoutPayload {
  orderId: string;
  idempotencyKey?: string;
  notes?: string | null;
}

export interface CancelCheckoutPayload {
  reason?: string | null;
  idempotencyKey?: string;
}

export interface CollectUsdCashPaymentPayload {
  amount: string;
  cashReceived: string;
  idempotencyKey?: string;
}

export interface FinalizeCheckoutPayload {
  idempotencyKey?: string;
}

export interface CheckoutTransactionResponse {
  transaction: BackendPosCheckoutTransactionDto;
  idempotentReplay: boolean;
}

export interface CancelCheckoutResponse {
  transaction: BackendPosCheckoutTransactionDto;
  alreadyCancelled: boolean;
  idempotentReplay: boolean;
  message: string;
}

export interface CollectUsdCashPaymentResult {
  payment: BackendPosPaymentDto;
  transaction: BackendCashPaymentTransactionSummaryDto;
  idempotentReplay: boolean;
}

export interface FinalizeCheckoutResult {
  transaction: BackendPosCheckoutTransactionDto;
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
}

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}

const POSITIVE_USD_INPUT_REGEX = /^\d+(\.\d{1,2})?$/;

/**
 * Generates an idempotency key safe for backend 64-char max schemas.
 */
export function generateCheckoutIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Converts a PostgreSQL decimal string (e.g. "14.30") into exact integer cents.
 */
export function decimalStringToCents(value: string | number | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }
  const raw = typeof value === 'number' ? value.toFixed(2) : value.trim();
  if (!raw) {
    return 0;
  }
  const isNeg = raw.startsWith('-');
  const unsigned = isNeg ? raw.slice(1) : raw;
  const [whole = '0', frac = ''] = unsigned.split('.');
  const parsedWhole = Number.parseInt(whole || '0', 10);
  const parsedFrac = Number.parseInt(frac.slice(0, 2).padEnd(2, '0'), 10);
  if (!Number.isFinite(parsedWhole) || !Number.isFinite(parsedFrac)) {
    return 0;
  }
  const cents = parsedWhole * 100 + parsedFrac;
  return isNeg ? -cents : cents;
}

/**
 * Parses a positive USD cashier input (up to 2 decimal places) into exact integer cents.
 */
export function parseUsdInputToCents(value: string | number): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    const raw = value.toFixed(2);
    return decimalStringToCents(raw);
  }
  const trimmed = value.trim();
  if (!trimmed || !POSITIVE_USD_INPUT_REGEX.test(trimmed)) {
    return null;
  }
  const [whole, frac = ''] = trimmed.split('.');
  if (whole.length > 10) {
    return null;
  }
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return null;
  }
  return cents;
}

export function centsToUsdString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${whole}.${String(frac).padStart(2, '0')}`;
}

export function centsToUsdNumber(cents: number): number {
  return cents / 100;
}

export function computeRemainingBalanceCents(
  tx: Pick<BackendPosCheckoutTransactionDto, 'grossAmount' | 'amountPaid' | 'writeOffAmount'>
): number {
  const gross = decimalStringToCents(tx.grossAmount);
  const paid = decimalStringToCents(tx.amountPaid);
  const writeOff = decimalStringToCents(tx.writeOffAmount);
  return Math.max(0, gross - paid - writeOff);
}

function assertValidResponse<T>(
  response: ApiEnvelope<T> | undefined,
  guard: (data: T) => boolean,
  actionLabel: string
): T {
  if (!response?.success || !response.data || !guard(response.data)) {
    throw new ApiError({
      message: `Unexpected response format received while ${actionLabel}.`,
      status: 200,
      code: 'INVALID_RESPONSE',
      category: 'UNEXPECTED_RESPONSE',
    });
  }
  return response.data;
}

/**
 * GET /api/pos/checkout/:transactionId
 */
export async function getCheckoutTransaction(
  transactionId: string
): Promise<BackendPosCheckoutTransactionDto> {
  if (!isUuid(transactionId)) {
    throw new ApiError({
      message: 'Invalid checkout transaction ID.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }
  const response = await apiClient.get<ApiEnvelope<{ transaction: BackendPosCheckoutTransactionDto }>>(
    `/pos/checkout/${transactionId}`
  );
  const data = assertValidResponse(response, (d) => Boolean(d.transaction?.id), 'loading checkout transaction');
  return data.transaction;
}

/**
 * POST /api/pos/checkout/dine-in
 */
export async function createDineInCheckout(
  payload: CreateDineInCheckoutPayload
): Promise<CheckoutTransactionResponse> {
  if (!isUuid(payload.sessionId)) {
    throw new ApiError({
      message: 'A valid active table session is required for Dine In checkout.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  const body = {
    sessionId: payload.sessionId,
    ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
    ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
  };

  const response = await apiClient.post<ApiEnvelope<CheckoutTransactionResponse>>(
    '/pos/checkout/dine-in',
    body
  );
  return assertValidResponse(
    response,
    (d) => Boolean(d.transaction?.id),
    'creating dine-in checkout'
  );
}

/**
 * POST /api/pos/checkout/order
 * Used for TAKEAWAY and DELIVERY direct orders.
 */
export async function createDirectOrderCheckout(
  payload: CreateDirectOrderCheckoutPayload
): Promise<CheckoutTransactionResponse> {
  if (!isUuid(payload.orderId)) {
    throw new ApiError({
      message: 'A valid persisted order ID is required for checkout.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  const body = {
    orderId: payload.orderId,
    ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
    ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
  };

  const response = await apiClient.post<ApiEnvelope<CheckoutTransactionResponse>>(
    '/pos/checkout/order',
    body
  );
  return assertValidResponse(
    response,
    (d) => Boolean(d.transaction?.id),
    'creating order checkout'
  );
}

/**
 * POST /api/pos/checkout/:transactionId/cancel
 * Cancels an unpaid ACTIVE checkout transaction so frozen orders become editable again.
 */
export async function cancelCheckoutTransaction(
  transactionId: string,
  payload: CancelCheckoutPayload = {}
): Promise<CancelCheckoutResponse> {
  if (!isUuid(transactionId)) {
    throw new ApiError({
      message: 'Invalid checkout transaction ID.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  const body = {
    ...(payload.reason?.trim() ? { reason: payload.reason.trim() } : {}),
    ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
  };

  const response = await apiClient.post<ApiEnvelope<CancelCheckoutResponse>>(
    `/pos/checkout/${transactionId}/cancel`,
    body
  );
  return assertValidResponse(
    response,
    (d) => Boolean(d.transaction?.id),
    'cancelling checkout transaction'
  );
}

/**
 * POST /api/pos/checkout/:transactionId/payments/cash
 * USD Cash ONLY. Enforces CASH/USD payload and cashReceived >= amount before network call.
 */
export async function collectUsdCashPayment(
  transactionId: string,
  payload: CollectUsdCashPaymentPayload
): Promise<CollectUsdCashPaymentResult> {
  if (!isUuid(transactionId)) {
    throw new ApiError({
      message: 'Invalid checkout transaction ID.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  const amountCents = parseUsdInputToCents(payload.amount);
  const cashReceivedCents = parseUsdInputToCents(payload.cashReceived);
  if (amountCents === null || cashReceivedCents === null) {
    throw new ApiError({
      message: 'Amount and cash received must be valid positive USD values (max 2 decimal places).',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }
  if (cashReceivedCents < amountCents) {
    throw new ApiError({
      message: 'Cash received must be greater than or equal to the amount due.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  const body = {
    amount: centsToUsdString(amountCents),
    cashReceived: centsToUsdString(cashReceivedCents),
    method: 'CASH' as const,
    currency: 'USD' as const,
    ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
  };

  const response = await apiClient.post<ApiEnvelope<CollectUsdCashPaymentResult>>(
    `/pos/checkout/${transactionId}/payments/cash`,
    body
  );
  return assertValidResponse(
    response,
    (d) => Boolean(d.payment?.id && d.transaction?.id),
    'collecting USD cash payment'
  );
}

/**
 * POST /api/pos/checkout/:transactionId/finalize
 */
export async function finalizeCheckoutTransaction(
  transactionId: string,
  payload: FinalizeCheckoutPayload = {}
): Promise<FinalizeCheckoutResult> {
  if (!isUuid(transactionId)) {
    throw new ApiError({
      message: 'Invalid checkout transaction ID.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  const body = {
    ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
  };

  const response = await apiClient.post<ApiEnvelope<FinalizeCheckoutResult>>(
    `/pos/checkout/${transactionId}/finalize`,
    body
  );
  return assertValidResponse(
    response,
    (d) => Boolean(d.transaction?.id),
    'finalizing checkout transaction'
  );
}
