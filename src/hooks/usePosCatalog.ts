/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '../services/api/errors';
import { fetchPosCatalog, fetchPosTables } from '../services/posApi';
import { Category, Product, Table } from '../types';

export interface UsePosCatalogResult {
  products: Product[];
  categories: Category[];
  tables: Table[];
  isLoading: boolean;
  isRetrying: boolean;
  error: string | null;
  retry: () => void;
  refreshTables: () => Promise<void>;
}

export function usePosCatalog(): UsePosCatalogResult {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadCatalog = useCallback(async (isRetryAttempt: boolean) => {
    const currentSeq = ++requestSeqRef.current;

    if (isRetryAttempt) {
      setIsRetrying(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const catalog = await fetchPosCatalog();
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }

      setProducts(catalog.products);
      setCategories(catalog.categories);
      setTables(catalog.tables);
      setError(null);
    } catch (err: unknown) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }
      const message = isApiError(err)
        ? err.message
        : 'Unable to load POS catalog. Please try again.';
      setError(message);
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setIsLoading(false);
        setIsRetrying(false);
      }
    }
  }, []);

  useEffect(() => {
    loadCatalog(false);
  }, [loadCatalog]);

  const retry = useCallback(() => {
    loadCatalog(true);
  }, [loadCatalog]);

  const refreshTables = useCallback(async () => {
    try {
      const result = await fetchPosTables();
      if (isMountedRef.current) {
        setTables(result.tables);
      }
    } catch {
      // Non-fatal silent refresh for table statuses/totals after order writes
    }
  }, []);

  return {
    products,
    categories,
    tables,
    isLoading,
    isRetrying,
    error,
    retry,
    refreshTables,
  };
}
