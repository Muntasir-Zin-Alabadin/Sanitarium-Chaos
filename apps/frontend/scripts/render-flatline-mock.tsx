// Static mock of the flatline moment (task 5.20, design 4.3.6 and 4.3.8): one DARK Room for
// Ledger/Transfer after a recorded flatline, written to docs/mockups/flatline-dark-room.html
// for user review (task 5.21). No route, no animation, no sound. Colors are the draft DARK
// Stage_Color_Set of design 4.3.6; task 5.22 moves them into theme/stage-color-sets.ts.
//
// Run: pnpm --filter frontend mock:flatline (Jest compiles this TSX with Next's SWC; the
// single test below renders the markup and writes the file).
import fs from 'node:fs';
import path from 'node:path';
import type { CSSProperties, ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import type { JourneyView } from '@sanitarium/contracts';
import { renderMarkup } from '@/components/examination/__fixtures__/static-markup';
import { JourneyStepBar } from '@/components/journey/JourneyStepBar';
import { StepActionPanel } from '@/components/journey/StepActionPanel';
import { EMPTY_TREATMENT_OP } from '@/state/store';

/** Draft DARK values of design 4.3.6 (shared tokens included). */
export const DARK = {
  room: '#070707',
  casing: '#C8BDA2',
  casingText: '#2B2620',
  casingTextMuted: '#4A4134',
  paper: '#CFC6AE',
  ink: '#1C1A2B',
  inkMuted: '#3F3B30',
  stampInk: '#8E1520',
  control: '#4A4134',
  key: '#7A1F2B',
  keyLabel: '#F5EBDD',
  keyEdge: '#4A121A',
  focus: '#2F5FD0',
  tag: '#E6D3A0',
  tagText: '#2A2112',
  crtGlass: '#0C120F',
  crtText: '#D3E8DA',
  crtTextMuted: '#8FAA9A',
  flatline: '#FF5A66',
  // Decorative only: never under text or a control, never a state color.
  grime: '#8C8170',
  ventShadow: '#00000026',
  badge: '#B0302E',
  stain: '#A88A4E',
  smear: '#5C1218',
  crtGrid: '#16231C',
  vignetteAlpha: 0.7,
} as const;

export const MOCK_OUTPUT = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'docs',
  'mockups',
  'flatline-dark-room.html',
);

const mono = "ui-monospace, 'Cascadia Mono', Consolas, monospace";

const journey: JourneyView = {
  step: 3,
  label: 'Crash found',
  text: 'Step 3 of 7: Crash found',
  action: 'AUTOPSY',
  actionDisabled: false,
};

const SUMMARY =
  'Unhandled server error observed: test "Transfer with a non-numeric amount" returned status 500.';

const decor: CSSProperties = { pointerEvents: 'none' };

/** Opaque beige casing with a 12 px vent strip along the top edge (the decor band). */
function Casing(props: { readonly children: ReactNode; readonly label?: string }) {
  return (
    <section
      className="sc-casing"
      aria-label={props.label}
      style={{
        position: 'relative',
        background: DARK.casing,
        color: DARK.casingText,
        border: `1px solid ${DARK.casingTextMuted}`,
        borderRadius: 6,
        padding: '24px 16px 16px',
        minWidth: 0,
      }}
    >
      <svg
        aria-hidden="true"
        width="100%"
        height="12"
        style={{ ...decor, position: 'absolute', top: 0, left: 0 }}
      >
        <defs>
          <pattern id="vent" width="10" height="12" patternUnits="userSpaceOnUse">
            <rect x="2" y="3" width="6" height="6" fill={DARK.ventShadow} />
          </pattern>
        </defs>
        <rect width="100%" height="12" fill="url(#vent)" />
        <circle cx="99%" cy="6" r="3" fill={DARK.badge} />
        {/* Bezel smear in the vent band only. */}
        <path d="M 6 2 q 30 6 70 1" stroke={DARK.smear} strokeWidth="3" fill="none" />
      </svg>
      <span
        aria-hidden="true"
        style={{
          ...decor,
          position: 'absolute',
          right: 0,
          bottom: 0,
          width: 12,
          height: 12,
          background: `radial-gradient(circle at 100% 100%, ${DARK.grime}, transparent 70%)`,
        }}
      />
      {props.children}
    </section>
  );
}

/** Chart paper with a 24 px punched left margin that holds the stains. */
function Paper(props: { readonly children: ReactNode; readonly stamp?: string }) {
  return (
    <div
      className="sc-paper"
      style={{
        position: 'relative',
        background: DARK.paper,
        color: DARK.ink,
        padding: '12px 12px 12px 36px',
        borderRadius: 2,
        minWidth: 0,
      }}
    >
      <svg
        aria-hidden="true"
        width="24"
        height="100%"
        style={{ ...decor, position: 'absolute', top: 0, left: 0 }}
      >
        <circle cx="12" cy="18" r="4" fill={DARK.casingTextMuted} />
        <circle cx="12" cy="60" r="4" fill={DARK.casingTextMuted} />
        <circle cx="10" cy="96" r="9" stroke={DARK.stain} strokeWidth="2" fill="none" />
      </svg>
      {props.stamp === undefined ? null : (
        <p
          style={{
            display: 'inline-block',
            margin: '0 0 8px',
            padding: '2px 8px',
            border: `2px solid ${DARK.stampInk}`,
            color: DARK.stampInk,
            fontSize: 14,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            transform: 'rotate(-3deg)',
          }}
        >
          {props.stamp}
        </p>
      )}
      {props.children}
    </div>
  );
}

function SignPlate(props: { readonly level: 'h1' | 'h2' | 'h3'; readonly children: string }) {
  const Tag = props.level;
  return (
    <Tag
      style={{
        display: 'inline-block',
        margin: 0,
        padding: '4px 12px',
        background: DARK.casing,
        color: DARK.casingText,
        border: `2px solid ${DARK.casingText}`,
        fontFamily: mono,
        fontSize: props.level === 'h1' ? 20 : props.level === 'h2' ? 17 : 15,
        letterSpacing: '0.08em',
      }}
    >
      {props.children}
    </Tag>
  );
}

function StatusArea() {
  return (
    <section
      aria-label="Facility status"
      style={{ background: DARK.crtGlass, color: DARK.crtText, padding: '8px 16px' }}
    >
      <ul style={{ margin: 0, padding: 0, listStyle: 'none', fontFamily: mono }}>
        <li>
          <span style={{ color: DARK.flatline, fontWeight: 700 }}>
            <span aria-hidden="true">{'\u2715 '}</span>
            ALARM
          </span>{' '}
          Flatline recorded for Ledger patient in the last examination.
        </li>
      </ul>
      <div aria-live="polite" aria-atomic="true" style={visuallyHidden} />
    </section>
  );
}

const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
};

function LargeEkg() {
  const gridLines = Array.from({ length: 13 }, (_, i) => i * 50);
  return (
    <div
      style={{
        background: DARK.casingTextMuted,
        padding: 10,
        borderRadius: 10,
      }}
    >
      <div style={{ background: DARK.crtGlass, borderRadius: 6, padding: 8 }}>
        <svg
          role="img"
          aria-label="Ledger patient: flatline recorded"
          viewBox="0 0 600 140"
          width="100%"
          preserveAspectRatio="none"
          style={{ display: 'block' }}
        >
          <g aria-hidden="true">
            {gridLines.map((x) => (
              <line key={`v${x}`} x1={x} y1="0" x2={x} y2="140" stroke={DARK.crtGrid} />
            ))}
            {[0, 35, 70, 105, 140].map((y) => (
              <line key={`h${y}`} x1="0" y1={y} x2="600" y2={y} stroke={DARK.crtGrid} />
            ))}
          </g>
          <path
            d="M 0 70 L 600 70"
            stroke={DARK.flatline}
            strokeWidth="2.5"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: 8,
            fontFamily: mono,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span style={{ color: DARK.flatline, fontWeight: 700, fontSize: 22 }}>NO PULSE</span>
          <span style={{ color: DARK.crtText }}>FLATLINE RECORDED</span>
          <span style={{ color: DARK.crtTextMuted }}>display rhythm: none (atmosphere)</span>
        </div>
      </div>
    </div>
  );
}

function PatientCard() {
  return (
    <Paper stamp="FLATLINE RECORDED">
      <p style={{ margin: 0, fontWeight: 700 }}>Ledger/Transfer</p>
      <p style={{ margin: '4px 0 0', color: DARK.inkMuted }}>POST /ledger/transfer</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 12 }}>
        <span
          style={{
            background: DARK.tag,
            color: DARK.tagText,
            padding: '2px 8px',
            borderRadius: 3,
            fontFamily: mono,
          }}
        >
          Patient Ledger 3f9a
        </span>
        <span
          style={{
            position: 'relative',
            background: DARK.tag,
            color: DARK.tagText,
            padding: '4px 10px 4px 22px',
            clipPath: 'polygon(10px 0, 100% 0, 100% 100%, 10px 100%, 0 50%)',
            fontWeight: 700,
            fontFamily: mono,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              ...decor,
              position: 'absolute',
              left: 8,
              top: '50%',
              width: 6,
              height: 6,
              marginTop: -3,
              borderRadius: '50%',
              background: DARK.casingTextMuted,
            }}
          />
          FLATLINE RECORDED
        </span>
      </div>
    </Paper>
  );
}

function FindingChart() {
  return (
    <Paper stamp="UNHANDLED SERVER ERROR OBSERVED">
      <p style={{ margin: 0, fontWeight: 700 }}>Primary finding</p>
      <p style={{ margin: '4px 0 0' }}>
        Test &quot;Transfer with a non-numeric amount&quot; returned status 500 in a controlled
        in-process simulation.
      </p>
      <p style={{ margin: '4px 0 0', color: DARK.inkMuted }}>
        CONTROLLED IN-PROCESS SIMULATION, DETERMINISTIC FALLBACK
      </p>
    </Paper>
  );
}

function MorgueDrawer() {
  return (
    <div style={{ position: 'relative', border: `6px solid ${DARK.casingTextMuted}`, padding: 12 }}>
      <svg
        aria-hidden="true"
        width="120"
        height="20"
        style={{ ...decor, display: 'block', margin: '0 auto 8px' }}
      >
        <rect
          x="30"
          y="4"
          width="60"
          height="10"
          rx="5"
          fill="none"
          stroke={DARK.casingTextMuted}
          strokeWidth="3"
        />
        <rect x="0" y="4" width="20" height="10" fill={DARK.tag} />
      </svg>
      <Paper>
        <p style={{ margin: 0, fontWeight: 700 }}>Autopsy</p>
        <p style={{ margin: '4px 0 0', color: DARK.inkMuted }}>
          No autopsy report yet. PERFORM AUTOPSY opens the report for the primary finding.
        </p>
      </Paper>
    </div>
  );
}

const mockTheme = createTheme({
  palette: {
    primary: { main: DARK.key, dark: DARK.keyEdge, contrastText: DARK.keyLabel },
    text: { primary: DARK.casingText, secondary: DARK.casingTextMuted },
    background: { default: DARK.room, paper: DARK.casing },
  },
  typography: { fontFamily: mono },
});

export function FlatlineDarkRoom() {
  return (
    <ThemeProvider theme={mockTheme}>
      <div
        className="sc-room"
        data-decay-stage="DARK"
        style={{ position: 'relative', minHeight: '100vh', background: DARK.room }}
      >
        {/* Room layer: vignette and wall smears behind the opaque casings. */}
        <svg
          aria-hidden="true"
          width="100%"
          height="100%"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
          style={{ ...decor, position: 'absolute', inset: 0 }}
        >
          <defs>
            <radialGradient id="vignette" cx="50%" cy="50%" r="70%">
              <stop offset="40%" stopColor="#000" stopOpacity="0" />
              <stop offset="100%" stopColor="#000" stopOpacity={DARK.vignetteAlpha} />
            </radialGradient>
          </defs>
          <path
            d="M 2 10 q 3 20 1 45 q -1 10 2 20"
            stroke={DARK.smear}
            strokeWidth="1.2"
            fill="none"
          />
          <path d="M 97 30 q -2 18 0 40" stroke={DARK.smear} strokeWidth="0.9" fill="none" />
          <rect width="100" height="100" fill="url(#vignette)" />
        </svg>
        <div style={{ position: 'relative', display: 'grid', gap: 16 }}>
          <header
            className="sc-casing"
            style={{
              position: 'sticky',
              top: 0,
              background: DARK.casing,
              color: DARK.casingText,
              padding: '8px 16px',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              zIndex: 1,
            }}
          >
            <SignPlate level="h1">SANITARIUM CHAOS</SignPlate>
            <button type="button" aria-pressed="true" className="secondary-key">
              MONITOR SOUND <span aria-hidden="true">ON</span>
            </button>
          </header>
          <StatusArea />
          <main
            style={{
              display: 'grid',
              gap: 16,
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
              padding: 16,
              maxWidth: 1200,
              margin: '0 auto',
              width: '100%',
              boxSizing: 'border-box',
            }}
          >
            <Casing label="Room">
              <div style={{ display: 'grid', gap: 12 }}>
                <SignPlate level="h2">ROOM CONDITION: DARK</SignPlate>
                <JourneyStepBar placement="room" journey={journey} primaryIsCrash />
                <StepActionPanel
                  journey={journey}
                  summary={SUMMARY}
                  next="Next: PERFORM AUTOPSY to see why it crashed."
                  patientLabel="Ledger/Transfer"
                  op={EMPTY_TREATMENT_OP}
                  onAction={() => undefined}
                  onReset={() => undefined}
                  onNewExamination={() => undefined}
                />
              </div>
            </Casing>
            <Casing label="Bedside monitor">
              <div style={{ display: 'grid', gap: 12 }}>
                <SignPlate level="h3">BEDSIDE MONITOR</SignPlate>
                <LargeEkg />
              </div>
            </Casing>
            <Casing label="Patient chart">
              <div style={{ display: 'grid', gap: 12 }}>
                <SignPlate level="h3">PATIENT CHART</SignPlate>
                <PatientCard />
                <FindingChart />
              </div>
            </Casing>
            <Casing label="Autopsy drawer">
              <div style={{ display: 'grid', gap: 12 }}>
                <SignPlate level="h3">MORGUE DRAWER</SignPlate>
                <MorgueDrawer />
              </div>
            </Casing>
          </main>
        </div>
      </div>
    </ThemeProvider>
  );
}

const PAGE_CSS = [
  'html,body{margin:0;background:' + DARK.room + ';font-family:' + mono + ';}',
  '*:focus-visible{outline:2px solid ' + DARK.focus + ';outline-offset:2px;}',
  '.secondary-key{background:' +
    DARK.casing +
    ';color:' +
    DARK.control +
    ';border:2px solid ' +
    DARK.control +
    ';padding:6px 12px;font:inherit;font-weight:700;border-radius:4px;}',
  '@media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important;}}',
].join('\n');

/** Full HTML document of the mock. */
export function renderFlatlineMockHtml(): string {
  const body = renderMarkup(<FlatlineDarkRoom />);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Mock: flatline moment, DARK Room (Ledger/Transfer)</title>',
    `<style>${PAGE_CSS}</style>`,
    '</head>',
    `<body>${body}</body>`,
    '</html>',
    '',
  ].join('\n');
}

test('writes the static flatline mock', () => {
  const html = renderFlatlineMockHtml();
  expect(html).toContain('ROOM CONDITION: DARK');
  expect(html).toContain('NO PULSE');
  expect(html).toContain('Step 3 of 7: Crash found');
  expect(html).not.toMatch(/\breal\b/i);
  fs.mkdirSync(path.dirname(MOCK_OUTPUT), { recursive: true });
  fs.writeFileSync(MOCK_OUTPUT, html, 'utf8');
});
