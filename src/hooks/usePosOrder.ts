/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CartItem, Order, OrderStatus, OrderType, Product, Table } from '../types';
import { isApiError } from '../services/api/errors';
import {
  DraftSnapshot,
  resolveClearTableSelection,
  resolveRestoreStashedDraft,
  resolveTableOrderLoaded,
} from './posOrderState';
import {
  addPosOrderItem,
  BackendPosOrderDto,
  BackendPosOrderType,
  cancelPosOrder,
  createPosOrder,
  generatePosIdempotencyKey,
  getPosOrderById,
  isUuid,
  listPosOrders,
  mapBackendOrderStatusToUi,
  mapBackendOrderToCartItems,
  mapBackendOrderToUiOrder,
  mapBackendOrderTypeToUi,
  parseMoneyAmount,
  removePosOrderItem,
  updatePosOrder,
  updatePosOrderItem,
} from '../services/posOrderApi';

export interface UsePosOrderOptions {
  products: Product[];
  tables: Table[];
  urlOrderId?: string | null;
  urlTableIdentifier?: string | null;
  onOrderSynced?: (order: Order) => void;
  onTablesNeedRefresh?: () => Promise<void> | void;
}

export interface PosOrderTotals {
  subtotal: number;
  tax: number;
  serviceCharge: number;
  discount: number;
  total: number;
}

export interface UsePosOrderResult {
  orderType: BackendPosOrderType;
  uiOrderType: OrderType;
  selectedTableId: string;
  activeOrder: BackendPosOrderDto | null;
  cart: CartItem[];
  orderNote: string;
  orderStatus: OrderStatus;
  orderNumber: string | null;
  orderSource: string;
  paymentStatus: string;
  totals: PosOrderTotals;
  isLoadingOrder: boolean;
  isSubmittingOrder: boolean;
  isCancellingOrder: boolean;
  isSavingNote: boolean;
  mutatingItemKey: string | null;
  orderError: string | null;
  orderFeedback: string | null;
  canRetryLastAction: boolean;
  hasUnsavedNoteChanges: boolean;
  stashedDraftCount: number;
  sessionOrderCount: number;
  sessionTotalAmount: number | null;
  setOrderType: (nextType: BackendPosOrderType) => void;
  selectTable: (tableId: string) => void;
  setOrderNote: (note: string) => void;
  addProduct: (product: Product) => Promise<void>;
  increaseItem: (itemIdOrProductId: string) => Promise<void>;
  decreaseItem: (itemIdOrProductId: string) => Promise<void>;
  removeItem: (itemIdOrProductId: string) => Promise<void>;
  clearDraftCart: () => void;
  submitOrder: () => Promise<BackendPosOrderDto | null>;
  saveOrderNote: () => Promise<boolean>;
  cancelActiveOrder: (reason?: string) => Promise<boolean>;
  startNewOrder: () => void;
  restoreStashedDraft: () => void;
  dismissStashedDraft: () => void;
  retryLastAction: () => Promise<void>;
  dismissOrderError: () => void;
  dismissOrderFeedback: () => void;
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

function isEditableActiveOrder(order: BackendPosOrderDto): boolean {
  const status = order.status.toUpperCase();
  const paymentStatus = order.paymentStatus.toUpperCase();
  return status !== 'CANCELLED' && status !== 'COMPLETED' && paymentStatus !== 'PAID';
}

export function usePosOrder({
  products,
  tables,
  urlOrderId,
  urlTableIdentifier,
  onOrderSynced,
  onTablesNeedRefresh,
}: UsePosOrderOptions): UsePosOrderResult {
  const [orderType, setOrderTypeState] = useState<BackendPosOrderType>('DINE_IN');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [activeOrder, setActiveOrder] = useState<BackendPosOrderDto | null>(null);
  const [draftCart, setDraftCart] = useState<CartItem[]>([]);
  const [orderNote, setOrderNoteState] = useState<string>('');
  const [stashedDraft, setStashedDraft] = useState<DraftSnapshot | null>(null);

  const activeOrderRef = useRef<BackendPosOrderDto | null>(null);
  const draftCartRef = useRef<CartItem[]>([]);
  const orderNoteRef = useRef<string>('');
  const stashedDraftRef = useRef<DraftSnapshot | null>(null);
  const selectedTableIdRef = useRef<string>('');
  const tablesRef = useRef<Table[]>(tables);

  activeOrderRef.current = activeOrder;
  draftCartRef.current = draftCart;
  orderNoteRef.current = orderNote;
  stashedDraftRef.current = stashedDraft;
  selectedTableIdRef.current = selectedTableId;
  tablesRef.current = tables;

  const [isLoadingOrder, setIsLoadingOrder] = useState<boolean>(false);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState<boolean>(false);
  const [isCancellingOrder, setIsCancellingOrder] = useState<boolean>(false);
  const [isSavingNote, setIsSavingNote] = useState<boolean>(false);
  const [mutatingItemKey, setMutatingItemKey] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderFeedback, setOrderFeedback] = useState<string | null>(null);
  const [sessionOrderCount, setSessionOrderCount] = useState<number>(0);

  // Auto-dismiss transient success feedback so stale banners don't linger indefinitely
  useEffect(() => {
    if (!orderFeedback) {
      return;
    }
    const timer = setTimeout(() => {
      if (isMountedRef.current) {
        setOrderFeedback(null);
      }
    }, 4500);
    return () => {
      clearTimeout(timer);
    };
  }, [orderFeedback]);

  const hasUserSelectedTableRef = useRef<boolean>(false);
  const loadSeqRef = useRef<number>(0);
  const inFlightMutationRef = useRef<boolean>(false);
  const draftIdempotencyKeyRef = useRef<string>(generatePosIdempotencyKey());
  const retryHandlerRef = useRef<(() => Promise<void>) | null>(null);
  const [canRetryLastAction, setCanRetryLastAction] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const handledUrlOrderRef = useRef<string | null>(null);
  const handledUrlTableRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const setRetryHandler = useCallback((fn: (() => Promise<void>) | null) => {
    retryHandlerRef.current = fn;
    if (isMountedRef.current) {
      setCanRetryLastAction(Boolean(fn));
    }
  }, []);

  const refreshTablesSafely = useCallback(async () => {
    try {
      await onTablesNeedRefresh?.();
    } catch {
      // Catalog refresh failures are non-fatal after an order write succeeds.
    }
  }, [onTablesNeedRefresh]);

  const applyPersistedOrder = useCallback(
    (order: BackendPosOrderDto) => {
      if (!isMountedRef.current) {
        return;
      }
      setActiveOrder(order);
      setDraftCart([]);
      setOrderNoteState(order.notes ?? '');
      if (order.orderType === 'TAKEAWAY' || order.orderType === 'DELIVERY' || order.orderType === 'DINE_IN') {
        setOrderTypeState(order.orderType);
      }
      if (order.session?.tableId) {
        setSelectedTableId(order.session.tableId);
      }
      setOrderError(null);
      setRetryHandler(null);
      onOrderSynced?.(mapBackendOrderToUiOrder(order));
    },
    [onOrderSynced, setRetryHandler]
  );

  const loadActiveOrderForTable = useCallback(
    async (tableId: string, previousTableId: string = selectedTableIdRef.current) => {
      const switchStartSnapshot = {
        activeOrder: activeOrderRef.current,
        draftCart: draftCartRef.current,
        orderNote: orderNoteRef.current,
        stashedDraft: stashedDraftRef.current,
        selectedTableId: previousTableId,
      };

      if (!isUuid(tableId)) {
        const next = resolveClearTableSelection(switchStartSnapshot);
        setActiveOrder(next.activeOrder);
        setDraftCart(next.draftCart);
        setOrderNoteState(next.orderNote);
        setStashedDraft(next.stashedDraft);
        return;
      }

      const seq = ++loadSeqRef.current;
      setIsLoadingOrder(true);
      setOrderError(null);
      setOrderFeedback(null);
      setRetryHandler(null);

      try {
        const { orders } = await listPosOrders({
          tableId,
          orderType: 'DINE_IN',
          limit: 20,
        });

        if (!isMountedRef.current || seq !== loadSeqRef.current) {
          return;
        }

        const active = orders.find(isEditableActiveOrder) ?? null;
        const next = resolveTableOrderLoaded(switchStartSnapshot, active);

        setActiveOrder(next.activeOrder);
        setDraftCart(next.draftCart);
        setOrderNoteState(next.orderNote);
        setStashedDraft(next.stashedDraft);

        if (next.activeOrder) {
          const count = next.activeOrder.sessionId
            ? orders.filter(
                (o) => o.sessionId === next.activeOrder?.sessionId && isEditableActiveOrder(o)
              ).length
            : 1;
          setSessionOrderCount(count);
          onOrderSynced?.(mapBackendOrderToUiOrder(next.activeOrder));
        } else {
          setSessionOrderCount(0);
          draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
        }
      } catch (err: unknown) {
        if (!isMountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setActiveOrder(null);
        setOrderError(getErrorMessage(err, 'Failed to load table order from database.'));
        setRetryHandler(async () => {
          await loadActiveOrderForTable(tableId);
        });
      } finally {
        if (isMountedRef.current && seq === loadSeqRef.current) {
          setIsLoadingOrder(false);
        }
      }
    },
    [onOrderSynced, setRetryHandler]
  );

  const loadOrderById = useCallback(
    async (orderId: string) => {
      if (!isUuid(orderId)) {
        return;
      }

      const seq = ++loadSeqRef.current;
      setIsLoadingOrder(true);
      setOrderError(null);
      setOrderFeedback(null);
      setRetryHandler(null);

      try {
        const order = await getPosOrderById(orderId);
        if (!isMountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        if (isEditableActiveOrder(order)) {
          applyPersistedOrder(order);
        } else {
          // Completed or cancelled URL order should still display cleanly if opened directly,
          // or for DINE_IN load its table context.
          applyPersistedOrder(order);
        }
      } catch (err: unknown) {
        if (!isMountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setOrderError(getErrorMessage(err, 'Failed to load requested POS order.'));
        setRetryHandler(async () => {
          await loadOrderById(orderId);
        });
      } finally {
        if (isMountedRef.current && seq === loadSeqRef.current) {
          setIsLoadingOrder(false);
        }
      }
    },
    [applyPersistedOrder, setRetryHandler]
  );

  // Sync URL ?orderId= or ?tableId= / initial default PostgreSQL table UUID
  useEffect(() => {
    if (urlOrderId && isUuid(urlOrderId)) {
      if (handledUrlOrderRef.current !== urlOrderId) {
        handledUrlOrderRef.current = urlOrderId;
        void loadOrderById(urlOrderId);
      }
      return;
    }

    if (tables.length === 0) {
      return;
    }

    if (urlTableIdentifier && handledUrlTableRef.current !== urlTableIdentifier) {
      const matched = tables.find(
        (t) =>
          t.id === urlTableIdentifier ||
          (t.legacyId && t.legacyId.toLowerCase() === urlTableIdentifier.toLowerCase()) ||
          t.name.toLowerCase() === urlTableIdentifier.toLowerCase()
      );
      if (matched) {
        handledUrlTableRef.current = urlTableIdentifier;
        hasUserSelectedTableRef.current = true;
        setOrderTypeState('DINE_IN');
        setSelectedTableId(matched.id);
        void loadActiveOrderForTable(matched.id);
        return;
      }
    }

    if (
      orderType === 'DINE_IN' &&
      !hasUserSelectedTableRef.current &&
      (!selectedTableId || !tables.some((t) => t.id === selectedTableId))
    ) {
      const defaultTableId = tables[0].id;
      setSelectedTableId(defaultTableId);
      void loadActiveOrderForTable(defaultTableId);
    }
  }, [
    urlOrderId,
    urlTableIdentifier,
    tables,
    orderType,
    selectedTableId,
    loadOrderById,
    loadActiveOrderForTable,
  ]);

  const setOrderType = useCallback(
    (nextType: BackendPosOrderType) => {
      if (nextType === orderType) {
        return;
      }

      setOrderError(null);
      setOrderFeedback(null);
      setRetryHandler(null);
      setOrderTypeState(nextType);
      draftIdempotencyKeyRef.current = generatePosIdempotencyKey();

      if (activeOrder) {
        // Switching order type while viewing a persisted order opens a clean draft of the new type.
        setActiveOrder(null);
        setDraftCart([]);
        setOrderNoteState('');
      }

      if (nextType === 'DINE_IN' && selectedTableId && isUuid(selectedTableId) && draftCart.length === 0) {
        void loadActiveOrderForTable(selectedTableId);
      }
    },
    [orderType, activeOrder, selectedTableId, draftCart.length, loadActiveOrderForTable, setRetryHandler]
  );

  const selectTable = useCallback(
    (newTableId: string) => {
      const previousTableId = selectedTableIdRef.current;
      hasUserSelectedTableRef.current = true;
      setSelectedTableId(newTableId);
      setOrderError(null);
      setOrderFeedback(null);
      setRetryHandler(null);
      draftIdempotencyKeyRef.current = generatePosIdempotencyKey();

      if (!newTableId) {
        const next = resolveClearTableSelection({
          activeOrder: activeOrderRef.current,
          draftCart: draftCartRef.current,
          orderNote: orderNoteRef.current,
          stashedDraft: stashedDraftRef.current,
          selectedTableId: previousTableId,
        });
        setActiveOrder(next.activeOrder);
        setDraftCart(next.draftCart);
        setOrderNoteState(next.orderNote);
        setStashedDraft(next.stashedDraft);
        return;
      }

      void loadActiveOrderForTable(newTableId, previousTableId);
    },
    [loadActiveOrderForTable, setRetryHandler]
  );

  const setOrderNote = useCallback((note: string) => {
    setOrderNoteState(note);
  }, []);

  const runMutation = useCallback(
    async <T,>(
      itemKey: string | null,
      fn: () => Promise<T>,
      retryFn: () => Promise<void>,
      fallbackError: string
    ): Promise<T | null> => {
      if (inFlightMutationRef.current) {
        return null;
      }
      inFlightMutationRef.current = true;
      setMutatingItemKey(itemKey);
      setOrderError(null);
      setOrderFeedback(null);
      setRetryHandler(null);

      try {
        return await fn();
      } catch (err: unknown) {
        if (isMountedRef.current) {
          setOrderError(getErrorMessage(err, fallbackError));
          setRetryHandler(retryFn);
        }
        return null;
      } finally {
        inFlightMutationRef.current = false;
        if (isMountedRef.current) {
          setMutatingItemKey(null);
        }
      }
    },
    [setRetryHandler]
  );

  const findPersistedItem = useCallback(
    (itemIdOrProductId: string) => {
      if (!activeOrder) {
        return undefined;
      }
      return activeOrder.items.find(
        (item) => item.id === itemIdOrProductId || item.productId === itemIdOrProductId
      );
    },
    [activeOrder]
  );

  const addProduct = useCallback(
    async (product: Product) => {
      if (product.available === false || product.inStock === false || product.stock === 0) {
        return;
      }

      if (!activeOrder) {
        draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
        setOrderError(null);
        setOrderFeedback(null);
        setDraftCart((prev) => {
          const idx = prev.findIndex((item) => item.productId === product.id);
          if (idx > -1) {
            return prev.map((item, index) => {
              if (index !== idx) return item;
              const nextQty = item.quantity + 1;
              return {
                ...item,
                quantity: nextQty,
                lineTotal: Number((item.price * nextQty).toFixed(2)),
              };
            });
          }
          const newItem: CartItem = {
            id: product.id,
            productId: product.id,
            name: product.name,
            price: product.price,
            unitPrice: product.price,
            quantity: 1,
            image: product.image,
            lineTotal: product.price,
          };
          return [...prev, newItem];
        });
        return;
      }

      const existingItem = activeOrder.items.find(
        (item) => item.productId === product.id && !item.instructions
      );
      const itemKey = existingItem?.id ?? product.id;

      await runMutation(
        itemKey,
        async () => {
          const updated = existingItem
            ? await updatePosOrderItem(activeOrder.id, existingItem.id, {
                quantity: existingItem.quantity + 1,
              })
            : await addPosOrderItem(activeOrder.id, {
                productId: product.id,
                quantity: 1,
              });
          applyPersistedOrder(updated);
          await refreshTablesSafely();
        },
        async () => {
          await addProduct(product);
        },
        'Failed to add item to order.'
      );
    },
    [activeOrder, applyPersistedOrder, refreshTablesSafely, runMutation]
  );

  const increaseItem = useCallback(
    async (itemIdOrProductId: string) => {
      if (!activeOrder) {
        draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
        setOrderFeedback(null);
        setDraftCart((prev) =>
          prev.map((item) => {
            if (item.id === itemIdOrProductId || item.productId === itemIdOrProductId) {
              const nextQty = item.quantity + 1;
              return {
                ...item,
                quantity: nextQty,
                lineTotal: Number((item.price * nextQty).toFixed(2)),
              };
            }
            return item;
          })
        );
        return;
      }

      const target = findPersistedItem(itemIdOrProductId);
      if (!target) {
        return;
      }

      await runMutation(
        target.id,
        async () => {
          const updated = await updatePosOrderItem(activeOrder.id, target.id, {
            quantity: target.quantity + 1,
          });
          applyPersistedOrder(updated);
          await refreshTablesSafely();
        },
        async () => {
          await increaseItem(target.id);
        },
        'Failed to increase item quantity.'
      );
    },
    [activeOrder, applyPersistedOrder, findPersistedItem, refreshTablesSafely, runMutation]
  );

  const decreaseItem = useCallback(
    async (itemIdOrProductId: string) => {
      if (!activeOrder) {
        draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
        setOrderFeedback(null);
        setDraftCart((prev) =>
          prev.map((item) => {
            if (item.id === itemIdOrProductId || item.productId === itemIdOrProductId) {
              if (item.quantity <= 1) {
                return item;
              }
              const nextQty = item.quantity - 1;
              return {
                ...item,
                quantity: nextQty,
                lineTotal: Number((item.price * nextQty).toFixed(2)),
              };
            }
            return item;
          })
        );
        return;
      }

      const target = findPersistedItem(itemIdOrProductId);
      if (!target || target.quantity <= 1) {
        return;
      }

      await runMutation(
        target.id,
        async () => {
          const updated = await updatePosOrderItem(activeOrder.id, target.id, {
            quantity: target.quantity - 1,
          });
          applyPersistedOrder(updated);
          await refreshTablesSafely();
        },
        async () => {
          await decreaseItem(target.id);
        },
        'Failed to decrease item quantity.'
      );
    },
    [activeOrder, applyPersistedOrder, findPersistedItem, refreshTablesSafely, runMutation]
  );

  const removeItem = useCallback(
    async (itemIdOrProductId: string) => {
      if (!activeOrder) {
        draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
        setOrderFeedback(null);
        setDraftCart((prev) =>
          prev.filter(
            (item) => item.id !== itemIdOrProductId && item.productId !== itemIdOrProductId
          )
        );
        return;
      }

      const target = findPersistedItem(itemIdOrProductId);
      if (!target) {
        return;
      }

      await runMutation(
        target.id,
        async () => {
          const updated = await removePosOrderItem(activeOrder.id, target.id);
          applyPersistedOrder(updated);
          await refreshTablesSafely();
        },
        async () => {
          await removeItem(target.id);
        },
        'Failed to remove item from order.'
      );
    },
    [activeOrder, applyPersistedOrder, findPersistedItem, refreshTablesSafely, runMutation]
  );

  const clearDraftCart = useCallback(() => {
    if (activeOrder) {
      // Clear button on a persisted order resets to a clean draft without mutating or cancelling DB order.
      setActiveOrder(null);
      setOrderNoteState('');
      setOrderFeedback(null);
      setOrderError(null);
      setRetryHandler(null);
      setSessionOrderCount(0);
    }
    setDraftCart([]);
    setStashedDraft(null);
    draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
  }, [activeOrder, setRetryHandler]);

  const submitOrder = useCallback(async (): Promise<BackendPosOrderDto | null> => {
    if (activeOrder) {
      return activeOrder;
    }

    if (inFlightMutationRef.current) {
      return null;
    }

    if (draftCart.length === 0) {
      setOrderError('Add at least one item before submitting the order.');
      return null;
    }

    if (orderType === 'DINE_IN' && !isUuid(selectedTableId)) {
      setOrderError('Please select a table before submitting a Dine In order.');
      return null;
    }

    inFlightMutationRef.current = true;
    setIsSubmittingOrder(true);
    setOrderError(null);
    setOrderFeedback(null);
    setRetryHandler(null);

    const idempotencyKey = draftIdempotencyKeyRef.current;

    try {
      const { order } = await createPosOrder({
        orderType,
        ...(orderType === 'DINE_IN' ? { tableId: selectedTableId } : {}),
        idempotencyKey,
        notes: orderNote.trim() ? orderNote.trim() : null,
        items: draftCart.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
        })),
      });

      draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
      setStashedDraft(null);
      applyPersistedOrder(order);
      if (isMountedRef.current) {
        setOrderFeedback(`Order ${order.orderNumber} saved.`);
      }
      await refreshTablesSafely();
      return order;
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setOrderError(getErrorMessage(err, 'Failed to create POS order. Please retry.'));
        setRetryHandler(async () => {
          await submitOrder();
        });
      }
      return null;
    } finally {
      inFlightMutationRef.current = false;
      if (isMountedRef.current) {
        setIsSubmittingOrder(false);
      }
    }
  }, [
    activeOrder,
    applyPersistedOrder,
    draftCart,
    orderNote,
    orderType,
    refreshTablesSafely,
    selectedTableId,
    setRetryHandler,
  ]);

  const saveOrderNote = useCallback(async (): Promise<boolean> => {
    if (!activeOrder || inFlightMutationRef.current) {
      return false;
    }

    inFlightMutationRef.current = true;
    setIsSavingNote(true);
    setOrderError(null);
    setOrderFeedback(null);
    setRetryHandler(null);

    const nextNotes = orderNote.trim() ? orderNote.trim() : null;

    try {
      const updated = await updatePosOrder(activeOrder.id, { notes: nextNotes });
      applyPersistedOrder(updated);
      if (isMountedRef.current) {
        setOrderFeedback(`Order ${updated.orderNumber} note updated.`);
      }
      return true;
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setOrderError(getErrorMessage(err, 'Failed to update order note.'));
        setRetryHandler(async () => {
          await saveOrderNote();
        });
      }
      return false;
    } finally {
      inFlightMutationRef.current = false;
      if (isMountedRef.current) {
        setIsSavingNote(false);
      }
    }
  }, [activeOrder, applyPersistedOrder, orderNote, setRetryHandler]);

  const cancelActiveOrder = useCallback(
    async (reason?: string): Promise<boolean> => {
      if (!activeOrder || inFlightMutationRef.current) {
        return false;
      }

      inFlightMutationRef.current = true;
      setIsCancellingOrder(true);
      setOrderError(null);
      setOrderFeedback(null);
      setRetryHandler(null);

      try {
        const cancelled = await cancelPosOrder(activeOrder.id, { reason });
        if (!isMountedRef.current) {
          return true;
        }
        onOrderSynced?.(mapBackendOrderToUiOrder(cancelled));
        setActiveOrder(null);
        setDraftCart([]);
        setOrderNoteState('');
        setSessionOrderCount(0);
        draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
        setOrderFeedback(`Order ${cancelled.orderNumber} cancelled.`);
        await refreshTablesSafely();
        return true;
      } catch (err: unknown) {
        if (isMountedRef.current) {
          setOrderError(getErrorMessage(err, 'Failed to cancel order.'));
          setRetryHandler(async () => {
            await cancelActiveOrder(reason);
          });
        }
        return false;
      } finally {
        inFlightMutationRef.current = false;
        if (isMountedRef.current) {
          setIsCancellingOrder(false);
        }
      }
    },
    [activeOrder, onOrderSynced, refreshTablesSafely, setRetryHandler]
  );

  const startNewOrder = useCallback(() => {
    setActiveOrder(null);
    setDraftCart([]);
    setOrderNoteState('');
    setStashedDraft(null);
    setSessionOrderCount(0);
    setOrderError(null);
    setOrderFeedback(null);
    setRetryHandler(null);
    draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
  }, [setRetryHandler]);

  const restoreStashedDraft = useCallback(() => {
    const next = resolveRestoreStashedDraft(
      {
        activeOrder: activeOrderRef.current,
        draftCart: draftCartRef.current,
        orderNote: orderNoteRef.current,
        stashedDraft: stashedDraftRef.current,
        selectedTableId: selectedTableIdRef.current,
      },
      tablesRef.current
    );
    setActiveOrder(next.activeOrder);
    setDraftCart(next.draftCart);
    setOrderNoteState(next.orderNote);
    setStashedDraft(next.stashedDraft);
    setSelectedTableId(next.selectedTableId ?? '');
    setSessionOrderCount(0);
    setOrderError(null);
    setOrderFeedback(null);
    setRetryHandler(null);
    draftIdempotencyKeyRef.current = generatePosIdempotencyKey();
  }, [setRetryHandler]);

  const dismissStashedDraft = useCallback(() => {
    setStashedDraft(null);
  }, []);

  const retryLastAction = useCallback(async () => {
    const fn = retryHandlerRef.current;
    if (fn) {
      await fn();
    }
  }, []);

  const dismissOrderError = useCallback(() => {
    setOrderError(null);
    setRetryHandler(null);
  }, [setRetryHandler]);

  const dismissOrderFeedback = useCallback(() => {
    setOrderFeedback(null);
  }, []);

  const cart = useMemo(() => {
    if (activeOrder) {
      return mapBackendOrderToCartItems(activeOrder, products);
    }
    return draftCart;
  }, [activeOrder, draftCart, products]);

  const totals: PosOrderTotals = useMemo(() => {
    if (activeOrder) {
      return {
        subtotal: parseMoneyAmount(activeOrder.subtotal),
        tax: parseMoneyAmount(activeOrder.taxAmount),
        serviceCharge: parseMoneyAmount(activeOrder.serviceChargeAmount),
        discount: parseMoneyAmount(activeOrder.discountAmount),
        total: parseMoneyAmount(activeOrder.total),
      };
    }

    const subtotal = Number(
      draftCart.reduce((sum, item) => sum + item.lineTotal, 0).toFixed(2)
    );
    return {
      subtotal,
      tax: 0,
      serviceCharge: 0,
      discount: 0,
      total: subtotal,
    };
  }, [activeOrder, draftCart]);

  const hasUnsavedNoteChanges = useMemo(() => {
    if (!activeOrder) {
      return false;
    }
    return orderNote.trim() !== (activeOrder.notes ?? '').trim();
  }, [activeOrder, orderNote]);

  const sessionTotalAmount = useMemo(() => {
    if (!activeOrder?.session?.totalAmount) {
      return null;
    }
    return parseMoneyAmount(activeOrder.session.totalAmount);
  }, [activeOrder]);

  return {
    orderType,
    uiOrderType: activeOrder ? mapBackendOrderTypeToUi(activeOrder.orderType) : mapBackendOrderTypeToUi(orderType),
    selectedTableId,
    activeOrder,
    cart,
    orderNote,
    orderStatus: activeOrder ? mapBackendOrderStatusToUi(activeOrder.status) : 'Draft',
    orderNumber: activeOrder?.orderNumber ?? null,
    orderSource: activeOrder?.source ?? 'POS',
    paymentStatus: activeOrder?.paymentStatus ?? 'UNPAID',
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
    stashedDraftCount: stashedDraft?.items.length ?? 0,
    sessionOrderCount,
    sessionTotalAmount,
    setOrderType,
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
  };
}
