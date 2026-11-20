import type { ActionDeps } from './examination-actions';

/** Browser implementations of the action dependencies; globals are read only when called. */
export const browserDeps: ActionDeps = {
  newId: () => crypto.randomUUID(),
  now: () => Date.now(),
  random: () => Math.random(),
  online: () => navigator.onLine !== false,
};
