import { PatientView } from '@sanitarium/contracts';
import {
  renderMarkup,
  unescapeHtmlText,
} from '@/components/examination/__fixtures__/static-markup';
import { FacilityApp } from '@/components/FacilityApp';
import { PATIENT_ID, completedView } from '@/lib/examination/__fixtures__/examination';
import type { StatusNotice } from '@/lib/status/status-notices';
import { EMPTY_EXAMINATION_ENTRY, appStore } from '@/state/store';
import { StatusAreaView } from './StatusArea';

const count = (html: string, needle: string) => html.split(needle).length - 1;

const patient = PatientView.parse({
  id: PATIENT_ID,
  seedKey: 'LEDGER_TRANSFER',
  label: 'Ledger / Transfer',
  method: 'POST',
  route: '/demo/ledger/transfer',
  framework: 'nestjs',
  expectedBaseline: { status: 201, contentType: 'application/json', bodyAssertions: [] },
  baselinePayload: { amount: 10 },
  treatment: {
    state: 'VULNERABLE',
    version: 0,
    resetEpoch: 0,
    treatmentTitle: 'Guard the ledger transfer',
    resolves: 'Unhandled negative amount',
  },
});

describe('StatusArea', () => {
  it('lists every notice in full with severity text and icon, and holds the live region', () => {
    const long = `${'Every examination slot of the facility is in use. '.repeat(6)}End.`;
    const notices: StatusNotice[] = [
      { kind: 'SESSION_EXPIRED', severity: 'NOTICE', text: 'Your previous session expired' },
      {
        kind: 'CAPACITY',
        severity: 'WARNING',
        text: long,
        retry: { label: 'Retry', retryAtMs: 0 },
      },
      {
        kind: 'EXAMINATION_STATUS',
        severity: 'ERROR',
        text: 'EXAMINATION INTERRUPTED: 2 completed.',
      },
    ];
    const html = renderMarkup(
      <StatusAreaView
        notices={notices}
        liveMessage="Examination completed"
        onRetry={() => undefined}
      />,
    );
    const text = unescapeHtmlText(html);
    expect(html).toContain('aria-label="Facility status"');
    expect(text).toContain(long);
    for (const severity of ['NOTICE', 'WARNING', 'ERROR']) expect(text).toContain(severity);
    expect(count(html, 'aria-hidden="true"')).toBe(3);
    expect(count(html, 'data-testid="status-retry"')).toBe(1);
    expect(count(html, 'aria-live=')).toBe(1);
    expect(html).toContain('aria-atomic="true"');
    expect(html).not.toMatch(/role="(alert|status)"/);
  });

  it('the rendered app tree holds exactly one aria-live element', () => {
    const view = completedView({ status: 'INTERRUPTED' });
    // Static rendering reads the store's server snapshot (its initial state), so the
    // ACTIVE workspace state is written there for this render and restored afterwards.
    const initial = appStore.getInitialState();
    const saved = { ...initial };
    Object.assign(initial, {
      gate: { ...initial.gate, status: 'ACTIVE' },
      session: { ...initial.session, persistence: 'memory', previousExpired: true },
      patients: { ids: [PATIENT_ID], byId: { [PATIENT_ID]: patient } },
      selection: { patientId: PATIENT_ID },
      examination: { byPatient: { [PATIENT_ID]: { ...EMPTY_EXAMINATION_ENTRY, view } } },
    });
    let html: string;
    try {
      html = renderMarkup(<FacilityApp />);
    } finally {
      Object.assign(initial, saved);
    }
    expect(html).toContain('data-testid="patient-workspace"');
    expect(html).toContain('data-testid="session-memory-notice"');
    expect(html).toContain('data-testid="session-expired-notice"');
    expect(html).toContain('data-kind="EXAMINATION_STATUS"');
    expect(count(html, 'aria-live=')).toBe(1);
    expect(html).not.toMatch(/role="(alert|status)"/);
  });
});
