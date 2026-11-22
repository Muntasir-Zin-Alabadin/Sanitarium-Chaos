'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Whether an element is on screen (IntersectionObserver). Returns a callback ref and the
 * flag; without IntersectionObserver (static render, old browsers) the flag stays false.
 */
export function useInView<T extends Element>(
  threshold = 0.15,
): [(element: T | null) => void, boolean] {
  const [element, setElement] = useState<T | null>(null);
  const [inView, setInView] = useState(false);
  const ref = useCallback((next: T | null) => setElement(next), []);

  useEffect(() => {
    if (element === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (last !== undefined) setInView(last.isIntersecting);
      },
      { threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, threshold]);

  return [ref, element !== null && inView];
}
