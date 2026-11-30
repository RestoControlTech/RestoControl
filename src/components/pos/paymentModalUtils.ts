/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CheckoutFlowPhase } from '../../hooks/usePosCheckout';
import { centsToUsdString, parseUsdInputToCents } from '../../services/posCheckoutApi';

export interface UsdQuickBillOption {
  label: string;
  value: string;
  cents: number;
}

export const USD_QUICK_BILL_AMOUNTS: ReadonlyArray<{ label: string; cents: number }> = [
  { label: '$5', cents: 500 },
  { label: '$10', cents: 1000 },
  { label: '$20', cents: 2000 },
  { label: '$50', cents: 5000 },
  { label: '$100', cents: 10000 },
];

export function buildUsdQuickBillOptions(dueCents: number): UsdQuickBillOption[] {
  const safeDueCents = Math.max(0, dueCents);
  const options: UsdQuickBillOption[] = [];

  if (safeDueCents > 0) {
    options.push({
      label: `Exact ($${centsToUsdString(safeDueCents)})`,
      value: centsToUsdString(safeDueCents),
      cents: safeDueCents,
    });
  }

  for (const bill of USD_QUICK_BILL_AMOUNTS) {
    options.push({
      label: bill.label,
      value: centsToUsdString(bill.cents),
      cents: bill.cents,
    });
  }

  return options;
}

export interface CashInputEvaluation {
  trimmed: string;
  parsedCents: number | null;
  changeCents: number;
  shortfallCents: number;
  isEmpty: boolean;
  isIntermediateTyping: boolean;
  isValidForSubmit: boolean;
  validationMessage: string | null;
  validationSeverity: 'none' | 'error' | 'warning';
}

const INTERMEDIATE_DECIMAL_REGEX = /^(?:\d+\.|\.|0(?:\.0?)?)$/;

/**
 * Evaluates raw USD cash input without flashing validation errors while the cashier
 * is still typing intermediate numbers, while strictly gating submission on valid >= due amounts.
 */
export function evaluateCashInputState(
  rawInput: string,
  dueCents: number,
  showValidationFeedback: boolean
): CashInputEvaluation {
  const trimmed = rawInput.trim();
  const isEmpty = trimmed.length === 0;
  const parsedCents = parseUsdInputToCents(trimmed);
  const isIntermediateTyping = !isEmpty && INTERMEDIATE_DECIMAL_REGEX.test(trimmed);

  const isValidForSubmit =
    dueCents > 0 && parsedCents !== null && parsedCents >= dueCents;

  const changeCents =
    parsedCents !== null && parsedCents >= dueCents ? parsedCents - dueCents : 0;
  const shortfallCents =
    parsedCents !== null && parsedCents < dueCents ? dueCents - parsedCents : 0;

  let validationMessage: string | null = null;
  let validationSeverity: 'none' | 'error' | 'warning' = 'none';

  if (showValidationFeedback) {
    if (isEmpty) {
      validationMessage = 'Enter the USD cash amount received from the customer.';
      validationSeverity = 'error';
    } else if (parsedCents === null) {
      validationMessage = 'Enter a valid USD amount (max 2 decimal places).';
      validationSeverity = 'error';
    } else if (parsedCents < dueCents) {
      validationMessage = `Insufficient payment (Short by $${centsToUsdString(shortfallCents)}).`;
      validationSeverity = 'warning';
    }
  }

  return {
    trimmed,
    parsedCents,
    changeCents,
    shortfallCents,
    isEmpty,
    isIntermediateTyping,
    isValidForSubmit,
    validationMessage,
    validationSeverity,
  };
}

/**
 * Duplicate-submit and phase guard for form/Enter/button submission in PaymentModal.
 */
export function canSubmitPaymentAction(params: {
  phase: CheckoutFlowPhase;
  hasTransaction: boolean;
  hasRecordedPayment: boolean;
  isBusy: boolean;
  isCashValidForSubmit: boolean;
}): boolean {
  if (params.isBusy || params.hasRecordedPayment || !params.hasTransaction) {
    return false;
  }
  if (params.phase !== 'ready_for_payment' && params.phase !== 'payment_error') {
    return false;
  }
  return params.isCashValidForSubmit;
}
