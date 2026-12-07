/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '../services/api/errors';
import {
  BackendPosCheckoutTransactionDto,
  cancelCheckoutTransaction,
  centsToUsdNumber,
  centsToUsdString,
  collectUsdCashPayment,
  CollectUsdCashPaymentResult,
  computeRemainingBalanceCents,
  createDineInCheckout,
  createDirectOrderCheckout,
  decimalStringToCents,
  finalizeCheckoutTransaction,
  FinalizeCheckoutResult,
  generateCheckoutIdempotencyKey,
  parseUsdInputToCents,
} from '../services/posCheckoutApi';
import { BackendPosOrderDto, isUuid } from '../services/posOrderApi';

export type CheckoutFlowPhase =
  | 'idle'
  | 'creating_checkout'
  | 'checkout_error'
  | 'ready_for_payment'
  | 'collecting_payment'
  | 'payment_error'
  | 'finalizing'
  | 'finalization_error'
  | 'completed';

export interface PosReceiptItemSnapshot {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface PosCompletedReceipt {
  transactionId: string;
  transactionNumber: string;
  orderNumber: string;
  orderType: string;
  tableName: string | null;
  currency: 'USD';
  method: 'CASH';
  subtotal: number;
  taxAmount: number;
  serviceChargeAmount: number;
  discountAmount: number;
  grossAmount: number;
  amountPaid: number;
  cashReceived: number;
  changeGiven: number;
  paymentSummary: string;
  itemSummary: string | null;
  items: PosReceiptItemSnapshot[];
  paidAt: string;
}

export function buildReceiptItemsSnapshot(
  orderSnapshot: BackendPosOrderDto | null
): PosReceiptItemSnapshot[] {
  if (!orderSnapshot?.items || orderSnapshot.items.length === 0) {
    return [];
  }
  return orderSnapshot.items.map((item) => ({
    id: item.id,
    name: item.productName,
    quantity: item.quantity,
    unitPrice: centsToUsdNumber(decimalStringToCents(item.unitPrice)),
    lineTotal: centsToUsdNumber(decimalStringToCents(item.lineTotal)),
  }));
}

export function buildCompletedReceipt(
  tx: BackendPosCheckoutTransactionDto,
  paymentSnapshot: CollectUsdCashPaymentResult,
  orderSnapshot: BackendPosOrderDto | null
): PosCompletedReceipt {
  const paidAt = paymentSnapshot.payment.paidAt || tx.completedAt || tx.updatedAt;
  return {
    transactionId: tx.id,
    transactionNumber: tx.transactionNumber,
    orderNumber: orderSnapshot?.orderNumber || tx.transactionNumber,
    orderType: tx.orderType,
    tableName: tx.tableName,
    currency: 'USD',
    method: 'CASH',
    subtotal: centsToUsdNumber(decimalStringToCents(tx.subtotal)),
    taxAmount: centsToUsdNumber(decimalStringToCents(tx.taxAmount)),
    serviceChargeAmount: centsToUsdNumber(decimalStringToCents(tx.serviceChargeAmount)),
    discountAmount: centsToUsdNumber(decimalStringToCents(tx.discountAmount)),
    grossAmount: centsToUsdNumber(decimalStringToCents(tx.grossAmount)),
    amountPaid: centsToUsdNumber(decimalStringToCents(tx.amountPaid)),
    cashReceived: centsToUsdNumber(
      decimalStringToCents(paymentSnapshot.payment.cashReceived || tx.amountPaid)
    ),
    changeGiven: centsToUsdNumber(
      decimalStringToCents(paymentSnapshot.payment.changeGiven || '0.00')
    ),
    paymentSummary: tx.paymentSummary,
    itemSummary: tx.itemSummary,
    items: buildReceiptItemsSnapshot(orderSnapshot),
    paidAt,
  };
}

/**
 * Builds a read-only payment snapshot from an already-settled (COMPLETED + PAID)
 * checkout transaction returned by an idempotent replay, so finalization recovery
 * and receipt rendering never trigger a duplicate payment collection.
 */
export function buildSettledPaymentSnapshotFromTransaction(
  tx: BackendPosCheckoutTransactionDto
): CollectUsdCashPaymentResult {
  const paidStr = tx.amountPaid || tx.grossAmount;
  return {
    payment: {
      id: `settled-${tx.id}`,
      transactionId: tx.id,
      cashierId: tx.cashier?.id ?? null,
      method: 'CASH',
      status: 'SUCCESS',
      currency: 'USD',
      amount: paidStr,
      tenderCurrency: 'USD',
      tenderAmount: paidStr,
      exchangeRate: '1.000000',
      cashReceived: paidStr,
      changeGiven: '0.00',
      roundingAdjustment: '0.00',
      idempotencyKey: null,
      paidAt: tx.completedAt || tx.updatedAt,
      createdAt: tx.createdAt,
    },
    transaction: {
      id: tx.id,
      transactionNumber: tx.transactionNumber,
      sessionId: tx.sessionId,
      directOrderId: tx.directOrderId,
      orderType: tx.orderType,
      currency: tx.currency,
      subtotal: tx.subtotal,
      taxAmount: tx.taxAmount,
      serviceChargeAmount: tx.serviceChargeAmount,
      discountAmount: tx.discountAmount,
      grossAmount: tx.grossAmount,
      amountPaid: tx.amountPaid,
      writeOffAmount: tx.writeOffAmount,
      remainingBalance: '0.00',
      paymentStatus: tx.paymentStatus,
      status: tx.status,
      isSplitPayment: tx.isSplitPayment,
      paymentSummary: tx.paymentSummary,
      completedAt: tx.completedAt,
    },
    idempotentReplay: true,
  };
}

export interface UsePosCheckoutOptions {
  onFinalized?: (result: FinalizeCheckoutResult, receipt: PosCompletedReceipt) => Promise<void> | void;
  onCheckoutCancelled?: () => Promise<void> | void;
}

export interface UsePosCheckoutResult {
  phase: CheckoutFlowPhase;
  targetOrder: BackendPosOrderDto | null;
  transaction: BackendPosCheckoutTransactionDto | null;
  paymentResult: CollectUsdCashPaymentResult | null;
  finalizationResult: FinalizeCheckoutResult | null;
  completedReceipt: PosCompletedReceipt | null;
  remainingBalanceCents: number;
  error: string | null;
  isBusy: boolean;
  isCancellingCheckout: boolean;
  startCheckout: (order: BackendPosOrderDto) => Promise<void>;
  retryCheckout: () => Promise<void>;
  submitUsdCashPayment: (cashReceivedInput: string) => Promise<void>;
  retryFinalization: () => Promise<void>;
  cancelUnpaidCheckout: () => Promise<boolean>;
  resetCheckout: () => void;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (isApiError(err)) {
    return err.message;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

export function usePosCheckout({
  onFinalized,
  onCheckoutCancelled,
}: UsePosCheckoutOptions = {}): UsePosCheckoutResult {
  const [phase, setPhase] = useState<CheckoutFlowPhase>('idle');
  const [targetOrder, setTargetOrder] = useState<BackendPosOrderDto | null>(null);
  const [transaction, setTransaction] = useState<BackendPosCheckoutTransactionDto | null>(null);
  const [paymentResult, setPaymentResult] = useState<CollectUsdCashPaymentResult | null>(null);
  const [finalizationResult, setFinalizationResult] = useState<FinalizeCheckoutResult | null>(null);
  const [completedReceiptSnapshot, setCompletedReceiptSnapshot] =
    useState<PosCompletedReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCancellingCheckout, setIsCancellingCheckout] = useState<boolean>(false);

  const inFlightRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const checkoutKeyRef = useRef<string>(generateCheckoutIdempotencyKey());
  const paymentKeyRef = useRef<string>(generateCheckoutIdempotencyKey());
  const paymentSignatureRef = useRef<string | null>(null);
  const finalizeKeyRef = useRef<string>(generateCheckoutIdempotencyKey());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const executeFinalize = useCallback(
    async (
      txSnapshot: BackendPosCheckoutTransactionDto,
      paymentSnapshot: CollectUsdCashPaymentResult,
      orderSnapshot: BackendPosOrderDto | null
    ) => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setPhase('finalizing');
      setError(null);

      try {
        const res = await finalizeCheckoutTransaction(txSnapshot.id, {
          idempotencyKey: finalizeKeyRef.current,
        });

        if (!isMountedRef.current) {
          return;
        }

        const mergedTx = res.transaction;
        const receipt = buildCompletedReceipt(mergedTx, paymentSnapshot, orderSnapshot);

        setTransaction(mergedTx);
        setFinalizationResult(res);
        setCompletedReceiptSnapshot(receipt);
        setPhase('completed');
        await onFinalized?.(res, receipt);
      } catch (err: unknown) {
        if (isMountedRef.current) {
          setPhase('finalization_error');
          setError(
            getErrorMessage(
              err,
              'Payment was recorded, but finalizing the order/table failed. Please retry finalization.'
            )
          );
        }
      } finally {
        inFlightRef.current = false;
      }
    },
    [onFinalized]
  );

  const executeCreateCheckout = useCallback(
    async (order: BackendPosOrderDto) => {
      if (inFlightRef.current) {
        return;
      }

      inFlightRef.current = true;
      setPhase('creating_checkout');
      setError(null);

      let settledReplayTx: BackendPosCheckoutTransactionDto | null = null;
      let settledReplayPayment: CollectUsdCashPaymentResult | null = null;

      try {
        const response =
          order.orderType === 'DINE_IN'
            ? await createDineInCheckout({
                sessionId: order.sessionId || '',
                idempotencyKey: checkoutKeyRef.current,
                notes: order.notes,
              })
            : await createDirectOrderCheckout({
                orderId: order.id,
                idempotencyKey: checkoutKeyRef.current,
                notes: order.notes,
              });

        if (!isMountedRef.current) {
          return;
        }

        setTransaction(response.transaction);
        if (
          response.transaction.status === 'COMPLETED' &&
          response.transaction.paymentStatus === 'PAID'
        ) {
          settledReplayTx = response.transaction;
          settledReplayPayment = buildSettledPaymentSnapshotFromTransaction(response.transaction);
          setPaymentResult(settledReplayPayment);
        } else {
          setPhase('ready_for_payment');
        }
      } catch (err: unknown) {
        if (isMountedRef.current) {
          setPhase('checkout_error');
          setError(getErrorMessage(err, 'Failed to create checkout transaction. Please retry.'));
        }
      } finally {
        inFlightRef.current = false;
      }

      if (settledReplayTx && settledReplayPayment && isMountedRef.current) {
        await executeFinalize(settledReplayTx, settledReplayPayment, order);
      }
    },
    [executeFinalize]
  );

  const startCheckout = useCallback(
    async (order: BackendPosOrderDto) => {
      // Never wipe a settled transaction whose finalization is still pending!
      if (phase === 'finalization_error' && transaction && paymentResult) {
        return;
      }

      // Reuse already-active transaction for the exact same checkout target instead of recreating
      if (
        transaction &&
        transaction.status === 'ACTIVE' &&
        !paymentResult &&
        ((order.orderType === 'DINE_IN' &&
          order.sessionId &&
          transaction.sessionId === order.sessionId) ||
          (order.orderType !== 'DINE_IN' && transaction.directOrderId === order.id))
      ) {
        setTargetOrder(order);
        setPhase('ready_for_payment');
        setError(null);
        return;
      }

      setTargetOrder(order);
      setTransaction(null);
      setPaymentResult(null);
      setFinalizationResult(null);
      setCompletedReceiptSnapshot(null);
      setError(null);
      checkoutKeyRef.current = generateCheckoutIdempotencyKey();
      paymentKeyRef.current = generateCheckoutIdempotencyKey();
      paymentSignatureRef.current = null;
      finalizeKeyRef.current = generateCheckoutIdempotencyKey();

      if (order.orderType === 'DINE_IN' && !isUuid(order.sessionId)) {
        setPhase('checkout_error');
        setError('This Dine In order is missing an active table session ID.');
        return;
      }

      await executeCreateCheckout(order);
    },
    [executeCreateCheckout, paymentResult, phase, transaction]
  );

  const retryCheckout = useCallback(async () => {
    if (!targetOrder) {
      return;
    }
    await executeCreateCheckout(targetOrder);
  }, [executeCreateCheckout, targetOrder]);

  const submitUsdCashPayment = useCallback(
    async (cashReceivedInput: string) => {
      if (inFlightRef.current) {
        return;
      }
      if (!transaction) {
        setPhase('checkout_error');
        setError('Checkout transaction is missing. Create checkout before taking payment.');
        return;
      }
      if (paymentResult) {
        // Hard guard: never collect payment twice when paymentResult already exists!
        await executeFinalize(transaction, paymentResult, targetOrder);
        return;
      }

      const remainingCents = computeRemainingBalanceCents(transaction);
      if (remainingCents <= 0) {
        setPhase('payment_error');
        setError('No remaining balance is due on this transaction.');
        return;
      }

      const cashReceivedCents = parseUsdInputToCents(cashReceivedInput);
      if (cashReceivedCents === null) {
        setPhase('payment_error');
        setError('Enter a valid USD cash amount (up to 2 decimal places).');
        return;
      }

      if (cashReceivedCents < remainingCents) {
        setPhase('payment_error');
        setError(
          `Cash received ($${centsToUsdString(cashReceivedCents)}) is less than amount due ($${centsToUsdString(remainingCents)}).`
        );
        return;
      }

      const amountStr = centsToUsdString(remainingCents);
      const cashReceivedStr = centsToUsdString(cashReceivedCents);
      const signature = `${transaction.id}:${amountStr}:${cashReceivedStr}`;

      if (paymentSignatureRef.current !== null && paymentSignatureRef.current !== signature) {
        // New cash tender amount after an earlier failed attempt gets a fresh idempotency key
        paymentKeyRef.current = generateCheckoutIdempotencyKey();
      }
      paymentSignatureRef.current = signature;

      inFlightRef.current = true;
      setPhase('collecting_payment');
      setError(null);

      let collected: CollectUsdCashPaymentResult | null = null;
      let updatedTx: BackendPosCheckoutTransactionDto = transaction;

      try {
        collected = await collectUsdCashPayment(transaction.id, {
          amount: amountStr,
          cashReceived: cashReceivedStr,
          idempotencyKey: paymentKeyRef.current,
        });

        if (!isMountedRef.current) {
          return;
        }

        updatedTx = {
          ...transaction,
          amountPaid: collected.transaction.amountPaid,
          writeOffAmount: collected.transaction.writeOffAmount,
          paymentStatus: collected.transaction.paymentStatus,
          status: collected.transaction.status,
          isSplitPayment: collected.transaction.isSplitPayment,
          paymentSummary: collected.transaction.paymentSummary,
          completedAt: collected.transaction.completedAt,
        };

        setTransaction(updatedTx);
        setPaymentResult(collected);
      } catch (err: unknown) {
        if (isMountedRef.current) {
          setPhase('payment_error');
          setError(getErrorMessage(err, 'Failed to collect USD cash payment. Please retry.'));
        }
      } finally {
        inFlightRef.current = false;
      }

      if (collected && isMountedRef.current) {
        await executeFinalize(updatedTx, collected, targetOrder);
      }
    },
    [executeFinalize, paymentResult, targetOrder, transaction]
  );

  const retryFinalization = useCallback(async () => {
    if (!transaction || !paymentResult) {
      return;
    }
    await executeFinalize(transaction, paymentResult, targetOrder);
  }, [executeFinalize, paymentResult, targetOrder, transaction]);

  const cancelUnpaidCheckout = useCallback(async (): Promise<boolean> => {
    if (inFlightRef.current) {
      return false;
    }
    if (!transaction) {
      setPhase('idle');
      setTargetOrder(null);
      setError(null);
      return true;
    }
    // Completed/paid transactions cannot be cancelled; preserve state for finalization retry
    if (paymentResult || transaction.status === 'COMPLETED' || transaction.paymentStatus === 'PAID') {
      return false;
    }

    inFlightRef.current = true;
    setIsCancellingCheckout(true);
    setError(null);

    try {
      await cancelCheckoutTransaction(transaction.id, {
        reason: 'Cancelled by cashier before payment',
        idempotencyKey: `cancel-${transaction.id}`.slice(0, 64),
      });

      if (!isMountedRef.current) {
        return true;
      }

      setPhase('idle');
      setTransaction(null);
      setPaymentResult(null);
      setFinalizationResult(null);
      setCompletedReceiptSnapshot(null);
      setTargetOrder(null);
      setError(null);
      await onCheckoutCancelled?.();
      return true;
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setError(getErrorMessage(err, 'Failed to cancel active checkout transaction.'));
      }
      return false;
    } finally {
      inFlightRef.current = false;
      if (isMountedRef.current) {
        setIsCancellingCheckout(false);
      }
    }
  }, [onCheckoutCancelled, paymentResult, transaction]);

  const resetCheckout = useCallback(() => {
    setPhase('idle');
    setTargetOrder(null);
    setTransaction(null);
    setPaymentResult(null);
    setFinalizationResult(null);
    setCompletedReceiptSnapshot(null);
    setError(null);
    checkoutKeyRef.current = generateCheckoutIdempotencyKey();
    paymentKeyRef.current = generateCheckoutIdempotencyKey();
    paymentSignatureRef.current = null;
    finalizeKeyRef.current = generateCheckoutIdempotencyKey();
  }, []);

  const remainingBalanceCents = useMemo(() => {
    if (!transaction) {
      return 0;
    }
    return computeRemainingBalanceCents(transaction);
  }, [transaction]);

  const completedReceipt = useMemo<PosCompletedReceipt | null>(() => {
    if (phase !== 'completed') {
      return null;
    }
    if (completedReceiptSnapshot) {
      return completedReceiptSnapshot;
    }
    if (!transaction || !paymentResult) {
      return null;
    }
    return buildCompletedReceipt(transaction, paymentResult, targetOrder);
  }, [completedReceiptSnapshot, paymentResult, phase, targetOrder, transaction]);

  const isBusy =
    phase === 'creating_checkout' ||
    phase === 'collecting_payment' ||
    phase === 'finalizing' ||
    isCancellingCheckout;

  return {
    phase,
    targetOrder,
    transaction,
    paymentResult,
    finalizationResult,
    completedReceipt,
    remainingBalanceCents,
    error,
    isBusy,
    isCancellingCheckout,
    startCheckout,
    retryCheckout,
    submitUsdCashPayment,
    retryFinalization,
    cancelUnpaidCheckout,
    resetCheckout,
  };
}
