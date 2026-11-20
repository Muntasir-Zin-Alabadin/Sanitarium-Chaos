import type { GenSource } from './enums';

// Labels for the source of a TestCase or AutopsyReport (Req 8.5).

export const GEN_SOURCE_LABELS: Readonly<Record<GenSource, string>> = {
  AI_GENERATED: 'AI GENERATED',
  DETERMINISTIC_FALLBACK: 'DETERMINISTIC FALLBACK',
};

export function labelForGenSource(source: GenSource): string {
  return GEN_SOURCE_LABELS[source];
}
