/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  ShoppingBag,
  Trash2,
  Receipt,
  ArrowRight,
  Plus,
  Minus,
  FileText,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  XCircle,
  Loader2,
  PlusCircle,
  X,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { CartItem, Table, OrderStatus } from '../../types';
import { TABLES_DATA } from '../../data/mockData';
import { BackendPosOrderType } from '../../services/posOrderApi';
import {
  formatPosTableOptionLabel,
  getMultiOrderSessionInfo,
  resolveTicketItemImage,
} from '../../hooks/posOrderState';
import { formatPrice } from '../../utils/format';
import { Button, Card, Badge, LoadingState } from '../ui';

const ORDER_TYPE_OPTIONS: Array<{ value: BackendPosOrderType; label: string }> = [
  { value: 'DINE_IN', label: 'Dine In' },
  { value: 'TAKEAWAY', label: 'Takeaway' },
  { value: 'DELIVERY', label: 'Delivery' },
];

export interface TicketPanelProps {
  cart: CartItem[];
  tables?: Table[];
  orderType?: BackendPosOrderType;
  selectedTableId?: string;
  orderNote?: string;
  orderStatus?: OrderStatus;
  orderNumber?: string;
  orderSource?: string;
  isExistingOrder?: boolean;
  paymentStatus?: string;
  subtotalOverride?: number;
  taxAmount?: number;
  serviceChargeAmount?: number;
  discountAmount?: number;
  totalAmount?: number;
  isLoadingOrder?: boolean;
  isSubmittingOrder?: boolean;
  isCancellingOrder?: boolean;
  isSavingNote?: boolean;
  mutatingItemKey?: string | null;
  orderError?: string | null;
  orderFeedback?: string | null;
  canRetryOrderAction?: boolean;
  hasUnsavedNoteChanges?: boolean;
  canCancelOrder?: boolean;
  stashedDraftCount?: number;
  sessionOrderCount?: number;
  sessionTotalAmount?: number | null;
  hasPendingFinalization?: boolean;
  pendingTransactionNumber?: string;
  onOrderTypeChange?: (orderType: BackendPosOrderType) => void;
  onTableChange?: (tableId: string) => void;
  onOrderNoteChange?: (note: string) => void;
  onSaveOrderNote?: () => void;
  onIncreaseQuantity: (itemIdOrProductId: string) => void;
  onDecreaseQuantity: (itemIdOrProductId: string) => void;
  onRemoveItem: (itemIdOrProductId: string) => void;
  onClearCart: () => void;
  onSubmitOrder?: () => void;
  onCancelOrder?: () => void;
  onStartNewOrder?: () => void;
  onRestoreStashedDraft?: () => void;
  onDismissStashedDraft?: () => void;
  onRetryOrderAction?: () => void;
  onDismissOrderError?: () => void;
  onDismissOrderFeedback?: () => void;
  onResumeFinalization?: () => void;
  onProceedOrder?: () => void;
  className?: string;
}

export const TicketPanel: React.FC<TicketPanelProps> = ({
  cart,
  tables = TABLES_DATA,
  orderType = 'DINE_IN',
  selectedTableId = '',
  orderNote = '',
  orderStatus = 'Draft',
  orderNumber,
  orderSource,
  isExistingOrder = false,
  paymentStatus,
  subtotalOverride,
  taxAmount = 0,
  serviceChargeAmount = 0,
  discountAmount = 0,
  totalAmount,
  isLoadingOrder = false,
  isSubmittingOrder = false,
  isCancellingOrder = false,
  isSavingNote = false,
  mutatingItemKey = null,
  orderError = null,
  orderFeedback = null,
  canRetryOrderAction = false,
  hasUnsavedNoteChanges = false,
  canCancelOrder = true,
  stashedDraftCount = 0,
  sessionOrderCount = 0,
  sessionTotalAmount = null,
  hasPendingFinalization = false,
  pendingTransactionNumber,
  onOrderTypeChange,
  onTableChange,
  onOrderNoteChange,
  onSaveOrderNote,
  onIncreaseQuantity,
  onDecreaseQuantity,
  onRemoveItem,
  onClearCart,
  onSubmitOrder,
  onCancelOrder,
  onStartNewOrder,
  onRestoreStashedDraft,
  onDismissStashedDraft,
  onRetryOrderAction,
  onDismissOrderError,
  onDismissOrderFeedback,
  onResumeFinalization,
  onProceedOrder,
  className = '',
}) => {
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const computedSubtotal = cart.reduce((sum, item) => sum + item.lineTotal, 0);
  const subtotal = subtotalOverride ?? computedSubtotal;
  const grandTotal =
    totalAmount ?? Math.max(0, subtotal + taxAmount + serviceChargeAmount - discountAmount);

  const requiresTable = orderType === 'DINE_IN';
  const isTableValid = !requiresTable || Boolean(selectedTableId && selectedTableId.trim().length > 0);
  const isBusy = isLoadingOrder || isSubmittingOrder || isCancellingOrder || Boolean(mutatingItemKey);
  const canSubmit = cart.length > 0 && isTableValid && !isBusy && !hasPendingFinalization;

  const activeTable = tables.find((t) => t.id === selectedTableId);
  const isOrderCancelledOrPaid =
    orderStatus === 'Cancelled' ||
    orderStatus === 'Completed' ||
    paymentStatus === 'PAID';

  const multiOrderSession = getMultiOrderSessionInfo({
    orderType,
    isExistingOrder,
    displayedOrderTotal: grandTotal,
    sessionTotal: sessionTotalAmount,
    sessionOrderCount,
  });

  const handleImageError = (itemKey: string) => {
    setFailedImages((prev) => (prev[itemKey] ? prev : { ...prev, [itemKey]: true }));
  };

  return (
    <Card
      padding="none"
      className={`flex flex-col bg-white border border-slate-100 rounded-3xl shadow-sm overflow-hidden lg:max-h-[calc(100vh-6rem)] ${className}`}
    >
      {/* Ticket Header with Order Status Badge */}
      <div className="p-3.5 sm:p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/60 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-orange-600 text-white flex items-center justify-center font-bold shadow-xs">
            <Receipt className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h3 className="font-extrabold text-slate-900 text-xs tracking-tight">
                Current Ticket
              </h3>
              <Badge variant="slate" size="sm" className="font-black text-[9px] px-1.5 py-0 uppercase">
                {orderStatus}
              </Badge>
            </div>
            <p className="text-[10px] text-slate-400 font-bold">
              {itemCount} {itemCount === 1 ? 'item' : 'items'}
              {isExistingOrder && orderNumber ? ` · ${orderNumber}` : ''}
            </p>
          </div>
        </div>

        {isExistingOrder && onStartNewOrder ? (
          <button
            type="button"
            disabled={isBusy || hasPendingFinalization}
            onClick={() => {
              setConfirmingCancel(false);
              onStartNewOrder();
            }}
            className="text-[11px] font-bold text-orange-600 hover:text-orange-700 hover:bg-orange-50 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
            title="Start a fresh draft order"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            New Order
          </button>
        ) : cart.length > 0 ? (
          <button
            type="button"
            disabled={isBusy || hasPendingFinalization}
            onClick={onClearCart}
            className="text-[11px] font-bold text-slate-400 hover:text-red-500 hover:bg-red-50 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
            title="Clear draft items"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        ) : null}
      </div>

      {/* Order Metadata Section: Order Type, Table Selection & Note */}
      <div className="p-3.5 bg-slate-50/40 border-b border-slate-100 space-y-3 shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
            Order Information
          </span>
          {requiresTable && activeTable ? (
            <span className="bg-orange-50 text-orange-700 text-[10px] font-black px-2 py-0.5 rounded-md border border-orange-200/60">
              {activeTable.name}
            </span>
          ) : !requiresTable ? (
            <span className="bg-slate-100 text-slate-700 text-[10px] font-black px-2 py-0.5 rounded-md border border-slate-200">
              {orderType === 'TAKEAWAY' ? 'Takeaway' : 'Delivery'}
            </span>
          ) : null}
        </div>

        {/* Order Type Selector */}
        {onOrderTypeChange && (
          <div>
            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">
              Order Type
            </span>
            <div className="grid grid-cols-3 gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/70">
              {ORDER_TYPE_OPTIONS.map((option) => {
                const isSelected = orderType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={isExistingOrder || isBusy || hasPendingFinalization}
                    onClick={() => {
                      setConfirmingCancel(false);
                      onOrderTypeChange(option.value);
                    }}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer disabled:cursor-not-allowed ${
                      isSelected
                        ? 'bg-white text-orange-600 shadow-2xs border border-orange-200/70'
                        : 'text-slate-500 hover:text-slate-800'
                    } ${isExistingOrder && !isSelected ? 'opacity-50' : ''}`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Existing Order Info Banner */}
        {isExistingOrder && (
          <div className="bg-orange-50 border border-orange-200/80 rounded-xl px-3 py-2 flex items-center justify-between text-[11px] font-bold text-orange-950 shadow-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="bg-orange-600 text-white text-[9px] font-black px-1.5 py-0.5 rounded uppercase shrink-0">
                {orderSource || 'POS'} ORDER
              </span>
              <span className="font-extrabold truncate">{orderNumber}</span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 bg-amber-100/90 px-2 py-0.5 rounded shrink-0">
              {paymentStatus || 'UNPAID'}
            </span>
          </div>
        )}

        {/* Multi-Order DINE_IN Session Total Notice */}
        {multiOrderSession && (
          <div
            data-testid="multi-order-session-notice"
            className="flex items-start gap-2 p-2.5 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-900 text-[11px] font-bold"
          >
            <Info className="w-3.5 h-3.5 shrink-0 text-blue-600 mt-0.5" />
            <span className="leading-snug">
              Table session has {multiOrderSession.orderCount} active orders totaling{' '}
              <strong>{formatPrice(multiOrderSession.sessionTotal)}</strong>. Checkout collects
              the full table session total, not only this order ({formatPrice(grandTotal)}).
            </span>
          </div>
        )}

        {/* Table Number Selection Field (Dine In only) */}
        {requiresTable && (
          <div>
            <label
              htmlFor="pos-table-select"
              className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1"
            >
              Table Number <span className="text-orange-500">*</span>
            </label>
            <div className="relative">
              <select
                id="pos-table-select"
                value={selectedTableId}
                disabled={isBusy || hasPendingFinalization}
                onChange={(e) => {
                  setConfirmingCancel(false);
                  onTableChange?.(e.target.value);
                }}
                className={`w-full bg-white border rounded-xl px-2.5 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-orange-500 transition-colors cursor-pointer disabled:opacity-60 ${
                  !selectedTableId
                    ? 'border-red-300 focus:ring-red-400 bg-red-50/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <option value="">Select a Table Number</option>
                {tables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {formatPosTableOptionLabel(table)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Order Note Input */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="pos-order-note"
              className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400"
            >
              Order Note <span className="text-slate-300 font-normal lowercase">(optional)</span>
            </label>
            {isExistingOrder && hasUnsavedNoteChanges && onSaveOrderNote && !hasPendingFinalization && (
              <button
                type="button"
                disabled={isSavingNote || isBusy}
                onClick={onSaveOrderNote}
                className="text-[10px] font-black text-orange-600 hover:text-orange-700 cursor-pointer disabled:opacity-50"
              >
                {isSavingNote ? 'Saving...' : 'Save Note'}
              </button>
            )}
          </div>
          <div className="relative flex items-center">
            <input
              id="pos-order-note"
              type="text"
              value={orderNote}
              disabled={isOrderCancelledOrPaid || hasPendingFinalization}
              onChange={(e) => onOrderNoteChange?.(e.target.value)}
              placeholder="e.g. Extra spicy, no onions, allergies..."
              className="w-full bg-white border border-slate-200 hover:border-slate-300 rounded-xl pl-7 pr-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-orange-500 transition-colors disabled:bg-slate-100"
            />
            <FileText className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          </div>
        </div>

        {/* Validation Alert (Dine In with no table selected) */}
        {!isTableValid && (
          <div
            id="table-validation-alert"
            className="flex items-center gap-2 p-2 rounded-xl bg-red-50 border border-red-100 text-red-700 text-[11px] font-bold"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-500" />
            <span>Please select a table number to proceed.</span>
          </div>
        )}

        {/* Order API Loading Indicator */}
        {isLoadingOrder && (
          <div className="flex items-center gap-2 p-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 text-[11px] font-bold">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-orange-500" />
            <span>Loading table order...</span>
          </div>
        )}

        {/* Dismissible Order Success Feedback */}
        {orderFeedback && !orderError && (
          <div
            data-testid="ticket-order-feedback"
            className="flex items-center justify-between gap-2 p-2 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-[11px] font-bold"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
              <span className="truncate">{orderFeedback}</span>
            </div>
            {onDismissOrderFeedback && (
              <button
                type="button"
                onClick={onDismissOrderFeedback}
                aria-label="Dismiss feedback"
                className="text-emerald-600 hover:text-emerald-900 p-0.5 rounded hover:bg-emerald-100 transition-colors shrink-0 cursor-pointer"
                title="Dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Paused Draft Preservation Notice */}
        {stashedDraftCount > 0 && onRestoreStashedDraft && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-900 text-[11px] font-bold space-y-1.5">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600 mt-0.5" />
              <span className="leading-snug">
                Unsaved draft ({stashedDraftCount} {stashedDraftCount === 1 ? 'item' : 'items'}) saved aside so it won&apos;t mix with this table&apos;s order.
              </span>
            </div>
            <div className="flex items-center justify-end gap-2">
              {onDismissStashedDraft && (
                <button
                  type="button"
                  onClick={onDismissStashedDraft}
                  className="text-[10px] font-bold text-amber-700 hover:underline cursor-pointer"
                >
                  Discard Draft
                </button>
              )}
              <button
                type="button"
                disabled={isBusy}
                onClick={onRestoreStashedDraft}
                className="px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-black hover:bg-amber-700 cursor-pointer disabled:opacity-50"
              >
                Restore Draft
              </button>
            </div>
          </div>
        )}

        {/* Order Error Alert with Retry */}
        {orderError && (
          <div
            role="alert"
            className="p-2.5 rounded-xl bg-red-50 border border-red-200/80 text-red-800 text-[11px] font-bold space-y-1.5"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-600 mt-0.5" />
              <span className="flex-1 leading-snug">{orderError}</span>
            </div>
            <div className="flex items-center justify-end gap-2">
              {onDismissOrderError && (
                <button
                  type="button"
                  onClick={onDismissOrderError}
                  className="text-[10px] font-bold text-red-600 hover:underline cursor-pointer"
                >
                  Dismiss
                </button>
              )}
              {canRetryOrderAction && onRetryOrderAction && (
                <button
                  type="button"
                  onClick={onRetryOrderAction}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-black hover:bg-red-700 cursor-pointer"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  Retry
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Ticket Items List Area */}
      <div className="flex-1 min-h-[120px] max-h-[360px] lg:max-h-none overflow-y-auto p-3.5 sm:p-4 space-y-2">
        {isLoadingOrder ? (
          <div data-testid="ticket-loading-skeleton" className="py-1">
            <LoadingState type="list" count={3} />
          </div>
        ) : cart.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full py-10 text-center text-slate-400 select-none">
            <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-300 mb-2.5">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <p className="font-extrabold text-slate-700 text-xs">
              No items in ticket
            </p>
            <p className="text-[10px] text-slate-400 font-medium max-w-[200px] mt-0.5 leading-relaxed">
              Click on dishes from the catalog to add items to this order.
            </p>
          </div>
        ) : (
          cart.map((item) => {
            const itemKey = item.id || item.productId;
            const isItemMutating = mutatingItemKey === itemKey || mutatingItemKey === item.productId;
            const itemControlsDisabled = isBusy || isOrderCancelledOrPaid || hasPendingFinalization;
            const itemImageSrc = resolveTicketItemImage(
              item.image,
              Boolean(failedImages[itemKey])
            );

            return (
              <div
                key={itemKey}
                className={`group flex items-center justify-between gap-2 p-2 sm:p-2.5 rounded-2xl bg-slate-50/60 hover:bg-slate-50 border border-slate-100/60 transition-colors ${
                  isItemMutating ? 'opacity-65' : ''
                }`}
              >
                {/* Thumbnail + Name + Unit Price */}
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <img
                    src={itemImageSrc}
                    alt={item.name}
                    onError={() => handleImageError(itemKey)}
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover bg-white shrink-0 border border-slate-100 shadow-xs"
                  />
                  <div className="min-w-0 flex-1">
                    <h4 className="font-extrabold text-slate-800 text-xs truncate leading-snug" title={item.name}>
                      {item.name}
                    </h4>
                    <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                      {formatPrice(item.price)} each
                    </p>
                  </div>
                </div>

                {/* Quantity Controls & Line Total */}
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <div className="flex items-center gap-0.5 sm:gap-1 bg-white border border-slate-200/80 rounded-lg p-0.5 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => onDecreaseQuantity(itemKey)}
                      disabled={item.quantity <= 1 || itemControlsDisabled}
                      className={`w-5 h-5 rounded flex items-center justify-center font-bold text-xs transition-all ${
                        item.quantity <= 1 || itemControlsDisabled
                          ? 'text-slate-300 cursor-not-allowed opacity-50'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer active:scale-90'
                      }`}
                      title="Decrease quantity"
                    >
                      <Minus className="w-3 h-3" />
                    </button>

                    <span className="w-5 text-center text-xs font-black text-slate-800 tabular-nums">
                      {item.quantity}
                    </span>

                    <button
                      type="button"
                      onClick={() => onIncreaseQuantity(itemKey)}
                      disabled={itemControlsDisabled}
                      className="w-5 h-5 rounded flex items-center justify-center font-bold text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer active:scale-90 transition-all disabled:text-slate-300 disabled:cursor-not-allowed"
                      title="Increase quantity"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Line Total */}
                  <span className="font-black text-slate-900 text-xs min-w-[3.1rem] text-right tabular-nums">
                    {formatPrice(item.lineTotal)}
                  </span>

                  {/* Delete / Remove Item Button */}
                  <button
                    type="button"
                    disabled={itemControlsDisabled}
                    onClick={() => onRemoveItem(itemKey)}
                    className="p-1 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    title="Remove item from ticket"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Ticket Footer Calculations Summary */}
      <div className="p-3.5 sm:p-4 border-t border-slate-100 bg-slate-50/40 space-y-2 shrink-0">
        <div className="flex justify-between text-[11px] text-slate-500 font-bold">
          <span>Subtotal ({itemCount} items)</span>
          <span className="text-slate-800 tabular-nums">{formatPrice(subtotal)}</span>
        </div>

        {taxAmount > 0 && (
          <div className="flex justify-between text-[11px] text-slate-500 font-bold">
            <span>Tax</span>
            <span className="text-slate-800 tabular-nums">{formatPrice(taxAmount)}</span>
          </div>
        )}

        {serviceChargeAmount > 0 && (
          <div className="flex justify-between text-[11px] text-slate-500 font-bold">
            <span>Service Charge</span>
            <span className="text-slate-800 tabular-nums">{formatPrice(serviceChargeAmount)}</span>
          </div>
        )}

        {discountAmount > 0 && (
          <div className="flex justify-between text-[11px] text-emerald-600 font-bold">
            <span>Discount</span>
            <span className="tabular-nums">-{formatPrice(discountAmount)}</span>
          </div>
        )}

        <div className="border-t border-slate-100 pt-2 flex justify-between items-baseline">
          <span className="font-extrabold text-xs text-slate-900 uppercase tracking-wider">
            Total Due
          </span>
          <span className="font-black text-base text-slate-900 tabular-nums">
            {formatPrice(grandTotal)}
          </span>
        </div>

        {/* Pending Finalization Recovery Mode (blocks duplicate payment collection) */}
        {hasPendingFinalization ? (
          <div className="pt-2 space-y-2" data-testid="ticket-pending-finalization">
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span className="leading-snug">
                Payment already recorded
                {pendingTransactionNumber ? ` (${pendingTransactionNumber})` : ''}. Finalize this transaction before collecting another payment.
              </span>
            </div>
            <Button
              variant="primary"
              size="md"
              fullWidth
              onClick={onResumeFinalization ?? onProceedOrder}
              className="font-black"
              icon={<RefreshCw className="w-4 h-4" />}
            >
              Resume Finalization
            </Button>
          </div>
        ) : !isExistingOrder ? (
          <Button
            variant="primary"
            size="md"
            fullWidth
            disabled={!canSubmit}
            onClick={onSubmitOrder ?? onProceedOrder}
            className="mt-2 font-black"
            iconRight={
              isSubmittingOrder ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )
            }
            title={
              !canSubmit
                ? cart.length === 0
                  ? 'Add items to cart to proceed'
                  : !isTableValid
                    ? 'Select a table number to proceed'
                    : undefined
                : undefined
            }
          >
            {isSubmittingOrder
              ? 'Submitting Order...'
              : onSubmitOrder
                ? `Submit Order (${formatPrice(grandTotal)})`
                : `Proceed to Order (${formatPrice(grandTotal)})`}
          </Button>
        ) : (
          <div className="pt-2 space-y-2">
            {onProceedOrder && !isOrderCancelledOrPaid && (
              <Button
                variant="primary"
                size="md"
                fullWidth
                disabled={cart.length === 0 || isBusy}
                onClick={onProceedOrder}
                className="font-black"
                iconRight={<ArrowRight className="w-4 h-4" />}
              >
                {`Take Payment (${formatPrice(grandTotal)})`}
              </Button>
            )}

            {onCancelOrder && !isOrderCancelledOrPaid && (
              confirmingCancel ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    fullWidth
                    disabled={isCancellingOrder}
                    onClick={() => setConfirmingCancel(false)}
                  >
                    Keep Order
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    fullWidth
                    disabled={isCancellingOrder || !canCancelOrder}
                    onClick={() => {
                      setConfirmingCancel(false);
                      onCancelOrder();
                    }}
                    iconRight={
                      isCancellingOrder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : undefined
                    }
                  >
                    {isCancellingOrder ? 'Cancelling...' : 'Confirm Cancel'}
                  </Button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  fullWidth
                  disabled={isBusy || !canCancelOrder}
                  onClick={() => setConfirmingCancel(true)}
                  icon={<XCircle className="w-3.5 h-3.5 text-red-500" />}
                  title={
                    !canCancelOrder
                      ? 'You do not have permission to cancel orders (orders.cancel required)'
                      : 'Cancel this unpaid order'
                  }
                >
                  {canCancelOrder ? 'Cancel Order' : 'Cancel Order (Restricted)'}
                </Button>
              )
            )}
          </div>
        )}
      </div>
    </Card>
  );
};

export default TicketPanel;
