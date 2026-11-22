import type { DecayStage } from '@sanitarium/contracts';

// DARK darkening transition (design 4.3.8.3, Req 27.12, 27.13). Pure decisions shared by
// the store (`observeFlatlines`) and `DecayScope`. One response darkens the open Room at
// most once: the token carries the response sequence number and is consumed once.

/** Crossfade of `room`, `casing` and `paper` into DARK (inside the 2 s ± 0.5 s tolerance). */
export const DARKENING_MS = 2000;
/** The transition class is removed at the latest after this long. */
export const DARKENING_MAX_MS = 2500;

export interface PendingDarkening {
  readonly patientId: string;
  readonly responseSeq: number;
}

/** A recorded result as far as flatline tracking needs it. */
export interface FlatlineCandidate {
  readonly id: string;
  readonly flatline: boolean;
}

/** Flatline results not yet seen, in input order and without duplicates. */
export function newFlatlines<T extends FlatlineCandidate>(
  seen: ReadonlySet<string>,
  results: readonly T[],
): T[] {
  const fresh: T[] = [];
  const ids = new Set<string>();
  for (const result of results) {
    if (!result.flatline || seen.has(result.id) || ids.has(result.id)) continue;
    ids.add(result.id);
    fresh.push(result);
  }
  return fresh;
}

/** Recorded results of an Examination view (Baseline_Test and TestCase results). */
export function examinationResults<T extends FlatlineCandidate>(view: {
  readonly baseline?: T;
  readonly results: readonly T[];
}): T[] {
  return view.baseline === undefined ? [...view.results] : [view.baseline, ...view.results];
}

/** Recorded results of Verify Cure attempts (the before evidence and both replays). */
export function verificationResults<T extends FlatlineCandidate>(
  attempts: readonly {
    readonly before: T;
    readonly after: { readonly replay: T; readonly baseline: T };
  }[],
): T[] {
  return attempts.flatMap((a) => [a.before, a.after.replay, a.after.baseline]);
}

/**
 * The token a response leaves: only when it holds a Newly_Observed_Flatline and its
 * Patient is the open Room. The Room's before and after stages are checked by the scope.
 */
export function darkeningToken(input: {
  readonly newCount: number;
  readonly patientId: string;
  readonly openPatientId: string | null;
  readonly responseSeq: number;
}): PendingDarkening | null {
  if (input.newCount === 0 || input.patientId !== input.openPatientId) return null;
  return { patientId: input.patientId, responseSeq: input.responseSeq };
}

export interface DarkeningInput {
  readonly scope: 'room' | 'ward';
  /** The Patient id of the Room, or 'ward'. */
  readonly viewKey: string;
  readonly pending: PendingDarkening | null;
  /** Stage rendered before this render (the Room's stage before the response). */
  readonly previousStage: DecayStage;
  readonly stage: DecayStage;
  readonly reducedMotion: boolean;
}

export interface DarkeningDecision {
  /** Run the 2 s crossfade now. */
  readonly darken: boolean;
  /** The token is used up (whether or not it darkened). */
  readonly consume: boolean;
}

/**
 * A token for this Room is consumed once the Room shows DARK. It darkens only when the
 * stage before was not DARK and motion is allowed; with reduced motion DARK applies at
 * once. The ward and other Rooms never consume or use a token.
 */
export function decideDarkening(input: DarkeningInput): DarkeningDecision {
  const mine =
    input.scope === 'room' && input.pending !== null && input.pending.patientId === input.viewKey;
  if (!mine || input.stage !== 'DARK') return { darken: false, consume: false };
  return { darken: input.previousStage !== 'DARK' && !input.reducedMotion, consume: true };
}
