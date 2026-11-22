'use client';

import type { ReactNode } from 'react';
import { LazyMotion, domAnimation, m } from 'framer-motion';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';

// Step and panel transitions (task 5.10, design 4.3.10 cut line: elaborate animation).
// One fade and 6 px rise of 250 ms when the content mounts or `revealKey` changes. It runs
// once per change and never repeats, so nothing flashes (Req 28.6). Under reduced motion the
// content is shown at once (Req 28.7). Keep `revealKey` off wrappers of controls: a new key
// mounts the children again and would drop keyboard focus.

export const REVEAL_DURATION_S = 0.25;

export function Reveal({
  children,
  revealKey,
  testId,
}: {
  children: ReactNode;
  revealKey?: string | number;
  testId?: string;
}) {
  const reducedMotion = usePrefersReducedMotion();
  return (
    <LazyMotion features={domAnimation} strict>
      <m.div
        key={revealKey}
        data-reveal=""
        data-testid={testId}
        style={{ minWidth: 0 }}
        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={
          reducedMotion ? { duration: 0 } : { duration: REVEAL_DURATION_S, ease: 'easeOut' }
        }
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}
