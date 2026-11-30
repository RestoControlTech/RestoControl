/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  CreditCard,
  Loader2,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { UsePosCheckoutResult } from '../../hooks/usePosCheckout';
import {
  centsToUsdNumber,
  centsToUsdString,
  decimalStringToCents,
} from '../../services/posCheckoutApi';
import { OrderDraft } from '../../types';
import { formatPrice } from '../../utils/format';
import { Badge, Button, Modal } from '../ui';
import {
  buildUsdQuickBillOptions,
  canSubmitPaymentAction,
  evaluateCashInputState,
} from './paymentModalUtils';

export interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderDraft: OrderDraft;
  checkout: UsePosCheckoutResult;
  restaurantName?: string;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  onClose,
  orderDraft,
  checkout,
  restaurantName,
}) => {
  const [cashReceived, setCashReceived] = useState<string>('');
  const [validationTriggered, setValidationTriggered] = useState<boolean>(false);
  const [unsupportedNotice, setUnsupportedNotice] = useState<string | null>(null);
  const cashInputRef = useRef<HTMLInputElement>(null);

  const {
    phase,
    transaction,
    paymentResult,
    completedReceipt,
    remainingBalanceCents,
    error,
    isBusy,
    isCancellingCheckout,
    retryCheckout,
    submitUsdCashPayment,
    retryFinalization,
    cancelUnpaidCheckout,
    resetCheckout,
  } = checkout;

  // Reset cashier cash input whenever modal opens cleanly for a new unpaid checkout
  useEffect(() => {
    if (isOpen && phase !== 'finalization_error' && phase !== 'completed') {
      setCashReceived('');
      setValidationTriggered(false);
      setUnsupportedNotice(null);
    }
  }, [isOpen, phase]);

  // Auto-focus USD cash input once checkout is ready for payment entry
  useEffect(() => {
    if (isOpen && (phase === 'ready_for_payment' || phase === 'payment_error')) {
      const timer = setTimeout(() => {
        cashInputRef.current?.focus();
      }, 20);
      return () => clearTimeout(timer);
    }
  }, [isOpen, phase]);

  const dueUsd = centsToUsdNumber(remainingBalanceCents);
  const dueUsdStr = centsToUsdString(remainingBalanceCents);

  const quickBills = useMemo(
    () => buildUsdQuickBillOptions(remainingBalanceCents),
    [remainingBalanceCents]
  );

  const cashEval = useMemo(
    () => evaluateCashInputState(cashReceived, remainingBalanceCents, validationTriggered),
    [cashReceived, remainingBalanceCents, validationTriggered]
  );

  const canConfirmCashPayment = canSubmitPaymentAction({
    phase,
    hasTransaction: Boolean(transaction),
    hasRecordedPayment: Boolean(paymentResult),
    isBusy,
    isCashValidForSubmit: cashEval.isValidForSubmit,
  });

  const handleCashInputChange = (value: string) => {
    setCashReceived(value);
    setUnsupportedNotice(null);
    // Avoid flashing validation errors mid-typing; re-evaluate on blur, quick bill, or submit
    if (validationTriggered) {
      setValidationTriggered(false);
    }
  };

  const handleQuickBillSelect = (value: string) => {
    if (isBusy) {
      return;
    }
    setCashReceived(value);
    setUnsupportedNotice(null);
    setValidationTriggered(true);
    cashInputRef.current?.focus();
  };

  const handleSubmitCashForm = (e: React.FormEvent) => {
    e.preventDefault();
    setUnsupportedNotice(null);
    setValidationTriggered(true);

    if (!canConfirmCashPayment) {
      cashInputRef.current?.focus();
      return;
    }

    void submitUsdCashPayment(cashReceived);
  };

  const handleCloseOrCancel = async () => {
    if (isBusy) {
      return;
    }
    if (phase === 'completed') {
      resetCheckout();
      onClose();
      return;
    }
    if (phase === 'finalization_error') {
      // Preserve settled payment + transactionId so cashier can retry finalization
      onClose();
      return;
    }
    if (transaction && !paymentResult && transaction.status === 'ACTIVE') {
      const cancelled = await cancelUnpaidCheckout();
      if (cancelled) {
        onClose();
      }
      return;
    }
    resetCheckout();
    onClose();
  };

  const handleNewOrder = () => {
    resetCheckout();
    onClose();
  };

  const subtotalUsd = transaction
    ? centsToUsdNumber(decimalStringToCents(transaction.subtotal))
    : orderDraft.subtotal;
  const taxUsd = transaction
    ? centsToUsdNumber(decimalStringToCents(transaction.taxAmount))
    : orderDraft.tax || 0;
  const serviceChargeUsd = transaction
    ? centsToUsdNumber(decimalStringToCents(transaction.serviceChargeAmount))
    : orderDraft.serviceCharge || 0;
  const discountUsd = transaction
    ? centsToUsdNumber(decimalStringToCents(transaction.discountAmount))
    : 0;
  const grossUsd = transaction ? centsToUsdNumber(decimalStringToCents(transaction.grossAmount)) : dueUsd;

  const modalTitle =
    phase === 'completed'
      ? 'Payment Completed'
      : phase === 'finalization_error'
        ? 'Finalization Pending'
        : 'POS Checkout & USD Cash Payment';

  const modalSubtitle =
    phase === 'completed'
      ? `Settled in PostgreSQL · ${completedReceipt?.transactionNumber || ''}`
      : transaction
        ? `${transaction.transactionNumber} · ${transaction.tableName || transaction.orderType}`
        : `${orderDraft.tableName || orderDraft.orderType || 'Order'}`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => void handleCloseOrCancel()}
      title={modalTitle}
      subtitle={modalSubtitle}
      maxWidth="lg"
    >
      {phase === 'completed' && completedReceipt ? (
        /* ==================== COMPLETED & FINALIZED RECEIPT ==================== */
        <div id="payment-success-view" className="space-y-6 py-2">
          <div className="text-center space-y-3 no-print">
            <div className="w-16 h-16 rounded-3xl bg-emerald-50 border-2 border-emerald-100 flex items-center justify-center text-emerald-600 mx-auto shadow-sm">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div>
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                Payment Confirmed &amp; Finalized
              </span>
              <h2 className="text-3xl font-black text-slate-900 tracking-tight mt-1 tabular-nums">
                {formatPrice(completedReceipt.grossAmount)}
              </h2>
              <p className="text-xs text-slate-400 font-bold mt-0.5">
                Paid via {completedReceipt.method} ({completedReceipt.currency}) ·{' '}
                {completedReceipt.transactionNumber}
              </p>
            </div>
          </div>

          {/* Printable Receipt Summary Card */}
          <div
            id="printable-receipt"
            className="bg-slate-50 border border-slate-100 rounded-2xl p-5 space-y-3 font-mono text-xs select-text"
          >
            <div className="text-center border-b border-dashed border-slate-300 pb-2 space-y-0.5">
              <h3 className="font-sans font-black text-sm text-slate-900 tracking-tight uppercase">
                {restaurantName?.trim() || 'RestoControl POS'}
              </h3>
              <p className="text-[10px] text-slate-500 font-sans">Official Payment Receipt</p>
            </div>

            <div className="space-y-1 text-[11px] border-b border-dashed border-slate-300 pb-2.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Transaction:</span>
                <span className="font-extrabold text-slate-900 text-right">
                  {completedReceipt.transactionNumber}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Order Ref:</span>
                <span className="font-extrabold text-slate-900 text-right">
                  {completedReceipt.orderNumber}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Order Type:</span>
                <span className="font-extrabold text-slate-800 text-right">
                  {completedReceipt.orderType}
                </span>
              </div>
              {completedReceipt.tableName && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Table:</span>
                  <span className="font-extrabold text-slate-800 text-right">
                    {completedReceipt.tableName}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Payment Method:</span>
                <span className="font-extrabold text-slate-800 text-right">
                  {completedReceipt.method} ({completedReceipt.currency})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Date/Time:</span>
                <span className="text-right">
                  {new Date(completedReceipt.paidAt).toLocaleString()}
                </span>
              </div>
            </div>

            {/* Itemized Receipt Line Items */}
            {completedReceipt.items.length > 0 ? (
              <div
                data-testid="receipt-itemized-list"
                className="space-y-1.5 border-b border-dashed border-slate-300 pb-2.5"
              >
                <div className="grid grid-cols-12 gap-1 font-bold text-[10px] uppercase text-slate-400 pb-1 border-b border-slate-200/70">
                  <div className="col-span-5">Item</div>
                  <div className="col-span-2 text-center">Qty</div>
                  <div className="col-span-2 text-right">Price</div>
                  <div className="col-span-3 text-right">Total</div>
                </div>
                {completedReceipt.items.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="grid grid-cols-12 gap-1 items-start text-[11px] leading-snug"
                  >
                    <div className="col-span-5 font-bold text-slate-900 break-words whitespace-normal pr-1">
                      {item.name}
                    </div>
                    <div className="col-span-2 text-center font-bold text-slate-600 tabular-nums">
                      x{item.quantity}
                    </div>
                    <div className="col-span-2 text-right text-slate-500 tabular-nums">
                      {formatPrice(item.unitPrice)}
                    </div>
                    <div className="col-span-3 text-right font-bold text-slate-900 tabular-nums">
                      {formatPrice(item.lineTotal)}
                    </div>
                  </div>
                ))}
                {completedReceipt.itemSummary &&
                  completedReceipt.subtotal -
                    completedReceipt.items.reduce((sum, i) => sum + i.lineTotal, 0) >
                    0.005 && (
                    <p className="pt-1.5 text-[10px] text-slate-500 font-sans leading-snug">
                      Full session items: {completedReceipt.itemSummary}
                    </p>
                  )}
              </div>
            ) : completedReceipt.itemSummary ? (
              <div className="text-[11px] text-slate-700 border-b border-dashed border-slate-300 pb-2.5">
                <span className="text-[10px] uppercase text-slate-400 font-bold block mb-1">
                  Items Summary
                </span>
                <p className="font-sans font-semibold leading-relaxed">
                  {completedReceipt.itemSummary}
                </p>
              </div>
            ) : null}

            <div className="space-y-1 text-[11px]">
              <div className="flex justify-between font-bold text-slate-600">
                <span>Subtotal:</span>
                <span className="tabular-nums">{formatPrice(completedReceipt.subtotal)}</span>
              </div>
              <div className="flex justify-between font-bold text-slate-600">
                <span>Tax:</span>
                <span className="tabular-nums">{formatPrice(completedReceipt.taxAmount)}</span>
              </div>
              <div className="flex justify-between font-bold text-slate-600">
                <span>Service Charge:</span>
                <span className="tabular-nums">
                  {formatPrice(completedReceipt.serviceChargeAmount)}
                </span>
              </div>
              {completedReceipt.discountAmount > 0 && (
                <div className="flex justify-between font-bold text-emerald-700">
                  <span>Discount:</span>
                  <span className="tabular-nums">
                    -{formatPrice(completedReceipt.discountAmount)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-black text-slate-900 pt-1 border-t border-slate-200">
                <span>TOTAL:</span>
                <span className="tabular-nums">{formatPrice(completedReceipt.grossAmount)}</span>
              </div>

              <div className="border-t border-dashed border-slate-200 pt-1.5 flex justify-between font-bold text-slate-600">
                <span>Amount Paid:</span>
                <span className="font-black text-slate-900 tabular-nums">
                  {formatPrice(completedReceipt.amountPaid)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-slate-600">
                <span>Cash Received ({completedReceipt.currency}):</span>
                <span className="font-black text-slate-900 tabular-nums">
                  {formatPrice(completedReceipt.cashReceived)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-emerald-700">
                <span>Change Returned:</span>
                <span className="font-black text-emerald-600 text-sm tabular-nums">
                  {formatPrice(completedReceipt.changeGiven)}
                </span>
              </div>
            </div>

            <div className="text-center text-[10px] text-slate-400 font-sans border-t border-dashed border-slate-300 pt-2">
              <p>Thank you for your visit!</p>
              <p className="mt-0.5">Transaction saved to sales history.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 no-print">
            <Button
              variant="outline"
              size="md"
              onClick={() => window.print()}
              icon={<Printer className="w-4 h-4" />}
            >
              Print Receipt
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={handleNewOrder}
              iconRight={<RotateCcw className="w-4 h-4" />}
            >
              New Order
            </Button>
            <Button variant="secondary" size="md" onClick={handleNewOrder}>
              Back to POS
            </Button>
          </div>
        </div>
      ) : phase === 'creating_checkout' ? (
        /* ==================== CREATING CHECKOUT ==================== */
        <div className="py-10 text-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-orange-600 mx-auto" />
          <div>
            <p className="text-sm font-black text-slate-900">Creating Checkout Transaction...</p>
            <p className="text-xs text-slate-500 font-medium mt-1">
              Calculating authoritative totals in PostgreSQL and freezing bill items.
            </p>
          </div>
        </div>
      ) : phase === 'checkout_error' ? (
        /* ==================== CHECKOUT CREATION FAILED ==================== */
        <div className="space-y-5 py-2">
          <div className="flex items-start gap-3 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-black text-sm">Unable to Start Checkout</p>
              <p className="leading-relaxed">{error || 'Checkout transaction could not be created.'}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Button variant="secondary" size="md" onClick={() => void handleCloseOrCancel()}>
              Close
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => void retryCheckout()}
              icon={<RefreshCw className="w-4 h-4" />}
            >
              Retry Checkout
            </Button>
          </div>
        </div>
      ) : phase === 'finalizing' || phase === 'finalization_error' ? (
        /* ==================== FINALIZATION / RECOVERY STATE ==================== */
        <div className="space-y-5 py-2">
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
            <div className="flex items-center gap-2 text-emerald-800 text-xs font-black">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>USD Cash Payment Recorded — Do Not Collect Again</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-bold text-emerald-900">
              <div>
                Transaction:{' '}
                <span className="font-black">{transaction?.transactionNumber}</span>
              </div>
              <div className="text-right">
                Paid: <span className="font-black">{formatPrice(grossUsd)}</span>
              </div>
              {paymentResult?.payment.cashReceived && (
                <div>
                  Received:{' '}
                  <span className="font-black">${paymentResult.payment.cashReceived}</span>
                </div>
              )}
              {paymentResult?.payment.changeGiven && (
                <div className="text-right">
                  Change:{' '}
                  <span className="font-black">${paymentResult.payment.changeGiven}</span>
                </div>
              )}
            </div>
          </div>

          {phase === 'finalizing' ? (
            <div className="py-6 text-center space-y-2.5">
              <Loader2 className="w-7 h-7 animate-spin text-orange-600 mx-auto" />
              <p className="text-xs font-extrabold text-slate-700">
                Finalizing order(s) and releasing table session...
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-black">Finalization Failed After Payment</p>
                  <p className="leading-snug">
                    {error ||
                      'The cash payment succeeded, but closing the order/table failed. Retry finalization safely without charging again.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Button variant="secondary" size="md" onClick={onClose}>
                  Close (Keep Pending)
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void retryFinalization()}
                  icon={<RefreshCw className="w-4 h-4" />}
                >
                  Retry Finalization
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        /* ==================== READY / COLLECTING USD CASH PAYMENT ==================== */
        <form id="payment-checkout-view" onSubmit={handleSubmitCashForm} className="space-y-4">
          {/* Authoritative Backend Checkout Summary Card */}
          <div className="bg-slate-50/80 border border-slate-100 rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Receipt className="w-4 h-4 text-orange-500 shrink-0" />
                <span className="font-extrabold text-slate-700 truncate">
                  {transaction?.transactionNumber || 'Checkout Summary'}
                </span>
              </div>
              <Badge variant="orange" size="xs">
                {transaction?.tableName || transaction?.orderType || orderDraft.tableName || 'Order'}
              </Badge>
            </div>

            {transaction?.itemSummary && (
              <p className="text-[11px] font-semibold text-slate-500 leading-snug">
                {transaction.itemSummary}
              </p>
            )}

            <div className="space-y-1 text-xs font-bold text-slate-600">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums font-black text-slate-800">
                  {formatPrice(subtotalUsd)}
                </span>
              </div>
              {taxUsd > 0 && (
                <div className="flex justify-between">
                  <span>Tax</span>
                  <span className="tabular-nums text-slate-800">{formatPrice(taxUsd)}</span>
                </div>
              )}
              {serviceChargeUsd > 0 && (
                <div className="flex justify-between">
                  <span>Service Charge</span>
                  <span className="tabular-nums text-slate-800">
                    {formatPrice(serviceChargeUsd)}
                  </span>
                </div>
              )}
              {discountUsd > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span className="tabular-nums">-{formatPrice(discountUsd)}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200/80 pt-2 flex items-baseline justify-between">
              <span className="text-xs font-black text-slate-900 uppercase tracking-wider">
                Total Due (USD)
              </span>
              <span className="text-2xl font-black text-slate-900 tracking-tight tabular-nums">
                {formatPrice(dueUsd)}
              </span>
            </div>
          </div>

          {/* 1. Compact Tender & Payment Method Bar (USD Cash Only) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                Tender &amp; Method
              </span>
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                USD Cash Active
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                id="payment-method-cash"
                onClick={() => {
                  setUnsupportedNotice(null);
                  cashInputRef.current?.focus();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-orange-500 bg-orange-50 text-orange-700 text-xs font-black shadow-2xs cursor-pointer"
              >
                <Banknote className="w-3.5 h-3.5 text-orange-600" />
                <span id="currency-select-usd">USD ($) Cash</span>
              </button>

              <button
                type="button"
                id="currency-select-khr"
                onClick={() =>
                  setUnsupportedNotice(
                    'KHR cash payments are not enabled yet. Please collect USD Cash.'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-400 text-[11px] font-bold cursor-not-allowed opacity-75"
                title="KHR currency is unavailable — USD Cash only"
              >
                <span>៛ KHR</span>
                <span className="text-[9px] uppercase text-slate-400">Unavailable</span>
              </button>

              <button
                type="button"
                id="payment-method-card"
                onClick={() =>
                  setUnsupportedNotice(
                    'Card terminal payments are not implemented yet. Please collect USD Cash.'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-400 text-[11px] font-bold cursor-not-allowed opacity-75"
                title="Card payments are unavailable"
              >
                <CreditCard className="w-3 h-3" />
                <span>Card</span>
              </button>

              <button
                type="button"
                id="payment-method-qr"
                onClick={() =>
                  setUnsupportedNotice(
                    'QR payments are not implemented yet. Please collect USD Cash.'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-400 text-[11px] font-bold cursor-not-allowed opacity-75"
                title="QR payments are unavailable"
              >
                <QrCode className="w-3 h-3" />
                <span>QR Pay</span>
              </button>
            </div>

            {unsupportedNotice && (
              <div
                data-testid="unsupported-method-notice"
                className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold"
              >
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>{unsupportedNotice}</span>
              </div>
            )}
          </div>

          {/* 2. USD Cash Tender Input, Quick USD Denominations & Change Calculation */}
          <div className="bg-slate-50/60 border border-slate-100 rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <label htmlFor="cash-received-input" className="text-xs font-extrabold text-slate-700">
                Cash Received (USD)
              </label>
              {cashReceived && !isBusy && (
                <button
                  type="button"
                  onClick={() => {
                    setCashReceived('');
                    setValidationTriggered(false);
                    cashInputRef.current?.focus();
                  }}
                  className="text-[11px] font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="relative flex items-center">
              <span className="absolute left-3.5 font-black text-slate-400 text-sm pointer-events-none">
                $
              </span>
              <input
                ref={cashInputRef}
                id="cash-received-input"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                disabled={isBusy}
                value={cashReceived}
                onChange={(e) => handleCashInputChange(e.target.value)}
                onBlur={() => {
                  if (cashReceived.trim().length > 0) {
                    setValidationTriggered(true);
                  }
                }}
                onWheel={(e) => e.currentTarget.blur()}
                placeholder={`e.g. ${dueUsdStr}`}
                className="w-full bg-white border border-slate-200 hover:border-slate-300 rounded-xl pl-9 pr-3 py-2.5 text-base font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent tabular-nums disabled:bg-slate-100"
              />
            </div>

            {/* Quick USD Denomination Buttons */}
            <div className="flex flex-wrap gap-1.5" data-testid="usd-quick-bills">
              {quickBills.map((bill) => {
                const isSelected = cashEval.parsedCents === bill.cents;
                const isUnderDue = bill.cents < remainingBalanceCents;
                return (
                  <button
                    key={bill.label}
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleQuickBillSelect(bill.value)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-colors cursor-pointer disabled:opacity-50 tabular-nums ${
                      isSelected
                        ? 'bg-orange-600 text-white border-orange-600 shadow-2xs'
                        : isUnderDue
                          ? 'bg-white text-slate-400 border-slate-200 hover:border-slate-300 hover:text-slate-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-orange-300 hover:text-orange-700'
                    }`}
                  >
                    {bill.label}
                  </button>
                );
              })}
            </div>

            {/* Live Change Due or Validation Feedback */}
            <div className="pt-2 border-t border-slate-200/60">
              {cashEval.isValidForSubmit ? (
                <div className="flex items-baseline justify-between bg-emerald-50/60 border border-emerald-100 rounded-xl p-3">
                  <span className="text-xs font-extrabold text-emerald-800 uppercase tracking-wide">
                    Change Due (USD)
                  </span>
                  <span className="text-xl font-black text-emerald-600 tabular-nums">
                    {formatPrice(centsToUsdNumber(cashEval.changeCents))}
                  </span>
                </div>
              ) : cashEval.validationMessage ? (
                <div
                  data-testid="cash-validation-feedback"
                  className={`flex items-center gap-2 p-2 rounded-xl border text-xs font-bold ${
                    cashEval.validationSeverity === 'warning'
                      ? 'bg-amber-50 border-amber-200/60 text-amber-800'
                      : 'bg-red-50 border-red-200/60 text-red-700'
                  }`}
                >
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 ${
                      cashEval.validationSeverity === 'warning' ? 'text-amber-600' : 'text-red-500'
                    }`}
                  />
                  <span>{cashEval.validationMessage}</span>
                </div>
              ) : (
                <p className="text-[11px] font-bold text-slate-400">
                  Enter USD cash received or pick a quick bill, then press Enter to confirm.
                </p>
              )}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span className="leading-snug">{error}</span>
            </div>
          )}

          {/* Footer Action Buttons */}
          <div className="sticky bottom-0 bg-white/95 backdrop-blur-xs border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 pb-1">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={() => void handleCloseOrCancel()}
            >
              {isCancellingCheckout ? 'Cancelling...' : 'Cancel Checkout'}
            </Button>

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!canConfirmCashPayment}
              iconRight={
                phase === 'collecting_payment' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )
              }
            >
              {phase === 'collecting_payment'
                ? 'Processing Cash Payment...'
                : phase === 'payment_error'
                  ? `Retry Payment (${formatPrice(dueUsd)})`
                  : `Confirm Payment (${formatPrice(dueUsd)})`}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export default PaymentModal;
