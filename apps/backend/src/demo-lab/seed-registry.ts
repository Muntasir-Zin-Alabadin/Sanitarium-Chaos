// SeedRegistry: the three Demo_Lab seed definitions, parsed and frozen at module load
// (design 3.5.4). The registry is code; a Patient row stores a copy of the display fields
// and `seed_version`. An invalid seed fails at import, so the Backend cannot start with one.
import { Injectable } from '@nestjs/common';
import { SeedKey } from '@sanitarium/contracts';

import { SeedDefinition } from './seed-definition.schema';
import { AUTH_LOGIN_SEED } from './seeds/auth-login.seed';
import { LEDGER_TRANSFER_SEED } from './seeds/ledger-transfer.seed';
import { PROFILE_UPDATE_SEED } from './seeds/profile-update.seed';

type DeepReadonly<T> = T extends (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export type Seed = DeepReadonly<SeedDefinition>;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Parses one seed and freezes it, so no caller can change shared seed data. */
export function loadSeed(input: unknown): Seed {
  return deepFreeze(SeedDefinition.parse(input));
}

/** Fixed order of the three Demo_Lab Patients (Req 5.1). */
export const SEEDS: readonly Seed[] = Object.freeze([
  loadSeed(AUTH_LOGIN_SEED),
  loadSeed(LEDGER_TRANSFER_SEED),
  loadSeed(PROFILE_UPDATE_SEED),
]);

@Injectable()
export class SeedRegistry {
  private readonly byKey = new Map<SeedKey, Seed>(SEEDS.map((seed) => [seed.seedKey, seed]));

  /** All seeds in their fixed order. */
  all(): readonly Seed[] {
    return SEEDS;
  }

  /** The seed for a key; throws for a key that is not a Demo_Lab seed (a programming error). */
  get(seedKey: SeedKey): Seed {
    const seed = this.byKey.get(seedKey);
    if (seed === undefined) throw new Error(`unknown seed key ${String(seedKey)}`);
    return seed;
  }
}
