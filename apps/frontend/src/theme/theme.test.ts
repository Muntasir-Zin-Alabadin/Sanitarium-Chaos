// Stage themes and `--sc-*` variables (design 4.3.5, 4.3.6, task 5.23).
import { DECAY_STAGES } from '@sanitarium/contracts';
import { STAGE_COLOR_SETS } from './stage-color-sets';
import { stageCssVars, stageTheme, surfaceTheme, theme } from './theme';

describe('stageTheme', () => {
  it('is memoized per stage and the root theme is STERILE', () => {
    for (const stage of DECAY_STAGES) expect(stageTheme(stage)).toBe(stageTheme(stage));
    expect(new Set(DECAY_STAGES.map(stageTheme)).size).toBe(4);
    expect(theme).toBe(stageTheme('STERILE'));
  });

  it.each(DECAY_STAGES)('%s: room page, casing panels, maroon key, 2 px focus ring', (stage) => {
    const c = STAGE_COLOR_SETS[stage];
    const t = stageTheme(stage);
    expect(t.palette.background.default).toBe(c.room);
    expect(t.palette.background.paper).toBe(c.casing);
    expect(t.palette.text.primary).toBe(c.casingText);
    expect(t.palette.primary.main).toBe(c.key);
    expect(t.palette.primary.contrastText).toBe(c.keyLabel);
    const baseline = t.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown>;
    expect(baseline[':focus-visible']).toEqual({
      outline: '2px solid #2F5FD0',
      outlineOffset: '2px',
    });
  });

  it('chart paper uses ink, CRT glass uses phosphor text', () => {
    const paper = surfaceTheme('DARK', 'paper');
    expect(paper.palette.background.paper).toBe(STAGE_COLOR_SETS.DARK.paper);
    expect(paper.palette.text.primary).toBe(STAGE_COLOR_SETS.DARK.ink);
    const crt = surfaceTheme('DARK', 'crt');
    expect(crt.palette.background.paper).toBe(STAGE_COLOR_SETS.DARK.crtGlass);
    expect(crt.palette.text.primary).toBe(STAGE_COLOR_SETS.DARK.crtText);
  });
});

describe('stageCssVars', () => {
  it('maps every color to a kebab-case --sc-* property', () => {
    const vars = stageCssVars('STERILE');
    expect(vars['--sc-room']).toBe('#D7DAD2');
    expect(vars['--sc-crt-glass']).toBe('#0C120F');
    expect(vars['--sc-stamp-ink']).toBe('#8E1520');
    expect(vars['--sc-crt-grid']).toBe('#16231C');
    expect(vars['--sc-room-low']).toBeUndefined();
  });

  it('adds the DIMMING low levels', () => {
    const vars = stageCssVars('DIMMING');
    expect(vars['--sc-casing']).toBe('#CFC5AC');
    expect(vars['--sc-casing-low']).toBe('#C9BFA6');
    expect(vars['--sc-paper-low']).toBe('#D4CBB4');
  });
});
