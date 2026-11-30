/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CartItem, Table } from '../types';
import { BackendPosOrderDto } from '../services/posOrderApi';
import { DEFAULT_PRODUCT_IMAGE } from '../services/cloudinary';
import { formatPrice } from '../utils/format';

export interface DraftSnapshot {
  items: CartItem[];
  note: string;
  tableId?: string;
}

export interface OrderSwitchState {
  activeOrder: BackendPosOrderDto | null;
  draftCart: CartItem[];
  orderNote: string;
  stashedDraft: DraftSnapshot | null;
  selectedTableId?: string;
}

/**
 * Resolves ticket state when table selection is cleared (e.g. empty table option).
 * - Preserves unsaved draft items & note when currently in draft mode.
 * - Clears persisted order context cleanly if the cashier was viewing a submitted order.
 */
export function resolveClearTableSelection(state: OrderSwitchState): OrderSwitchState {
  if (state.activeOrder !== null) {
    return {
      activeOrder: null,
      draftCart: [],
      orderNote: '',
      stashedDraft: state.stashedDraft,
    };
  }
  return state;
}

/**
 * Resolves ticket state when switching to a table after fetching its active persisted order.
 * - If the target table has an active persisted order: loads that order without mixing draft items,
 *   while safely stashing any non-empty unsaved draft instead of silently discarding it.
 * - If the target table is empty (no active order):
 *   - From Draft mode -> preserves unsaved draftCart and orderNote across empty tables.
 *   - From Persisted-order mode -> resets cleanly to an empty draft for the new table.
 */
export function resolveTableOrderLoaded(
  prevStateAtSwitchStart: OrderSwitchState,
  loadedActiveOrder: BackendPosOrderDto | null
): OrderSwitchState {
  if (loadedActiveOrder !== null) {
    const hasUnsavedDraft =
      prevStateAtSwitchStart.activeOrder === null &&
      prevStateAtSwitchStart.draftCart.length > 0;

    return {
      activeOrder: loadedActiveOrder,
      draftCart: [],
      orderNote: loadedActiveOrder.notes ?? '',
      stashedDraft: hasUnsavedDraft
        ? {
            items: prevStateAtSwitchStart.draftCart,
            note: prevStateAtSwitchStart.orderNote,
            tableId: prevStateAtSwitchStart.selectedTableId,
          }
        : prevStateAtSwitchStart.stashedDraft,
    };
  }

  if (prevStateAtSwitchStart.activeOrder === null) {
    return {
      activeOrder: null,
      draftCart: prevStateAtSwitchStart.draftCart,
      orderNote: prevStateAtSwitchStart.orderNote,
      stashedDraft: prevStateAtSwitchStart.stashedDraft,
    };
  }

  return {
    activeOrder: null,
    draftCart: [],
    orderNote: '',
    stashedDraft: prevStateAtSwitchStart.stashedDraft,
  };
}

/**
 * Returns true only when a table is available for starting a new draft/order.
 */
export function isPosTableAvailable(table: Table): boolean {
  const normalizedStatus = (table.status || '').toLowerCase();
  return (
    normalizedStatus !== 'occupied' &&
    normalizedStatus !== 'busy' &&
    normalizedStatus !== 'reserved' &&
    !table.isActive
  );
}

/**
 * Restores a paused unsaved draft cleanly into draft mode without modifying any persisted order
 * or retaining an occupied table selection.
 */
export function resolveRestoreStashedDraft(
  state: OrderSwitchState,
  tables?: Table[]
): OrderSwitchState {
  if (!state.stashedDraft) {
    return state;
  }

  const originalTableId = state.stashedDraft.tableId;
  let nextSelectedTableId = '';

  if (originalTableId) {
    if (tables) {
      const originalTable = tables.find((t) => t.id === originalTableId);
      if (originalTable && isPosTableAvailable(originalTable)) {
        nextSelectedTableId = originalTableId;
      }
    } else if (originalTableId !== state.selectedTableId) {
      nextSelectedTableId = originalTableId;
    }
  }

  return {
    activeOrder: null,
    draftCart: state.stashedDraft.items,
    orderNote: state.stashedDraft.note,
    stashedDraft: null,
    selectedTableId: nextSelectedTableId,
  };
}

/**
 * Aggregates cart item quantities keyed by PostgreSQL productId.
 * Zero-quantity entries are omitted so product cards hide badges at 0.
 */
export function buildCartQuantityMap(cart: CartItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of cart) {
    if (item.quantity > 0 && item.productId) {
      counts[item.productId] = (counts[item.productId] ?? 0) + item.quantity;
    }
  }
  return counts;
}

/**
 * Maps an active mutation key (which may be a persisted OrderItem.id or a new Product.id)
 * to the corresponding Product.id for per-card loading feedback.
 */
export function resolveMutatingProductId(
  mutatingItemKey: string | null,
  cart: CartItem[]
): string | null {
  if (!mutatingItemKey) {
    return null;
  }
  const matched = cart.find(
    (item) => item.id === mutatingItemKey || item.productId === mutatingItemKey
  );
  return matched ? matched.productId : mutatingItemKey;
}

/**
 * Resolves a ticket item image safely with DEFAULT_PRODUCT_IMAGE fallback
 * for empty strings or previously errored image URLs.
 */
export function resolveTicketItemImage(
  image: string | null | undefined,
  hasFailed = false
): string {
  if (hasFailed || !image || image.trim().length === 0) {
    return DEFAULT_PRODUCT_IMAGE;
  }
  return image;
}

/**
 * Formats a POS table dropdown label clearly distinguishing AVAILABLE, OCCUPIED,
 * and RESERVED tables along with active occupied amounts when present.
 */
export function formatPosTableOptionLabel(table: Table): string {
  const normalizedStatus = (table.status || '').toLowerCase();
  const isOccupied =
    normalizedStatus === 'occupied' ||
    normalizedStatus === 'busy' ||
    Boolean(table.isActive);

  if (isOccupied) {
    const amountSuffix =
      typeof table.totalAmount === 'number' && table.totalAmount > 0
        ? ` · ${formatPrice(table.totalAmount)}`
        : '';
    return `${table.name} — OCCUPIED${amountSuffix} (${table.section})`;
  }

  if (normalizedStatus === 'reserved') {
    return `${table.name} — RESERVED (${table.section} · ${table.seats} Seats)`;
  }

  return `${table.name} — AVAILABLE (${table.section} · ${table.seats} Seats)`;
}

export interface MultiOrderSessionInfo {
  isMultiOrderSession: boolean;
  sessionTotal: number;
  orderCount: number;
}

/**
 * Determines whether a DINE_IN session holds additional active orders whose
 * combined session total exceeds the single displayed order total.
 */
export function getMultiOrderSessionInfo(params: {
  orderType: string;
  isExistingOrder: boolean;
  displayedOrderTotal: number;
  sessionTotal: number | null | undefined;
  sessionOrderCount?: number;
}): MultiOrderSessionInfo | null {
  if (
    params.orderType !== 'DINE_IN' ||
    !params.isExistingOrder ||
    params.sessionTotal === null ||
    params.sessionTotal === undefined ||
    !Number.isFinite(params.sessionTotal)
  ) {
    return null;
  }

  const hasLargerSessionTotal = params.sessionTotal - params.displayedOrderTotal > 0.005;
  const orderCount =
    typeof params.sessionOrderCount === 'number' && params.sessionOrderCount > 1
      ? params.sessionOrderCount
      : hasLargerSessionTotal
        ? 2
        : 1;

  if (!hasLargerSessionTotal || orderCount <= 1) {
    return null;
  }

  return {
    isMultiOrderSession: true,
    sessionTotal: params.sessionTotal,
    orderCount,
  };
}
