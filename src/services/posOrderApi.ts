/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CartItem, Order, OrderStatus, OrderType, Product } from '../types';
import { apiClient } from './api/client';
import { QueryParamValue } from './api/config';
import { ApiError } from './api/errors';

export type BackendPosOrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
export type BackendPosOrderStatus =
  | 'PENDING'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'CANCELLED';
export type BackendPosPaymentStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';

export interface BackendPosOrderItemDto {
  id: string;
  orderId: string;
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  instructions: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface BackendPosOrderDto {
  id: string;
  orderNumber: string;
  source: string;
  orderType: BackendPosOrderType | string;
  status: BackendPosOrderStatus | string;
  paymentStatus: BackendPosPaymentStatus | string;
  sessionId: string | null;
  customerId: string | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
  } | null;
  session: {
    id: string;
    sessionNumber: string;
    status: string;
    tableId: string;
    totalAmount: string;
    table: {
      id: string;
      legacyId: string | null;
      name: string;
      section: string;
      status: string;
    };
  } | null;
  subtotal: string;
  taxAmount: string;
  serviceChargeAmount: string;
  discountAmount: string;
  total: string;
  notes: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: BackendPosOrderItemDto[];
}

export interface PosOrderItemInputPayload {
  productId: string;
  quantity: number;
  instructions?: string | null;
}

export interface CreatePosOrderPayload {
  orderType: BackendPosOrderType;
  tableId?: string;
  sessionId?: string;
  customerId?: string;
  idempotencyKey?: string;
  notes?: string | null;
  items: PosOrderItemInputPayload[];
}

export interface ListPosOrdersParams {
  orderType?: BackendPosOrderType;
  status?: BackendPosOrderStatus;
  paymentStatus?: BackendPosPaymentStatus;
  sessionId?: string;
  tableId?: string;
  limit?: number;
}

export interface AddPosOrderItemPayload {
  productId: string;
  quantity: number;
  instructions?: string | null;
}

export interface UpdatePosOrderItemPayload {
  quantity?: number;
  instructions?: string | null;
}

export interface UpdatePosOrderPayload {
  status?: 'PENDING' | 'PREPARING' | 'READY' | 'SERVED';
  notes?: string | null;
}

export interface CancelPosOrderPayload {
  reason?: string | null;
}

interface BackendPosOrdersListResponse {
  success: boolean;
  data: {
    orders: BackendPosOrderDto[];
    total: number;
  };
}

interface BackendPosOrderSingleResponse {
  success: boolean;
  data: {
    order: BackendPosOrderDto;
    idempotentReplay?: boolean;
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function parseMoneyAmount(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (!value) {
    return 0;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function generatePosIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function mapBackendOrderStatusToUi(status: string | null | undefined): OrderStatus {
  switch ((status || '').toUpperCase()) {
    case 'PREPARING':
      return 'Preparing';
    case 'READY':
      return 'Ready';
    case 'SERVED':
      return 'Served';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'PENDING':
    default:
      return 'Pending';
  }
}

export function mapBackendOrderTypeToUi(orderType: string | null | undefined): OrderType {
  switch ((orderType || '').toUpperCase()) {
    case 'TAKEAWAY':
      return 'Takeaway';
    case 'DELIVERY':
      return 'Delivery';
    case 'DINE_IN':
    default:
      return 'Dine In';
  }
}

/**
 * Converts authoritative PostgreSQL OrderItem records into TicketPanel CartItem view models.
 * Always derives unitPrice and lineTotal from backend string amounts.
 */
export function mapBackendOrderToCartItems(
  order: BackendPosOrderDto,
  catalogProducts: Product[] = []
): CartItem[] {
  return order.items.map((item) => {
    const matchedProduct = catalogProducts.find(
      (p) => (item.productId && p.id === item.productId) || p.name === item.productName
    );
    const unitPrice = parseMoneyAmount(item.unitPrice);
    const lineTotal = parseMoneyAmount(item.lineTotal);
    return {
      id: item.id,
      productId: item.productId || item.id,
      name: item.productName,
      price: unitPrice,
      unitPrice,
      quantity: item.quantity,
      image: matchedProduct?.image || '',
      lineTotal,
    };
  });
}

/**
 * Maps a PostgreSQL PosOrderDto into the shared frontend Order shape.
 */
export function mapBackendOrderToUiOrder(order: BackendPosOrderDto): Order {
  const uiType = mapBackendOrderTypeToUi(order.orderType);
  const tableName =
    order.session?.table?.name ||
    (uiType === 'Takeaway' ? 'Takeaway' : uiType === 'Delivery' ? 'Delivery' : 'Walk-in');
  const paymentStatus =
    order.paymentStatus === 'PAID'
      ? 'PAID'
      : order.paymentStatus === 'PARTIALLY_PAID'
        ? 'Pending'
        : 'UNPAID';

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    table: tableName,
    tableId: order.session?.tableId,
    source: order.source,
    customer: order.customer?.name || tableName,
    orderType: uiType,
    items: order.items.map((item) => ({
      id: item.id,
      name: item.productName,
      quantity: item.quantity,
      unitPrice: parseMoneyAmount(item.unitPrice),
      lineTotal: parseMoneyAmount(item.lineTotal),
    })),
    total: parseMoneyAmount(order.total),
    paymentStatus,
    status: mapBackendOrderStatusToUi(order.status),
    dateTime: order.createdAt,
    note: order.notes ?? undefined,
  };
}

function cleanQueryParams(
  params?: Record<string, QueryParamValue>
): Record<string, QueryParamValue> | undefined {
  if (!params) {
    return undefined;
  }
  const clean: Record<string, QueryParamValue> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      clean[key] = typeof value === 'string' ? value.trim() : value;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

function assertSingleOrderResponse(
  response: BackendPosOrderSingleResponse | undefined,
  actionLabel: string
): { order: BackendPosOrderDto; idempotentReplay: boolean } {
  if (!response?.success || !response.data?.order) {
    throw new ApiError({
      message: `Unexpected response format received while ${actionLabel}.`,
      status: 200,
      code: 'INVALID_RESPONSE',
      category: 'UNEXPECTED_RESPONSE',
    });
  }
  return {
    order: response.data.order,
    idempotentReplay: Boolean(response.data.idempotentReplay),
  };
}

/**
 * GET /api/pos/orders
 */
export async function listPosOrders(
  params?: ListPosOrdersParams
): Promise<{ orders: BackendPosOrderDto[]; total: number }> {
  const response = await apiClient.get<BackendPosOrdersListResponse>('/pos/orders', {
    params: cleanQueryParams(params as Record<string, QueryParamValue> | undefined),
  });

  if (!response?.success || !response.data || !Array.isArray(response.data.orders)) {
    throw new ApiError({
      message: 'Unexpected response format received from POS orders service.',
      status: 200,
      code: 'INVALID_RESPONSE',
      category: 'UNEXPECTED_RESPONSE',
    });
  }

  return {
    orders: response.data.orders,
    total: response.data.total,
  };
}

/**
 * GET /api/pos/orders/:orderId
 */
export async function getPosOrderById(orderId: string): Promise<BackendPosOrderDto> {
  const response = await apiClient.get<BackendPosOrderSingleResponse>(`/pos/orders/${orderId}`);
  return assertSingleOrderResponse(response, 'loading order').order;
}

/**
 * POST /api/pos/orders
 * Sanitizes DINE_IN vs TAKEAWAY/DELIVERY table/session rules before calling backend.
 */
export async function createPosOrder(
  payload: CreatePosOrderPayload
): Promise<{ order: BackendPosOrderDto; idempotentReplay: boolean }> {
  const trimmedNotes = payload.notes?.trim() ? payload.notes.trim() : null;

  const body: CreatePosOrderPayload = {
    orderType: payload.orderType,
    items: payload.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      ...(item.instructions?.trim() ? { instructions: item.instructions.trim() } : {}),
    })),
    ...(payload.customerId ? { customerId: payload.customerId } : {}),
    ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
    ...(trimmedNotes !== null ? { notes: trimmedNotes } : {}),
  };

  if (payload.orderType !== 'DINE_IN') {
    throw new ApiError({
      message: 'Only Dine-In orders are supported in POS.',
      status: 400,
      code: 'VALIDATION_ERROR',
      category: 'VALIDATION',
    });
  }

  if (payload.orderType === 'DINE_IN') {
    if (!payload.tableId && !payload.sessionId) {
      throw new ApiError({
        message: 'Please select a table before submitting a Dine In order.',
        status: 400,
        code: 'VALIDATION_ERROR',
        category: 'VALIDATION',
      });
    }
    if (payload.tableId) {
      body.tableId = payload.tableId;
    }
    if (payload.sessionId) {
      body.sessionId = payload.sessionId;
    }
  }

  const response = await apiClient.post<BackendPosOrderSingleResponse>('/pos/orders', body);

  return assertSingleOrderResponse(response, 'creating order');
}

/**
 * POST /api/pos/orders/:orderId/items
 */
export async function addPosOrderItem(
  orderId: string,
  payload: AddPosOrderItemPayload
): Promise<BackendPosOrderDto> {
  const body: AddPosOrderItemPayload = {
    productId: payload.productId,
    quantity: payload.quantity,
    ...(payload.instructions?.trim() ? { instructions: payload.instructions.trim() } : {}),
  };

  const response = await apiClient.post<BackendPosOrderSingleResponse>(
    `/pos/orders/${orderId}/items`,
    body
  );
  return assertSingleOrderResponse(response, 'adding item to order').order;
}

/**
 * PATCH /api/pos/orders/:orderId/items/:itemId
 */
export async function updatePosOrderItem(
  orderId: string,
  itemId: string,
  payload: UpdatePosOrderItemPayload
): Promise<BackendPosOrderDto> {
  const response = await apiClient.patch<BackendPosOrderSingleResponse>(
    `/pos/orders/${orderId}/items/${itemId}`,
    payload
  );
  return assertSingleOrderResponse(response, 'updating order item').order;
}

/**
 * DELETE /api/pos/orders/:orderId/items/:itemId
 */
export async function removePosOrderItem(
  orderId: string,
  itemId: string
): Promise<BackendPosOrderDto> {
  const response = await apiClient.delete<BackendPosOrderSingleResponse>(
    `/pos/orders/${orderId}/items/${itemId}`
  );
  return assertSingleOrderResponse(response, 'removing order item').order;
}

/**
 * PATCH /api/pos/orders/:orderId
 */
export async function updatePosOrder(
  orderId: string,
  payload: UpdatePosOrderPayload
): Promise<BackendPosOrderDto> {
  const response = await apiClient.patch<BackendPosOrderSingleResponse>(
    `/pos/orders/${orderId}`,
    payload
  );
  return assertSingleOrderResponse(response, 'updating order').order;
}

/**
 * POST /api/pos/orders/:orderId/cancel
 */
export async function cancelPosOrder(
  orderId: string,
  payload: CancelPosOrderPayload = {}
): Promise<BackendPosOrderDto> {
  const body = payload.reason?.trim() ? { reason: payload.reason.trim() } : {};
  const response = await apiClient.post<BackendPosOrderSingleResponse>(
    `/pos/orders/${orderId}/cancel`,
    body
  );
  return assertSingleOrderResponse(response, 'cancelling order').order;
}
