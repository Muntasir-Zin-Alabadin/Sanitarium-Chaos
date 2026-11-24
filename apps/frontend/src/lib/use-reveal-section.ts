'use client';

import { useCallback, useEffect, useState } from 'react';

/** The outline of a revealed section lasts at most 1 s and never blinks (one on, one off). */
export const REVEAL_OUTLINE_MS = 900;

/** Marks the section that holds a reveal heading; spread into its `sx` for the outline. */
export const REVEAL_SECTION_ATTR = 'data-reveal-section';

export const revealOutlineSx = {
  '&[data-revealed="true"]': { outline: '2px solid var(--sc-focus)', outlineOffset: '2px' },
} as const;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Shows the result of an action where the user is (design 4.3.9.2): after `reveal(headingId)`
 * and the next commit, scrolls the heading into view (smooth, or instant under reduced
 * motion), moves focus to it (the heading carries `tabIndex={-1}`) and outlines its section
 * once for REVEAL_OUTLINE_MS. A heading that is not in the DOM is ignored.
 */
export function useRevealSection(): (headingId: string) => void {
  const [request, setRequest] = useState<{ id: string; seq: number } | null>(null);

  useEffect(() => {
    if (request === null) return;
    const heading = document.getElementById(request.id);
    if (heading === null) return;
    heading.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center',
    });
    heading.focus({ preventScroll: true });
    const section = heading.closest(`[${REVEAL_SECTION_ATTR}]`) ?? heading;
    section.setAttribute('data-revealed', 'true');
    const timer = window.setTimeout(
      () => section.removeAttribute('data-revealed'),
      REVEAL_OUTLINE_MS,
    );
    return () => {
      window.clearTimeout(timer);
      section.removeAttribute('data-revealed');
    };
  }, [request]);

  return useCallback((id: string) => setRequest((r) => ({ id, seq: (r?.seq ?? 0) + 1 })), []);
}
