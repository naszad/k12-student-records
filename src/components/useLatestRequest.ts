'use client';

import { useEffect, useRef, useState } from 'react';

/** Ignore out-of-order responses when the user changes a filter quickly. */
export function useLatestRequest() {
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  async function load<T>(url: string, apply: (result: T) => void) {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setFailed(false);
    setLoading(true);
    try {
      const response = await fetch(url, { signal: request.signal });
      if (!response.ok) throw new Error('Request failed');
      const data: T = await response.json();
      if (!request.signal.aborted) apply(data);
    } catch {
      if (!request.signal.aborted) setFailed(true);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  return { load, loading, failed };
}
