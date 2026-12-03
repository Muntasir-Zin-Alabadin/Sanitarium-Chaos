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

describe('readMorgue treats the file as untrusted', () => {
  const storeWith = (text: string): MorgueStore => ({
    fs: { readText: () => text, writeText: () => undefined },
    dir: '/x',
  });

  it('drops entries with a bad scheme, userinfo or method', () => {
    const good = entry('SQL_CANARY', 'http://localhost:3000/b');
    const text = JSON.stringify([
      good,
      entry('A', 'file:///etc/passwd'),
      entry('B', `http://${['user', 'pw'].join(':')}@host/x`),
      { ...entry('C', 'http://h/c'), method: 'TRACE' },
    ]);
    expect(readMorgue(storeWith(text))).toEqual([good]);
  });

  it('ignores a file over 1 MB', () => {
    const big = JSON.stringify([entry('A', 'http://h/a'), 'x'.repeat(1_000_001)]);
    expect(readMorgue(storeWith(big))).toEqual([]);
  });

  it('reads at most 200 entries', () => {
    const many = Array.from({ length: 250 }, (_, i) => entry('A', `http://h/${i}`));
    expect(readMorgue(storeWith(JSON.stringify(many)))).toHaveLength(200);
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
