/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, RefreshCw, Utensils } from 'lucide-react';
import {
  Category,
  Order,
  OrderDraft,
  PaymentConfirmation,
  Product,
  Table,
} from '../../types';
import { Button, ErrorState, LoadingState, SearchBar, Tabs } from '../../components/ui';
import { PaymentModal, ProductGrid, TicketPanel } from '../../components/pos';
import { useAuth } from '../../hooks/useAuth';
import { usePermission } from '../../hooks/usePermission';
import { usePosCatalog } from '../../hooks/usePosCatalog';
import { usePosCheckout } from '../../hooks/usePosCheckout';
import { buildCartQuantityMap, resolveMutatingProductId } from '../../hooks/posOrderState';
import { usePosOrder } from '../../hooks/usePosOrder';

export interface POSProps {
  products?: Product[];
  categories?: Category[];
  tables?: Table[];
  searchQuery?: string;
  onClearExternalSearch?: () => void;
  orders?: Order[];
  onSelectProduct?: (product: Product) => void;
  onOrderChange?: (draft: OrderDraft) => void;
  onPaymentComplete?: (confirmation: PaymentConfirmation) => void;
  onOrderCreate?: (order: Order, paymentInfo?: PaymentConfirmation) => void;
}

export default function POS({
  searchQuery: externalSearch = '',
  onClearExternalSearch,
  orders = [],
  onSelectProduct,
  onPaymentComplete,
}: POSProps) {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { hasPermission } = usePermission();
  const canCancelOrder = hasPermission('orders.cancel');

  const {
    products,
    categories,
    tables,
    isLoading: isCatalogLoading,
    isRetrying: isCatalogRetrying,
    error: catalogError,
    retry: retryCatalog,
    refreshTables,
  } = usePosCatalog();

  const urlOrderId = searchParams.get('orderId');
  const urlTable = searchParams.get('table');
  const urlTableId = searchParams.get('tableId');

  const {
    orderType,
    uiOrderType,
    selectedTableId,
    activeOrder,
    cart,
    orderNote,
    orderStatus,
    orderNumber: activeOrderNumber,
    orderSource,
    paymentStatus: orderPaymentStatus,
    totals,
    isLoadingOrder,
    isSubmittingOrder,
    isCancellingOrder,
    isSavingNote,
    mutatingItemKey,
    orderError,
    orderFeedback,
    canRetryLastAction,
    hasUnsavedNoteChanges,
    stashedDraftCount,
    sessionOrderCount,
    sessionTotalAmount,
    selectTable,
    setOrderNote,
    addProduct,
    increaseItem,
    decreaseItem,
    removeItem,
    clearDraftCart,
    submitOrder,
    saveOrderNote,
    cancelActiveOrder,
    startNewOrder,
    restoreStashedDraft,
    dismissStashedDraft,
    retryLastAction,
    dismissOrderError,
    dismissOrderFeedback,
  } = usePosOrder({
    products,
    tables,
    urlOrderId,
    urlTableIdentifier: urlTableId || urlTable,
    onTablesNeedRefresh: refreshTables,
  });

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [localSearch, setLocalSearch] = useState<string>('');
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState<boolean>(false);

  const checkout = usePosCheckout({
    onFinalized: async (_result, receipt) => {
      await refreshTables();
      startNewOrder();

      // Emit strictly read-only confirmation callback (never invokes legacy payment endpoints)
      onPaymentComplete?.({
        orderNumber: receipt.orderNumber,
        method: 'cash',
        currency: 'USD',
        amount: receipt.grossAmount,
        currencyAmount: receipt.grossAmount,
        cashReceived: receipt.cashReceived,
        change: receipt.changeGiven,
        tableName: receipt.tableName || undefined,
        timestamp: receipt.paidAt,
      });
    },
    onCheckoutCancelled: async () => {
      await refreshTables();
    },
  });

  const nextOrderNumber = useMemo(() => {
    const highestNum = orders.reduce((max, o) => {
      const num = parseInt(o.orderNumber.replace(/[^0-9]/g, ''), 10);
      return !isNaN(num) && num > max ? num : max;
    }, 1026);
    return `#${highestNum + 1}`;
  }, [orders]);

  const orderDraft: OrderDraft = useMemo(() => {
    const table = tables.find((t) => t.id === selectedTableId);
    const finalOrderNum = activeOrderNumber || nextOrderNumber;

    return {
      orderNumber: finalOrderNum,
      tableId: selectedTableId || undefined,
      tableName: activeOrder?.session?.table?.name || table?.name || '',
      orderType: uiOrderType,
      note: orderNote,
      status: orderStatus,
      items: cart,
      subtotal: totals.subtotal,
      tax: totals.tax,
      serviceCharge: totals.serviceCharge,
      total: totals.total,
    };
  }, [
    activeOrder,
    activeOrderNumber,
    cart,
    nextOrderNumber,
    orderNote,
    orderStatus,
    orderType,
    selectedTableId,
    tables,
    totals,
    uiOrderType,
  ]);

  const effectiveSearch = localSearch.trim()
    ? localSearch
    : externalSearch.trim()
      ? externalSearch
      : '';
  const activeSearch = effectiveSearch.trim().toLowerCase();

  const categoryTabs = useMemo(() => {
    if (categories && categories.length > 0) {
      return [
        { id: 'all', label: 'All Items', count: products.length },
        ...categories
          .filter((c) => c.id !== 'all')
          .map((c) => ({
            id: c.id,
            label: c.label,
            count: products.filter((p) => {
              if (c.id === 'popular') {
                return Boolean(
                  p.popular ||
                    p.category?.toLowerCase() === 'popular' ||
                    p.badge?.toUpperCase() === 'POPULAR'
                );
              }
              return (
                (p.categoryId && p.categoryId === c.id) ||
                p.category?.toLowerCase() === c.id.toLowerCase() ||
                p.category?.toLowerCase() === c.label.toLowerCase()
              );
            }).length,
          })),
      ];
    }
    const uniqueCats = Array.from(new Set(products.map((p) => p.category).filter(Boolean)));
    return [
      { id: 'all', label: 'All Items', count: products.length },
      ...uniqueCats.map((cat) => ({
        id: String(cat).toLowerCase(),
        label: String(cat),
        count: products.filter((p) => p.category === cat).length,
      })),
    ];
  }, [categories, products]);

  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      let matchesCategory = true;
      if (selectedCategory === 'all') {
        matchesCategory = true;
      } else if (selectedCategory === 'popular') {
        matchesCategory = Boolean(
          product.popular ||
            product.category?.toLowerCase() === 'popular' ||
            product.badge?.toUpperCase() === 'POPULAR'
        );
      } else {
        const catObj = categories.find((c) => c.id === selectedCategory);
        matchesCategory =
          (Boolean(product.categoryId) && product.categoryId === selectedCategory) ||
          product.category?.toLowerCase() === selectedCategory.toLowerCase() ||
          Boolean(catObj && product.category?.toLowerCase() === catObj.label.toLowerCase());
      }

      if (!activeSearch) {
        return matchesCategory;
      }

      const matchesSearch =
        product.name.toLowerCase().includes(activeSearch) ||
        (product.category && product.category.toLowerCase().includes(activeSearch)) ||
        (product.description && product.description.toLowerCase().includes(activeSearch)) ||
        Boolean(product.jpName && product.jpName.toLowerCase().includes(activeSearch));

      return matchesCategory && matchesSearch;
    });
  }, [products, selectedCategory, activeSearch, categories]);

  const cartQuantities = useMemo(() => buildCartQuantityMap(cart), [cart]);
  const isOrderMutating =
    Boolean(mutatingItemKey) || isSubmittingOrder || isCancellingOrder || isLoadingOrder;
  const addingProductId = useMemo(
    () => resolveMutatingProductId(mutatingItemKey, cart),
    [mutatingItemKey, cart]
  );

  const handleAddToCart = (product: Product) => {
    if (
      product.available === false ||
      product.inStock === false ||
      product.stock === 0 ||
      isOrderMutating
    ) {
      return;
    }
    void addProduct(product);
    onSelectProduct?.(product);
  };

  const handleOpenCheckout = () => {
    if (checkout.phase === 'finalization_error' && checkout.transaction && checkout.paymentResult) {
      setIsPaymentModalOpen(true);
      return;
    }
    if (!activeOrder) {
      return;
    }
    setIsPaymentModalOpen(true);
    void checkout.startCheckout(activeOrder);
  };

  const handleClearSearch = () => {
    setLocalSearch('');
    onClearExternalSearch?.();
  };

  const handleResetAllFilters = () => {
    setLocalSearch('');
    onClearExternalSearch?.();
    setSelectedCategory('all');
  };

  const hasPendingFinalization =
    checkout.phase === 'finalization_error' &&
    Boolean(checkout.transaction) &&
    Boolean(checkout.paymentResult);

  return (
    <div
      id="pos-screen-root"
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_350px] xl:grid-cols-[minmax(0,1fr)_390px] gap-5 xl:gap-6 items-start"
    >
      {/* Left / Main Product Selection Section */}
      <div className="min-w-0 space-y-5">
        {/* Pending Finalization Recovery Alert (if modal closed during finalization error) */}
        {hasPendingFinalization && !isPaymentModalOpen && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 shadow-xs"
          >
            <div className="flex items-start gap-2.5 text-xs font-bold">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-black">
                  USD Cash Payment Recorded ({checkout.transaction?.transactionNumber}) — Finalization Pending
                </p>
                <p className="text-[11px] font-medium text-amber-800 mt-0.5">
                  Payment succeeded in PostgreSQL. Retry finalization to close the order and release the table without re-charging.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="secondary"
                size="xs"
                onClick={() => setIsPaymentModalOpen(true)}
              >
                Open Details
              </Button>
              <Button
                variant="primary"
                size="xs"
                onClick={() => void checkout.retryFinalization()}
                icon={<RefreshCw className="w-3 h-3" />}
              >
                Retry Finalization
              </Button>
            </div>
          </div>
        )}

        {/* Header & Overview */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-black text-slate-900 tracking-tight">
                POS Order Terminal
              </h2>
            </div>
            <p className="text-xs text-slate-400 font-semibold tracking-wide mt-0.5">
              Browse products, filter by category, and search dishes for customer orders.
            </p>
          </div>

          <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-slate-100 shadow-xs text-xs font-bold text-slate-600 shrink-0">
            <Utensils className="w-3.5 h-3.5 text-orange-500" />
            <span>
              Showing <strong className="text-slate-900">{filteredProducts.length}</strong> of{' '}
              {products.length} items
            </span>
          </div>
        </div>

        {/* Controls Section: Search Bar & Unclipped Wrapping Category Tabs */}
        <div className="space-y-3 border-b border-slate-100 pb-3">
          <div className="w-full sm:max-w-sm">
            <SearchBar
              value={localSearch}
              onChange={setLocalSearch}
              placeholder="Search by name, category, or ingredients..."
              size="sm"
              className="bg-white"
            />
          </div>

          <Tabs
            tabs={categoryTabs}
            activeTab={selectedCategory}
            onChange={setSelectedCategory}
            variant="orange"
            wrap
            className="w-full"
          />
        </div>

        {/* Active Filter Tags Indicator */}
        {(selectedCategory !== 'all' || Boolean(effectiveSearch)) && (
          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Active Filters:
            </span>
            {selectedCategory !== 'all' && (
              <span className="bg-orange-50 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-md border border-orange-200/60 flex items-center gap-1">
                Category: {categoryTabs.find((t) => t.id === selectedCategory)?.label}
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className="hover:text-orange-900 cursor-pointer"
                >
                  ×
                </button>
              </span>
            )}
            {effectiveSearch && (
              <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-md border border-slate-200 flex items-center gap-1">
                Search: "{effectiveSearch}"
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="hover:text-slate-900 cursor-pointer"
                >
                  ×
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={handleResetAllFilters}
              className="text-[10px] text-slate-400 hover:text-slate-600 font-bold underline cursor-pointer ml-1"
            >
              Reset All
            </button>
          </div>
        )}

        {/* Responsive Product Grid / Loading / Error State */}
        {isCatalogLoading && products.length === 0 ? (
          <LoadingState type="grid" count={6} />
        ) : catalogError && products.length === 0 ? (
          <div className="bg-white border border-slate-100 rounded-3xl p-8 my-4 shadow-xs">
            <ErrorState
              title="Unable to load POS catalog"
              message={catalogError}
              onRetry={retryCatalog}
              isRetrying={isCatalogRetrying}
            />
          </div>
        ) : (
          <ProductGrid
            products={filteredProducts}
            cartQuantities={cartQuantities}
            addingProductId={addingProductId}
            isInteractionLocked={isOrderMutating}
            onAddToCart={handleAddToCart}
            onSelectProduct={handleAddToCart}
            onClearFilters={handleClearSearch}
          />
        )}
      </div>

      {/* Right / Sticky Ticket Panel Section */}
      <div className="w-full lg:sticky lg:top-20">
        <TicketPanel
          cart={cart}
          tables={tables}
          orderType={orderType}
          selectedTableId={selectedTableId}
          orderNote={orderNote}
          orderStatus={orderStatus}
          orderNumber={activeOrderNumber || undefined}
          orderSource={orderSource}
          isExistingOrder={Boolean(activeOrder)}
          paymentStatus={orderPaymentStatus}
          subtotalOverride={totals.subtotal}
          taxAmount={totals.tax}
          serviceChargeAmount={totals.serviceCharge}
          discountAmount={totals.discount}
          totalAmount={totals.total}
          isLoadingOrder={isLoadingOrder}
          isSubmittingOrder={isSubmittingOrder}
          isCancellingOrder={isCancellingOrder}
          isSavingNote={isSavingNote}
          mutatingItemKey={mutatingItemKey}
          orderError={orderError}
          orderFeedback={orderFeedback}
          canRetryOrderAction={canRetryLastAction}
          hasUnsavedNoteChanges={hasUnsavedNoteChanges}
          canCancelOrder={canCancelOrder}
          stashedDraftCount={stashedDraftCount}
          sessionOrderCount={sessionOrderCount}
          sessionTotalAmount={sessionTotalAmount}
          hasPendingFinalization={hasPendingFinalization}
          pendingTransactionNumber={checkout.transaction?.transactionNumber}
          onTableChange={selectTable}
          onOrderNoteChange={setOrderNote}
          onSaveOrderNote={() => void saveOrderNote()}
          onIncreaseQuantity={(id) => void increaseItem(id)}
          onDecreaseQuantity={(id) => void decreaseItem(id)}
          onRemoveItem={(id) => void removeItem(id)}
          onClearCart={clearDraftCart}
          onSubmitOrder={() => void submitOrder()}
          onCancelOrder={() => void cancelActiveOrder()}
          onStartNewOrder={startNewOrder}
          onRestoreStashedDraft={restoreStashedDraft}
          onDismissStashedDraft={dismissStashedDraft}
          onRetryOrderAction={() => void retryLastAction()}
          onDismissOrderError={dismissOrderError}
          onDismissOrderFeedback={dismissOrderFeedback}
          onResumeFinalization={() => setIsPaymentModalOpen(true)}
          onProceedOrder={handleOpenCheckout}
        />
      </div>

      {/* PostgreSQL Checkout & USD Cash Payment Modal */}
      <PaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        orderDraft={orderDraft}
        checkout={checkout}
        restaurantName={user?.restaurant?.name}
      />
    </div>
  );
}
