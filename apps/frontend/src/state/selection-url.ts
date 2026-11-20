import { Id } from '@sanitarium/contracts';

// Selection lives in client state and is mirrored to `?patient=<uuid>` with
// history.replaceState (design 3.1, Req 22.5). The helpers are pure; only
// mirrorSelectionToUrl touches window and runs from actions in the browser.

export const PATIENT_PARAM = 'patient';

/** The lowercase patient UUID from a query string, or null when absent or malformed. */
export function readPatientParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(PATIENT_PARAM);
  if (raw === null || raw.length > 64) return null;
  const lower = raw.toLowerCase();
  return Id.safeParse(lower).success ? lower : null;
}

/** `href` with `?patient=` set to `patientId`, or removed when it is null. Other params stay. */
export function withPatientParam(href: string, patientId: string | null): string {
  const url = new URL(href);
  if (patientId === null) url.searchParams.delete(PATIENT_PARAM);
  else url.searchParams.set(PATIENT_PARAM, patientId);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Mirrors the selection into the address bar without a navigation. Browser only. */
export function mirrorSelectionToUrl(patientId: string | null): void {
  if (typeof window === 'undefined') return;
  const next = withPatientParam(window.location.href, patientId);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.replaceState(null, '', next); // Next.js syncs useSearchParams
}
