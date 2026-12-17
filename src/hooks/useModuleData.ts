import { useState, useEffect, useCallback, useMemo } from 'react';
import { storageService } from '../services/storage';
import { useAuth } from '../context/AuthContext';

export interface UseModuleDataOptions {
  ttlMs?: number;
  summary?: boolean;
  skip?: boolean;
}

export interface UseModuleDataResult {
  isInitialLoading: boolean;
  hasCachedData: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  revision: number;
}

/**
 * On-demand module data hook backed by centralized in-memory cache + SWR.
 * - Loads ONLY the requested collections when mounted (if authenticated).
 * - Deduplicates concurrent requests across sibling components.
 * - Serves cached records synchronously (`isInitialLoading === false`) when revisiting routes.
 */
export function useModuleData(
  collections: string[],
  options?: UseModuleDataOptions
): UseModuleDataResult {
  const { isAuthenticated } = useAuth();
  const skip = Boolean(options?.skip) || !isAuthenticated;
  const ttlMs = options?.ttlMs;
  const summary = options?.summary;

  const collectionsKey = Array.from(
    new Set((collections || []).map(c => String(c || '').trim().toLowerCase()).filter(Boolean))
  )
    .sort()
    .join(',');

  const normalizedCollections = useMemo(
    () => (collectionsKey ? collectionsKey.split(',') : []),
    [collectionsKey]
  );

  const computeHasAll = useCallback(() => {
    if (normalizedCollections.length === 0) return true;
    return normalizedCollections.every(c => storageService.hasCollectionLoaded(c));
  }, [normalizedCollections]);

  const [hasCachedData, setHasCachedData] = useState<boolean>(() => computeHasAll());
  const [isFetchingMissing, setIsFetchingMissing] = useState<boolean>(() => !skip && !computeHasAll());
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState<number>(0);

  useEffect(() => {
    if (skip || normalizedCollections.length === 0) {
      setIsFetchingMissing(false);
      return;
    }

    let isMounted = true;
    const allPresent = computeHasAll();
    setHasCachedData(allPresent);
    setIsFetchingMissing(!allPresent);
    setError(null);

    storageService
      .ensureCollectionsLoaded(normalizedCollections, { ttlMs, summary })
      .then(() => {
        if (!isMounted) return;
        setHasCachedData(computeHasAll());
        setIsFetchingMissing(false);
        setRevision(r => r + 1);
      })
      .catch((err: any) => {
        if (!isMounted) return;
        setError(err?.message || 'Failed to load module data from MySQL');
        setIsFetchingMissing(false);
      });

    return () => {
      isMounted = false;
    };
  }, [skip, collectionsKey, ttlMs, summary, computeHasAll, normalizedCollections]);

  useEffect(() => {
    if (typeof window === 'undefined' || normalizedCollections.length === 0) return;

    const handleCollectionsUpdated = (ev: Event) => {
      const updated = (ev as CustomEvent)?.detail?.collections as string[] | undefined;
      if (!updated || updated.some(c => normalizedCollections.includes(String(c).toLowerCase()))) {
        setHasCachedData(computeHasAll());
        setIsFetchingMissing(false);
        setError(null);
        setRevision(r => r + 1);
      }
    };

    const handleStorageError = (ev: Event) => {
      const col = String((ev as CustomEvent)?.detail?.collection || '').toLowerCase();
      if (col && (normalizedCollections.includes(col) || col === 'bootstrap')) {
        const msg = (ev as CustomEvent)?.detail?.error;
        if (msg) setError(String(msg));
        setIsFetchingMissing(false);
      }
    };

    window.addEventListener('solarpulse_collections_updated', handleCollectionsUpdated);
    window.addEventListener('solarpulse_storage_error', handleStorageError);
    return () => {
      window.removeEventListener('solarpulse_collections_updated', handleCollectionsUpdated);
      window.removeEventListener('solarpulse_storage_error', handleStorageError);
    };
  }, [collectionsKey, computeHasAll, normalizedCollections]);

  const refetch = useCallback(async () => {
    if (skip || normalizedCollections.length === 0) return;
    setError(null);
    await storageService.refreshCollections(normalizedCollections, { summary });
    setHasCachedData(computeHasAll());
    setRevision(r => r + 1);
  }, [skip, normalizedCollections, summary, computeHasAll]);

  return {
    isInitialLoading: !skip && !hasCachedData && isFetchingMissing,
    hasCachedData,
    error,
    refetch,
    revision
  };
}
