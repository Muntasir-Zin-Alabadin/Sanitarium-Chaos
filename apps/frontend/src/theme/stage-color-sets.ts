// Stage_Color_Sets (design 4.3.6, Req 27.1, 27.6, 27.7, 28.1, 28.8, 28.9).
// One color set per Decay_Stage. Components read colors only from the stage
// theme or the `--sc-*` custom properties built from these values (5.23).
// The old dark tokens in `tokens.ts` stay until 5.23 migrates every component.

/** Decay_Stage order, from full light to dark (design 4.3.4.1). */
export const DECAY_STAGES = ['STERILE', 'STAINED', 'DIMMING', 'DARK'] as const;
export type DecayStage = (typeof DECAY_STAGES)[number];

/**
 * Lighting level. DIMMING flickers between `high` and `low`; every other
 * stage has only the `high` level.
 */
export type LightLevel = 'high' | 'low';

export interface StageColors {
  /** Page and room wall. Decorative: no text, no control, no declared pair. */
  readonly room: string;
  readonly casing: string;
  readonly casingText: string;
  readonly casingTextMuted: string;
  readonly paper: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly stampInk: string;
  readonly control: string;
  readonly key: string;
  readonly keyLabel: string;
  readonly keyEdge: string;
  readonly focus: string;
  readonly tag: string;
  readonly tagText: string;
  readonly crtGlass: string;
  readonly crtText: string;
  readonly crtTextMuted: string;
  /** State role colors: only on `crtGlass` (Req 27.7). */
  readonly healthy: string;
  readonly adverse: string;
  readonly flatline: string;
}

export type StageColorName = keyof StageColors;

/** Surfaces that change with the lighting (DIMMING flicker, crossfades). */
export type LitSurfaces = Pick<StageColors, 'room' | 'casing' | 'paper'>;

export type StageColorSet = StageColors & {
  /** DIMMING only: the low flicker level of the lit surfaces. */
  readonly low?: LitSurfaces;
};

// Values shared by all four sets (lighting does not change them).
const SHARED = {
  casingText: '#2B2620',
  ink: '#1C1A2B',
  stampInk: '#8E1520',
  key: '#7A1F2B',
  keyLabel: '#F5EBDD',
  focus: '#2F5FD0',
  tag: '#E6D3A0',
  tagText: '#2A2112',
  crtGlass: '#0C120F',
  crtText: '#D3E8DA',
  crtTextMuted: '#8FAA9A',
  healthy: '#3DF59A',
  adverse: '#FFB43A',
  flatline: '#FF5A66',
} as const;

export const STAGE_COLOR_SETS: Readonly<Record<DecayStage, StageColorSet>> = {
  STERILE: {
    ...SHARED,
    room: '#D7DAD2',
    casing: '#E4DCC8',
    casingTextMuted: '#5C5347',
    paper: '#F7F4EA',
    inkMuted: '#4B4859',
    control: '#5E5244',
    keyEdge: '#5A1620',
  },
  STAINED: {
    ...SHARED,
    room: '#D4CDB8',
    casing: '#D8CAA2',
    casingTextMuted: '#564C3C',
    paper: '#EFE2BC',
    inkMuted: '#4A4535',
    control: '#56493A',
    keyEdge: '#5A1620',
  },
  DIMMING: {
    ...SHARED,
    room: '#3A3730',
    casing: '#CFC5AC',
    casingTextMuted: '#4E4538',
    paper: '#DDD4BD',
    inkMuted: '#433F33',
    control: '#4E4436',
    keyEdge: '#4A121A',
    low: { room: '#2C2A25', casing: '#C9BFA6', paper: '#D4CBB4' },
  },
  DARK: {
    ...SHARED,
    room: '#070707',
    casing: '#C8BDA2',
    casingTextMuted: '#4A4134',
    paper: '#CFC6AE',
    inkMuted: '#3F3B30',
    control: '#4A4134',
    keyEdge: '#4A121A',
  },
};

/** Levels that exist for a stage: DIMMING has two, the others one. */
export function stageLevels(stage: DecayStage): readonly LightLevel[] {
  return STAGE_COLOR_SETS[stage].low === undefined ? ['high'] : ['high', 'low'];
}

/** The resolved colors of a stage at one lighting level. */
export function stageColors(stage: DecayStage, level: LightLevel = 'high'): StageColors {
  const { low, ...colors } = STAGE_COLOR_SETS[stage];
  if (level === 'low') {
    if (low === undefined) throw new Error(`${stage} has no low lighting level`);
    return { ...colors, ...low };
  }
  return colors;
}

/**
 * Decorative colors (design 4.3.6). Never under text or a control, never the
 * only means or the color of a state, no declared pair.
 */
export const DECORATIVE_COLORS = {
  grime: '#8C8170',
  ventShadow: '#00000026',
  badge: '#B0302E',
  stain: '#A88A4E',
  smear: '#5C1218',
  crtGrid: '#16231C',
  /** White at 6% over `crtGlass`, top band of the large EKG glass. */
  crtSheen: '#1B201D',
} as const;

/** Vignette alpha at the room edges per stage (room surface only). */
export const VIGNETTE_ALPHA: Readonly<Record<DecayStage, number>> = {
  STERILE: 0,
  STAINED: 0,
  DIMMING: 0.45,
  DARK: 0.7,
};

/** `text` needs 4.5:1; `nonText` (edges, focus, strokes) needs 3:1. */
export type PairKind = 'text' | 'nonText';

export interface DeclaredPair {
  readonly stage: DecayStage;
  readonly level: LightLevel;
  readonly fg: StageColorName;
  readonly bg: StageColorName;
  readonly kind: PairKind;
}

export const PAIR_THRESHOLD: Readonly<Record<PairKind, number>> = { text: 4.5, nonText: 3 };

// The foreground/background table of design 4.3.6. State role colors are
// declared only on `crtGlass`, and they count as text (also used as text).
const PAIR_TEMPLATE: readonly (readonly [StageColorName, StageColorName, PairKind])[] = [
  ['casingText', 'casing', 'text'],
  ['casingTextMuted', 'casing', 'text'],
  ['control', 'casing', 'text'],
  ['keyEdge', 'casing', 'nonText'],
  ['focus', 'casing', 'nonText'],
  ['ink', 'paper', 'text'],
  ['inkMuted', 'paper', 'text'],
  ['stampInk', 'paper', 'text'],
  ['control', 'paper', 'text'],
  ['focus', 'paper', 'nonText'],
  ['keyLabel', 'key', 'text'],
  ['tagText', 'tag', 'text'],
  ['crtText', 'crtGlass', 'text'],
  ['crtTextMuted', 'crtGlass', 'text'],
  ['healthy', 'crtGlass', 'text'],
  ['adverse', 'crtGlass', 'text'],
  ['flatline', 'crtGlass', 'text'],
  ['focus', 'crtGlass', 'nonText'],
];

/** Every declared pair in all four stages and both DIMMING levels. */
export const DECLARED_PAIRS: readonly DeclaredPair[] = DECAY_STAGES.flatMap((stage) =>
  stageLevels(stage).flatMap((level) =>
    PAIR_TEMPLATE.map(([fg, bg, kind]) => ({ stage, level, fg, bg, kind })),
  ),
);
