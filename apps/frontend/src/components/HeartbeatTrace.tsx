'use client';

import { LazyMotion, domAnimation, m, useReducedMotion } from 'framer-motion';
import { CrtGlass, useStageInfo } from '@/components/surfaces/Surfaces';

// Decorative EKG-like stroke on the Awakening screen (not Patient telemetry). The sweep
// repeats every 2.4 s (well under 1 Hz) and is replaced by a static trace when the user
// prefers reduced motion. It sits inside an inset CRT glass (the healthy role color is
// declared only on `crtGlass`).
const TRACE = 'M0 30 H40 L50 10 L60 50 L70 30 H110 L120 20 L130 40 L140 30 H200';

export function HeartbeatTrace() {
  const reduceMotion = useReducedMotion();
  const { colors } = useStageInfo();

  return (
    <CrtGlass sx={{ p: 1 }}>
      <LazyMotion features={domAnimation} strict>
        <m.svg
          role="img"
          aria-label="Facility telemetry trace while systems wake (decorative)"
          data-testid="heartbeat-trace"
          viewBox="0 0 200 60"
          width="100%"
          height="60"
          preserveAspectRatio="none"
        >
          <m.path
            d={TRACE}
            fill="none"
            stroke={colors.healthy}
            strokeWidth={2}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { duration: 2.4, ease: 'linear', repeat: Infinity, repeatDelay: 0.4 }
            }
          />
        </m.svg>
      </LazyMotion>
    </CrtGlass>
  );
}
