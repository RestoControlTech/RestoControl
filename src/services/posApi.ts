/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Category, Product, Table, TableStatus } from '../types';
import { apiClient } from './api/client';
import { QueryParamValue } from './api/config';
import { ApiError } from './api/errors';

export interface BackendPosProductDto {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string | null;
  price: string;
  stockQuantity: number;
  trackStock: boolean;
  isAvailable: boolean;
  isPopular: boolean;
  imageUrl: string | null;
  prepTime: number | null;
  kitchenStation: string | null;
}

export interface BackendPosCategoryDto {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
}

export interface BackendPosTableDto {
  id: string;
  legacyId: string | null;
  name: string;
  section: string;
  seats: number;
  status: string;
  qrCodeUrl: string | null;
  isActive: boolean;
  totalAmount: string;
  lastActivityAt: string | null;
}

export interface BackendPosProductsResponse {
  success: boolean;
  data: {
    products: BackendPosProductDto[];
    total: number;
  };
}

export interface BackendPosCategoriesResponse {
  success: boolean;
  data: {
    categories: BackendPosCategoryDto[];
    total: number;
  };
}

export interface BackendPosTablesResponse {
  success: boolean;
  data: {
    tables: BackendPosTableDto[];
    total: number;
  };
}

export interface PosProductsQueryParams {
  categoryId?: string;
  search?: string;
  availableOnly?: boolean;
}

export interface PosCategoriesQueryParams {
  activeOnly?: boolean;
}

export interface PosTablesQueryParams {
  status?: 'AVAILABLE' | 'BUSY' | 'OCCUPIED' | 'RESERVED';
  activeOnly?: boolean;
}

function parseMoneyAmount(value: string | null | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapTableStatus(status: string | null | undefined): TableStatus {
  switch ((status || '').toUpperCase()) {
    case 'BUSY':
      return 'Busy';
    case 'OCCUPIED':
      return 'Occupied';
    case 'RESERVED':
      return 'Reserved';
    case 'AVAILABLE':
    default:
      return 'Available';
  }
}

/**
 * Maps a PostgreSQL POS Product DTO to the frontend Product model.
 * When trackStock is false, availability relies on isAvailable without falsely marking
 * products out-of-stock due to stockQuantity === 0.
 */
export function mapBackendPosProduct(dto: BackendPosProductDto): Product {
  const inStock = dto.isAvailable && (!dto.trackStock || dto.stockQuantity > 0);
  return {
    id: dto.id,
    name: dto.name,
    categoryId: dto.categoryId,
    category: dto.categoryName,
    price: parseMoneyAmount(dto.price),
    image: dto.imageUrl ?? '',
    description: dto.description ?? '',
    available: inStock,
    inStock,
    popular: dto.isPopular,
    stock: dto.trackStock ? dto.stockQuantity : inStock ? 99 : 0,
    badge: dto.isPopular ? 'POPULAR' : null,
  };
}

/**
 * Maps a PostgreSQL POS Category DTO to the frontend Category model.
 */
export function mapBackendPosCategory(dto: BackendPosCategoryDto): Category {
  return {
    id: dto.id,
    label: dto.name,
  };
}

/**
 * Maps a PostgreSQL POS Table DTO to the frontend Table model while preserving
 * backend UUID as `id` and optional legacy code in `legacyId`.
 */
export function mapBackendPosTable(dto: BackendPosTableDto): Table {
  return {
    id: dto.id,
    legacyId: dto.legacyId,
    name: dto.name,
    section: dto.section,
    seats: dto.seats,
    status: mapTableStatus(dto.status),
    qrCodeUrl: dto.qrCodeUrl ?? '',
    isActive: dto.isActive,
    lastActivity: dto.lastActivityAt,
    totalAmount: parseMoneyAmount(dto.totalAmount),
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

/**
 * Fetches POS products from GET /api/pos/products via centralized apiClient.
 */
export async function fetchPosProducts(
  params?: PosProductsQueryParams
): Promise<{ products: Product[]; rawProducts: BackendPosProductDto[]; total: number }> {
  const response = await apiClient.get<BackendPosProductsResponse>('/pos/products', {
    params: cleanQueryParams(params as Record<string, QueryParamValue> | undefined),
  });

  if (!response?.success || !response.data || !Array.isArray(response.data.products)) {
    throw new ApiError({
      message: 'Unexpected response format received from POS products service.',
      status: 200,
      code: 'INVALID_RESPONSE',
      category: 'UNEXPECTED_RESPONSE',
    });
  }

  return {
    products: response.data.products.map(mapBackendPosProduct),
    rawProducts: response.data.products,
    total: response.data.total,
  };
}

/**
 * Fetches POS categories from GET /api/pos/categories via centralized apiClient.
 */
export async function fetchPosCategories(
  params?: PosCategoriesQueryParams
): Promise<{ categories: Category[]; rawCategories: BackendPosCategoryDto[]; total: number }> {
  const response = await apiClient.get<BackendPosCategoriesResponse>('/pos/categories', {
    params: cleanQueryParams(params as Record<string, QueryParamValue> | undefined),
  });

  if (!response?.success || !response.data || !Array.isArray(response.data.categories)) {
    throw new ApiError({
      message: 'Unexpected response format received from POS categories service.',
      status: 200,
      code: 'INVALID_RESPONSE',
      category: 'UNEXPECTED_RESPONSE',
    });
  }

  return {
    categories: response.data.categories.map(mapBackendPosCategory),
    rawCategories: response.data.categories,
    total: response.data.total,
  };
}

/**
 * Fetches POS tables from GET /api/pos/tables via centralized apiClient.
 */
export async function fetchPosTables(
  params?: PosTablesQueryParams
): Promise<{ tables: Table[]; rawTables: BackendPosTableDto[]; total: number }> {
  const response = await apiClient.get<BackendPosTablesResponse>('/pos/tables', {
    params: cleanQueryParams(params as Record<string, QueryParamValue> | undefined),
  });

  if (!response?.success || !response.data || !Array.isArray(response.data.tables)) {
    throw new ApiError({
      message: 'Unexpected response format received from POS tables service.',
      status: 200,
      code: 'INVALID_RESPONSE',
      category: 'UNEXPECTED_RESPONSE',
    });
  }

  return {
    tables: response.data.tables.map(mapBackendPosTable),
    rawTables: response.data.tables,
    total: response.data.total,
  };
}

/**
 * Loads POS products, active categories, and tables concurrently from PostgreSQL.
 */
export async function fetchPosCatalog(): Promise<{
  products: Product[];
  categories: Category[];
  tables: Table[];
}> {
  const [productsRes, categoriesRes, tablesRes] = await Promise.all([
    fetchPosProducts(),
    fetchPosCategories({ activeOnly: true }),
    fetchPosTables(),
  ]);

  return {
    products: productsRes.products,
    categories: categoriesRes.categories,
    tables: tablesRes.tables,
  };
}
