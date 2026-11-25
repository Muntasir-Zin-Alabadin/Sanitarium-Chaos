import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MORGUE_FILE,
  mergeMorgue,
  nodeMorgueFs,
  readMorgue,
  writeMorgue,
  type MorgueEntry,
  type MorgueStore,
} from './morgue.js';

const entry = (category: string, url: string, status = 500): MorgueEntry => ({
  category,
  method: 'POST',
  url,
  body: { x: 1 },
  status,
  savedAt: '2026-01-01T00:00:00.000Z',
});

describe('morgue read/write (real temp dir)', () => {
  let dir: string;
  let store: MorgueStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'morgue-'));
    store = { fs: nodeMorgueFs, dir };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('returns an empty morgue when the file is absent', () => {
    expect(readMorgue(store)).toEqual([]);
  });

  it('round-trips entries through the file', () => {
    const entries = [entry('MASS_ASSIGNMENT', 'http://localhost:3000/a')];
    writeMorgue(store, entries);
    expect(readMorgue(store)).toEqual(entries);
    expect(MORGUE_FILE).toBe('.sanitarium-morgue.json');
  });

  it('drops malformed entries from an edited file', () => {
    const good = entry('SQL_CANARY', 'http://localhost:3000/b');
    nodeMorgueFs.writeText(
      join(dir, MORGUE_FILE),
      JSON.stringify([good, { category: 'X' }, 42, null]),
    );
    expect(readMorgue(store)).toEqual([good]);
  });
});

describe('mergeMorgue', () => {
  it('dedupes by category + url, keeping the incoming entry', () => {
    const existing = [entry('MASS_ASSIGNMENT', 'http://h/a', 500)];
    const incoming = [
      entry('MASS_ASSIGNMENT', 'http://h/a', 503),
      entry('SQL_CANARY', 'http://h/a', 500),
    ];
    const merged = mergeMorgue(existing, incoming);
    expect(merged).toHaveLength(2);
    expect(merged.find((e) => e.category === 'MASS_ASSIGNMENT')?.status).toBe(503);
  });
});
