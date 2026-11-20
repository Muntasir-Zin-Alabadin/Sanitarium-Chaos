'use client';

import { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { AWAKENING_MESSAGES, AWAKENING_MESSAGE_INTERVAL_MS } from '@/state/awakening';

/**
 * The three Awakening messages (Req 21.3). One message changes every 4 s; with reduced
 * motion all three are shown as static text instead.
 */
export function RotatingMessages() {
  const reduceMotion = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (reduceMotion) return undefined;
    const timer = setInterval(
      () => setIndex((i) => (i + 1) % AWAKENING_MESSAGES.length),
      AWAKENING_MESSAGE_INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, [reduceMotion]);

  if (reduceMotion) {
    return (
      <Box component="ul" data-testid="awakening-messages-static" sx={{ m: 0, pl: 3 }}>
        {AWAKENING_MESSAGES.map((message) => (
          <Typography component="li" variant="body1" color="text.secondary" key={message}>
            {message}
          </Typography>
        ))}
      </Box>
    );
  }
  return (
    <Typography variant="body1" color="text.secondary" data-testid="awakening-message">
      {AWAKENING_MESSAGES[index]}
    </Typography>
  );
}
